"""
Consultas de la vista de administrador: estado de los datos, corridas de scraping
con sus errores y cómo cambiaron los precios en un período.
"""

import statistics
from datetime import date, datetime, time, timedelta
from typing import Dict, List, Optional

from sqlalchemy import and_, func, select

from precios_uy import models
from precios_uy.config import settings
from precios_uy.database import _filtro_texto, opciones_producto
from precios_uy.models import CorridaScraping, HistorialPrecio, Producto, ResultadoScraping


def _session():
    return models.SessionLocal()


def resumen() -> dict:
    from precios_uy.scheduler import corrida_en_curso, proxima_corrida

    session = _session()
    try:
        hace_7 = datetime.now() - timedelta(days=7)
        filas = (
            session.query(
                Producto.supermercado,
                func.count(Producto.id),
                func.max(Producto.actualizado),
            )
            .group_by(Producto.supermercado)
            .order_by(Producto.supermercado)
            .all()
        )
        cambios = dict(
            session.query(Producto.supermercado, func.count(HistorialPrecio.id))
            .join(HistorialPrecio)
            .filter(HistorialPrecio.fecha >= hace_7)
            .group_by(Producto.supermercado)
            .all()
        )
        # el último resultado de cada supermercado, aunque no haya traído productos
        ultimo_id = (
            select(func.max(ResultadoScraping.id))
            .group_by(ResultadoScraping.supermercado)
            .scalar_subquery()
        )
        ultimos = {
            r.supermercado: r.to_dict()
            for r in session.query(ResultadoScraping).filter(ResultadoScraping.id.in_(ultimo_id))
        }
        supers = sorted({f[0] for f in filas} | set(ultimos))
        por_super = {f[0]: f for f in filas}
        en_curso = corrida_en_curso(session)
        ultima = (
            session.query(CorridaScraping)
            .filter(CorridaScraping.fin.isnot(None))
            .order_by(CorridaScraping.inicio.desc())
            .first()
        )
        proxima = proxima_corrida()
        return {
            "productos": sum(f[1] for f in filas),
            "supermercados": [
                {
                    "supermercado": s,
                    "productos": por_super[s][1] if s in por_super else 0,
                    "ultima_actualizacion": por_super[s][2].isoformat()
                    if s in por_super and por_super[s][2]
                    else None,
                    "cambios_7_dias": cambios.get(s, 0),
                    "ultimo_scraping": ultimos.get(s),
                }
                for s in supers
            ],
            "en_curso": en_curso.to_dict() if en_curso else None,
            "ultima_corrida": ultima.to_dict() if ultima else None,
            "programacion": {
                "hora": settings.scrap_hora or None,
                "cada_horas": None if settings.scrap_hora else settings.scrap_interval_hours,
                "proxima": proxima.isoformat() if proxima else None,
            },
        }
    finally:
        session.close()


def corridas(limite: int = 30, antes_de: Optional[int] = None) -> List[dict]:
    session = _session()
    try:
        q = session.query(CorridaScraping).order_by(CorridaScraping.id.desc())
        if antes_de:
            q = q.filter(CorridaScraping.id < antes_de)
        return [c.to_dict() for c in q.limit(limite)]
    finally:
        session.close()


def corrida(corrida_id: int) -> Optional[dict]:
    session = _session()
    try:
        c = session.get(CorridaScraping, corrida_id)
        return c.to_dict(con_detalle=True) if c else None
    finally:
        session.close()


def _precio_al(fecha: datetime):
    """Subconsulta: el precio de cada producto vigente en `fecha` (el último cambio hasta ahí)."""
    ultima = (
        select(HistorialPrecio.producto_id, func.max(HistorialPrecio.fecha).label("f"))
        .where(HistorialPrecio.fecha <= fecha)
        .group_by(HistorialPrecio.producto_id)
        .subquery()
    )
    return (
        select(HistorialPrecio.producto_id, func.min(HistorialPrecio.precio).label("precio"))
        .join(
            ultima,
            and_(
                HistorialPrecio.producto_id == ultima.c.producto_id,
                HistorialPrecio.fecha == ultima.c.f,
            ),
        )
        .group_by(HistorialPrecio.producto_id)
        .subquery()
    )


