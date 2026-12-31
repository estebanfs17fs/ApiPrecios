"""Rutas de la vista de administrador. Todas piden el header X-Admin-Token."""

import secrets
from datetime import date, timedelta
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query

from precios_uy import admin, models
from precios_uy.config import settings
from precios_uy.scheduler import corrida_en_curso, ejecutar_scraping
from precios_uy.scrapers import SCRAPERS


def exigir_admin(token: Optional[str] = Header(None, alias="X-Admin-Token")):
    if not settings.admin_token:
        raise HTTPException(
            status_code=503,
            detail="La vista de administrador está apagada: falta configurar ADMIN_TOKEN.",
        )
    if not token or not secrets.compare_digest(token, settings.admin_token):
        raise HTTPException(status_code=401, detail="Clave de administrador incorrecta.")


router = APIRouter(prefix="/api/admin", dependencies=[Depends(exigir_admin)])


@router.get("/resumen")
def resumen():
    """Productos por supermercado, último scraping de cada uno y próxima corrida."""
    return admin.resumen()


@router.get("/corridas")
def corridas(
    limite: int = Query(30, ge=1, le=200),
    antes_de: Optional[int] = Query(None, description="Para paginar: corridas anteriores a esta"),
):
    return {"corridas": admin.corridas(limite, antes_de)}


@router.get("/corridas/{corrida_id}")
def corrida(corrida_id: int):
    """Una corrida con los avisos y errores de cada supermercado."""
    datos = admin.corrida(corrida_id)
    if datos is None:
        raise HTTPException(status_code=404, detail="Corrida no encontrada")
    return datos


@router.get("/supermercados-disponibles")
def supermercados_disponibles():
    """Los scrapers que se pueden lanzar a mano."""
    return {
        "supermercados": [
            {"clave": clave, "nombre": cls.supermercado}
            for clave, cls in SCRAPERS.items()
            if cls.tiene_tienda
        ]
    }


@router.post("/scrapear", status_code=202)
def scrapear(
    background_tasks: BackgroundTasks,
    supermercado: Optional[List[str]] = Query(None, description="Claves, p. ej. disco"),
):
    """Lanza una búsqueda de precios ahora. El avance se ve en /api/admin/resumen."""
    session = models.SessionLocal()
    try:
        if corrida_en_curso(session) is not None:
            raise HTTPException(status_code=409, detail="Ya hay una búsqueda de precios en curso.")
    finally:
        session.close()
    background_tasks.add_task(ejecutar_scraping, supermercado, "manual")
    return {"mensaje": "Búsqueda de precios iniciada"}


@router.get("/variaciones")
def variaciones(
    desde: Optional[date] = Query(None, description="Por defecto, hace 30 días"),
    hasta: Optional[date] = Query(None, description="Por defecto, hoy"),
    supermercado: Optional[List[str]] = Query(None),
    categoria: Optional[str] = None,
    q: Optional[str] = Query(None, description="Solo productos que coincidan con el texto"),
    limite: int = Query(50, ge=1, le=500),
):
    """Cómo cambiaron los precios entre dos fechas: resumen, por supermercado, por categoría."""
    hasta = hasta or date.today()
    desde = desde or hasta - timedelta(days=30)
    if desde > hasta:
        raise HTTPException(status_code=422, detail="'desde' tiene que ser anterior a 'hasta'.")
    return admin.variaciones(desde, hasta, supermercado, categoria, q, limite)


@router.get("/productos/{producto_id}/evolucion")
def evolucion(producto_id: int):
    """El historial del producto y de su equivalente en cada supermercado."""
    datos = admin.evolucion(producto_id)
    if datos is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    return datos


@router.get("/categorias")
def categorias():
    return {"categorias": admin.categorias()}
