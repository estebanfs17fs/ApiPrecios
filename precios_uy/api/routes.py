import logging
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field, model_validator

from precios_uy import cuentas, listas
from precios_uy.cache import is_cache_fresh
from precios_uy.database import (
    buscar_productos,
    comparar_lista,
    comparar_productos,
    obtener_categorias,
    obtener_historial,
    obtener_producto,
    obtener_supermercados,
    obtener_ultimos_precios,
    opciones_producto,
)
from precios_uy.scheduler import ejecutar_scraping, estado_scraping

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


@router.get("/productos")
def listar_productos(
    supermercado: Optional[str] = Query(None, description="Filtrar por supermercado"),
    categoria: Optional[str] = Query(None, description="Filtrar por categoría"),
    limite: int = Query(50, ge=1, le=500),
):
    productos = obtener_ultimos_precios(supermercado, categoria, limite)
    return {
        "total": len(productos),
        "productos": [p.to_dict() for p in productos],
    }


@router.get("/productos/buscar")
def buscar(
    q: str = Query(..., min_length=1, description="Término de búsqueda"),
    limite: int = Query(20, ge=1, le=200),
):
    productos = buscar_productos(q, limite)
    return {
        "total": len(productos),
        "productos": [p.to_dict() for p in productos],
    }


@router.get("/productos/comparar")
def comparar(
    q: str = Query(..., min_length=1, description="Nombre del producto a comparar"),
):
    """Busca y agrupa el mismo producto en los distintos supermercados."""
    grupos = comparar_productos(q)
    return {
        "producto": q,
        "grupos": grupos,
        "total": len(grupos),
    }


@router.get("/productos/{producto_id}/opciones")
def opciones(
    producto_id: int,
    supermercado: Optional[List[str]] = Query(None, description="Solo estos supermercados"),
):
    """El producto en cada supermercado (el mismo o su equivalente), del más barato al más caro."""
    resultado = opciones_producto(producto_id, supermercado)
    if resultado is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    return {"producto_id": producto_id, "opciones": resultado}


@router.get("/productos/{producto_id}")
def detalle_producto(producto_id: int):
    producto = obtener_producto(producto_id)
    if producto is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    return {
        **producto.to_dict(),
        "historial": [h.to_dict() for h in obtener_historial(producto_id)],
    }


class ItemLista(BaseModel):
    producto_id: Optional[int] = Field(None, description="Producto elegido de la búsqueda")
    texto: Optional[str] = Field(None, description="O un texto libre, p. ej. 'leche 1 l'")
    cantidad: float = Field(1, gt=0)
    supermercado: Optional[str] = Field(
        None,
        max_length=50,
        description="Dónde lo quiere comprar el usuario, aunque no sea el más barato",
    )

    @model_validator(mode="after")
    def _producto_o_texto(self):
        if not self.producto_id and not (self.texto and self.texto.strip()):
            raise ValueError("Cada item necesita producto_id o texto")
        return self


class Lista(BaseModel):
    items: List[ItemLista] = Field(..., min_length=1, max_length=200)
    supermercados: Optional[List[str]] = Field(
        None, description="Limitar la comparación a estos supermercados"
    )


@router.post("/lista/comparar")
def comparar_lista_compras(lista: Lista):
    """
    Calcula cuánto sale la lista en cada supermercado, cuál conviene y cuál es
    la combinación más barata comprando cada producto donde esté más barato.
    """
    return comparar_lista([i.model_dump() for i in lista.items], lista.supermercados)


# ------------------------------------------------------------ listas guardadas


class Credenciales(BaseModel):
    nombre: str = Field(..., min_length=1, max_length=60)
    clave: str = Field(..., min_length=1, max_length=200)


def _token(authorization: Optional[str]) -> Optional[str]:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip() or None
    return None


# id anónimo que el navegador guardaba antes de las cuentas: sus listas pasan a la cuenta
Anonimo = Header(None, alias="X-Usuario", max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


def usuario_actual(authorization: Optional[str] = Header(None)) -> str:
    """Dueño de las listas: la cuenta con sesión iniciada. Sin sesión, 401."""
    cuenta = cuentas.cuenta_de_token(_token(authorization))
    if cuenta is None:
        raise HTTPException(status_code=401, detail="Entrá con tu usuario para ver tus listas")
    return cuenta["dueno"]


Usuario = Depends(usuario_actual)


@router.post("/cuenta/registro", status_code=201)
def registrarse(datos: Credenciales, anonimo: Optional[str] = Anonimo):
    try:
        cuenta, token = cuentas.registrar(datos.nombre, datos.clave, anonimo)
    except cuentas.ErrorCuenta as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"cuenta": cuenta, "token": token}


