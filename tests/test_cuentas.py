"""Cuentas de usuario: registro, ingreso, sesión y paso de listas anónimas a la cuenta."""

from precios_uy import cuentas, models
from precios_uy.models import Cuenta, SesionCuenta


def _post(client, ruta, nombre, clave, anonimo=None):
    headers = {"X-Usuario": anonimo} if anonimo else {}
    return client.post(ruta, json={"nombre": nombre, "clave": clave}, headers=headers)


def test_registro_ingreso_y_salida(client):
    r = _post(client, "/api/cuenta/registro", "Esteban", "una-clave-larga")
    assert r.status_code == 201
    assert r.json()["cuenta"]["nombre"] == "esteban"
    token = r.json()["token"]
    auth = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/cuenta", headers=auth).json()["nombre"] == "esteban"

    # mismo nombre con otras mayúsculas: ya existe
    assert _post(client, "/api/cuenta/registro", "ESTEBAN", "otra-clave-larga").status_code == 400

    assert _post(client, "/api/cuenta/ingresar", "esteban", "mal").status_code == 401
    r = _post(client, "/api/cuenta/ingresar", " Esteban ", "una-clave-larga")
    assert r.status_code == 200
    otro_token = r.json()["token"]
    assert otro_token != token

    assert client.post("/api/cuenta/salir", headers=auth).status_code == 204
    assert client.get("/api/cuenta", headers=auth).status_code == 401
    assert (
        client.get("/api/cuenta", headers={"Authorization": f"Bearer {otro_token}"}).status_code
        == 200
    )


def test_no_se_guarda_ni_la_clave_ni_el_token(client):
    token = _post(client, "/api/cuenta/registro", "ana", "clave-de-ana-1").json()["token"]
    s = models.SessionLocal()
    try:
        cuenta = s.query(Cuenta).one()
        assert "clave-de-ana-1" not in cuenta.clave_hash
        assert cuenta.clave_hash.startswith("scrypt$")
        assert s.get(SesionCuenta, token) is None
    finally:
        s.close()


def test_validaciones(client):
    assert _post(client, "/api/cuenta/registro", "ab", "clave-larga-1").status_code == 400
    assert _post(client, "/api/cuenta/registro", "con espacio", "clave-larga-1").status_code == 400
    assert _post(client, "/api/cuenta/registro", "pepe", "corta").status_code == 400


def test_las_listas_anonimas_pasan_a_la_cuenta(client):
    # una lista guardada antes de las cuentas, con el id anónimo del navegador
    from precios_uy import listas

    listas.crear("navegador-viejo-1", "La de antes", [{"texto": "yerba", "nombre": "yerba"}])
    listas.crear("otro-navegador-2", "Ajena", [{"texto": "pan", "nombre": "pan"}])

    token = _post(
        client, "/api/cuenta/registro", "esteban", "una-clave-larga", anonimo="navegador-viejo-1"
    ).json()["token"]
    mias = client.get("/api/listas", headers={"Authorization": f"Bearer {token}"}).json()["listas"]
    assert [lista["nombre"] for lista in mias] == ["La de antes"]


def test_cambiar_clave_cierra_sesiones(client):
    token = _post(client, "/api/cuenta/registro", "luis", "clave-vieja-1").json()["token"]
    assert cuentas.cambiar_clave("Luis", "clave-nueva-1")
    assert (
        client.get("/api/cuenta", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    )
    assert _post(client, "/api/cuenta/ingresar", "luis", "clave-nueva-1").status_code == 200
    assert not cuentas.cambiar_clave("nadie", "clave-nueva-1")