def _estadisticas(cambios: List[float]) -> dict:
    return {
        "comparables": len(cambios),
        "suben": sum(1 for c in cambios if c > 0.005),
        "bajan": sum(1 for c in cambios if c < -0.005),
        "variacion_promedio": round(statistics.fmean(cambios) * 100, 2) if cambios else None,
        "variacion_mediana": round(statistics.median(cambios) * 100, 2) if cambios else None,
    }


def variaciones(
    desde: date,
    hasta: date,
    supermercado: Optional[List[str]] = None,
    categoria: Optional[str] = None,
    q: Optional[str] = None,
    limite: int = 50,
) -> dict:
    """
    Cómo cambió el precio de cada producto entre dos fechas (el precio vigente al final
    de cada día), resumido por supermercado y por categoría, con las mayores subas y bajas.
    """
    session = _session()
    try:
        inicio = _precio_al(datetime.combine(desde, time.max))
        fin = _precio_al(datetime.combine(hasta, time.max))
        consulta = (
            session.query(Producto, inicio.c.precio, fin.c.precio)
            .join(inicio, inicio.c.producto_id == Producto.id)
            .join(fin, fin.c.producto_id == Producto.id)
            .filter(inicio.c.precio > 0)
        )
        if supermercado:
            consulta = consulta.filter(Producto.supermercado.in_(supermercado))
        if categoria:
            consulta = consulta.filter(Producto.categoria == categoria)
        if q and q.strip():
            consulta = consulta.filter(_filtro_texto(q))

        filas = []
        for p, antes, despues in consulta:
            filas.append((p, antes, despues, (despues - antes) / antes))

        por_super: Dict[str, List[float]] = {}
        por_categoria: Dict[str, List[float]] = {}
        for p, _, _, c in filas:
            por_super.setdefault(p.supermercado, []).append(c)
            por_categoria.setdefault(p.categoria or "Sin categoría", []).append(c)

        def fila(p, antes, despues, c):
            return {
                "producto": p.to_dict(),
                "precio_inicio": antes,
                "precio_fin": despues,
                "variacion": round(c * 100, 2),
                "diferencia": round(despues - antes, 2),
            }

        cambiaron = [f for f in filas if abs(f[3]) > 0.005]
        cambiaron.sort(key=lambda f: f[3])
        categorias = sorted(
            ({"categoria": k, **_estadisticas(v)} for k, v in por_categoria.items()),
            key=lambda x: -x["comparables"],
        )
        return {
            "desde": desde.isoformat(),
            "hasta": hasta.isoformat(),
            "total": _estadisticas([f[3] for f in filas]),
            "por_supermercado": [
                {"supermercado": k, **_estadisticas(v)} for k, v in sorted(por_super.items())
            ],
            "por_categoria": categorias[:30],
            "aumentos": [fila(*f) for f in reversed(cambiaron[-limite:]) if f[3] > 0],
            "bajas": [fila(*f) for f in cambiaron[:limite] if f[3] < 0],
        }
    finally:
        session.close()


def evolucion(producto_id: int) -> Optional[dict]:
    """El producto y sus equivalentes en cada supermercado, con todo su historial."""
    opciones = opciones_producto(producto_id)
    if opciones is None:
        return None
    session = _session()
    try:
        series = []
        for o in opciones:
            historial = (
                session.query(HistorialPrecio)
                .filter(HistorialPrecio.producto_id == o["id"])
                .order_by(HistorialPrecio.fecha)
                .all()
            )
            series.append({"producto": o, "historial": [h.to_dict() for h in historial]})
        return {"producto_id": producto_id, "series": series}
    finally:
        session.close()


def categorias() -> List[str]:
    session = _session()
    try:
        return [
            r[0]
            for r in session.query(Producto.categoria)
            .filter(Producto.categoria.isnot(None))
            .distinct()
            .order_by(Producto.categoria)
        ]
    finally:
        session.close()