@router.post("/cuenta/ingresar")
def ingresar(datos: Credenciales, anonimo: Optional[str] = Anonimo):
    try:
        cuenta, token = cuentas.ingresar(datos.nombre, datos.clave, anonimo)
    except cuentas.ErrorCuenta as e:
        raise HTTPException(status_code=401, detail=str(e))
    return {"cuenta": cuenta, "token": token}


@router.get("/cuenta")
def mi_cuenta(authorization: Optional[str] = Header(None)):
    cuenta = cuentas.cuenta_de_token(_token(authorization))
    if cuenta is None:
        raise HTTPException(status_code=401, detail="No hay sesión iniciada")
    return {"id": cuenta["id"], "nombre": cuenta["nombre"]}


@router.post("/cuenta/salir", status_code=204)
def salir(authorization: Optional[str] = Header(None)):
    cuentas.salir(_token(authorization))
    return Response(status_code=204)


class ItemGuardado(ItemLista):
    nombre: str = Field(..., min_length=1, max_length=300, description="Cómo se muestra")


class ListaNueva(BaseModel):
    nombre: str = Field(..., min_length=1, max_length=120)
    items: List[ItemGuardado] = Field(..., min_length=1, max_length=200)
    supermercados: Optional[List[str]] = None


def _o_404(valor):
    if valor is None:
        raise HTTPException(status_code=404, detail="Lista no encontrada")
    return valor


@router.get("/listas")
def mis_listas(usuario: str = Usuario):
    return {"listas": listas.listar(usuario)}


@router.post("/listas", status_code=201)
def crear_lista(datos: ListaNueva, usuario: str = Usuario):
    return listas.crear(
        usuario, datos.nombre, [i.model_dump() for i in datos.items], datos.supermercados
    )


@router.get("/listas/{lista_id}")
def ver_lista(lista_id: int, usuario: str = Usuario):
    return _o_404(listas.obtener(usuario, lista_id))


@router.put("/listas/{lista_id}")
def actualizar_lista(lista_id: int, datos: ListaNueva, usuario: str = Usuario):
    return _o_404(
        listas.actualizar(
            usuario,
            lista_id,
            datos.nombre,
            [i.model_dump() for i in datos.items],
            datos.supermercados,
        )
    )


@router.delete("/listas/{lista_id}", status_code=204)
def borrar_lista(lista_id: int, usuario: str = Usuario):
    if not listas.borrar(usuario, lista_id):
        raise HTTPException(status_code=404, detail="Lista no encontrada")
    return Response(status_code=204)


@router.post("/listas/{lista_id}/ejecutar")
def ejecutar_lista(lista_id: int, usuario: str = Usuario):
    """Compara la lista con los precios de hoy y guarda el resultado en su historial."""
    return _o_404(listas.ejecutar(usuario, lista_id))


@router.get("/listas/{lista_id}/ejecuciones/{ejecucion_id}")
def ver_ejecucion(lista_id: int, ejecucion_id: int, usuario: str = Usuario):
    return _o_404(listas.obtener_ejecucion(usuario, lista_id, ejecucion_id))


@router.get("/supermercados")
def listar_supermercados():
    return {"supermercados": obtener_supermercados()}


@router.get("/categorias")
def listar_categorias(
    supermercado: Optional[str] = Query(None, description="Filtrar por supermercado"),
):
    return {"categorias": obtener_categorias(supermercado)}


@router.post("/scrapear", status_code=202)
def disparar_scraping(
    background_tasks: BackgroundTasks,
    force: bool = Query(False, description="Scrapear aunque los datos estén frescos"),
    supermercado: Optional[List[str]] = Query(None, description="Solo estos (p. ej. disco)"),
):
    """Lanza el scraping en segundo plano. El progreso se ve en GET /api/scrapear."""
    if estado_scraping["en_curso"]:
        return {"mensaje": "Ya hay un scraping en curso", "estado": _estado()}
    if is_cache_fresh() and not force:
        return {"mensaje": "Los datos aún están frescos. Usá ?force=true para forzar."}
    background_tasks.add_task(ejecutar_scraping, supermercado)
    return {"mensaje": "Scraping iniciado", "estado": _estado()}


@router.get("/scrapear")
def estado():
    return _estado()


def _estado():
    return {
        "en_curso": estado_scraping["en_curso"],
        "inicio": estado_scraping["inicio"].isoformat() if estado_scraping["inicio"] else None,
        "fin": estado_scraping["fin"].isoformat() if estado_scraping["fin"] else None,
        "resultados": estado_scraping["resultados"],
    }
