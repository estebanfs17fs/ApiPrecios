"""
Cuentas de usuario: nombre y contraseña, sin mail.

La contraseña se guarda con scrypt (sal propia por cuenta). Al entrar se entrega
un token al azar; en la base queda solo su SHA-256, así un respaldo filtrado no
sirve para entrar. Las sesiones duran DIAS_SESION sin uso.

Antes de las cuentas, cada navegador tenía un id anónimo y sus listas iban a ese
id. Al crear la cuenta o entrar desde ese navegador, esas listas pasan a la cuenta.
"""

import hashlib
import hmac
import re
import secrets
import time
from datetime import datetime, timedelta
from typing import Optional, Tuple

from precios_uy import models
from precios_uy.models import Cuenta, ListaGuardada, SesionCuenta

DIAS_SESION = 90
NOMBRE_VALIDO = re.compile(r"^[a-z0-9._-]{3,60}$")
_SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}


class ErrorCuenta(ValueError):
    pass


def normalizar_nombre(nombre: str) -> str:
    return (nombre or "").strip().lower()


def _hash_clave(clave: str, sal: Optional[bytes] = None) -> str:
    sal = sal or secrets.token_bytes(16)
    h = hashlib.scrypt(clave.encode(), salt=sal, **_SCRYPT)
    return f"scrypt${sal.hex()}${h.hex()}"


def _clave_correcta(clave: str, guardado: str) -> bool:
    try:
        _, sal, h = guardado.split("$")
        calculado = hashlib.scrypt(clave.encode(), salt=bytes.fromhex(sal), **_SCRYPT)
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(calculado.hex(), h)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _nueva_sesion(session, cuenta: Cuenta) -> str:
    token = secrets.token_urlsafe(32)
    session.add(SesionCuenta(token_hash=_hash_token(token), cuenta_id=cuenta.id))
    return token


def _adoptar_listas(session, cuenta: Cuenta, anonimo: Optional[str]) -> int:
    """Pasa a la cuenta las listas que el navegador guardó antes de tener cuenta."""
    if not anonimo or anonimo.startswith("cuenta:"):
        return 0
    return (
        session.query(ListaGuardada)
        .filter(ListaGuardada.usuario == anonimo)
        .update({ListaGuardada.usuario: cuenta.dueno}, synchronize_session=False)
    )


def registrar(nombre: str, clave: str, anonimo: Optional[str] = None) -> Tuple[dict, str]:
    nombre = normalizar_nombre(nombre)
    if not NOMBRE_VALIDO.match(nombre):
        raise ErrorCuenta(
            "El usuario tiene que tener entre 3 y 60 letras o números (también . _ -), sin espacios"
        )
    if len(clave or "") < 8:
        raise ErrorCuenta("La contraseña tiene que tener al menos 8 caracteres")
    session = models.SessionLocal()
    try:
        if session.query(Cuenta).filter(Cuenta.nombre == nombre).first():
            raise ErrorCuenta("Ese usuario ya existe. Elegí otro o entrá con tu contraseña")
        cuenta = Cuenta(nombre=nombre, clave_hash=_hash_clave(clave))
        session.add(cuenta)
        session.flush()
        _adoptar_listas(session, cuenta, anonimo)
        token = _nueva_sesion(session, cuenta)
        session.commit()
        return cuenta.to_dict(), token
    finally:
        session.close()


def ingresar(nombre: str, clave: str, anonimo: Optional[str] = None) -> Tuple[dict, str]:
    session = models.SessionLocal()
    try:
        cuenta = session.query(Cuenta).filter(Cuenta.nombre == normalizar_nombre(nombre)).first()
        if cuenta is None or not _clave_correcta(clave or "", cuenta.clave_hash):
            time.sleep(0.5)  # frena a quien prueba contraseñas en serie
            raise ErrorCuenta("Usuario o contraseña incorrectos")
        _adoptar_listas(session, cuenta, anonimo)
        token = _nueva_sesion(session, cuenta)
        session.commit()
        return cuenta.to_dict(), token
    finally:
        session.close()


def cuenta_de_token(token: Optional[str]) -> Optional[dict]:
    """La cuenta dueña del token, o None si no existe o venció."""
    if not token:
        return None
    session = models.SessionLocal()
    try:
        sesion = session.get(SesionCuenta, _hash_token(token))
        if sesion is None:
            return None
        ahora = datetime.now()
        if sesion.usado and ahora - sesion.usado > timedelta(days=DIAS_SESION):
            session.delete(sesion)
            session.commit()
            return None
        if not sesion.usado or ahora - sesion.usado > timedelta(hours=1):
            sesion.usado = ahora
            session.commit()
        return {**sesion.cuenta.to_dict(), "dueno": sesion.cuenta.dueno}
    finally:
        session.close()


def salir(token: Optional[str]) -> None:
    if not token:
        return
    session = models.SessionLocal()
    try:
        sesion = session.get(SesionCuenta, _hash_token(token))
        if sesion is not None:
            session.delete(sesion)
            session.commit()
    finally:
        session.close()


def cambiar_clave(nombre: str, clave: str) -> bool:
    """Para el administrador (CLI): pone una contraseña nueva y cierra las sesiones."""
    if len(clave or "") < 8:
        raise ErrorCuenta("La contraseña tiene que tener al menos 8 caracteres")
    session = models.SessionLocal()
    try:
        cuenta = session.query(Cuenta).filter(Cuenta.nombre == normalizar_nombre(nombre)).first()
        if cuenta is None:
            return False
        cuenta.clave_hash = _hash_clave(clave)
        cuenta.sesiones.clear()
        session.commit()
        return True
    finally:
        session.close()
