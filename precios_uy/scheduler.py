import json
import logging
import threading
from datetime import datetime, timedelta
from typing import List, Optional
from zoneinfo import ZoneInfo

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import func

from precios_uy import models
from precios_uy.cache import mark_scrape
from precios_uy.config import settings
from precios_uy.database import guardar_productos
from precios_uy.models import CorridaScraping, HistorialPrecio, Producto, ResultadoScraping
from precios_uy.scrapers import get_all_scrapers, get_scraper

logger = logging.getLogger(__name__)

_lock = threading.Lock()
estado_scraping = {
    "en_curso": False,
    "inicio": None,
    "fin": None,
    "resultados": {},
}

# una corrida sin terminar más vieja que esto se da por cortada (se apagó el equipo, etc.)
CORRIDA_MAXIMA = timedelta(hours=12)
# avisos del log que se guardan por supermercado
MAX_AVISOS = 100


class _Avisos(logging.Handler):
    """Junta los warnings y errores que loguean los scrapers mientras corren."""

    def __init__(self):
        super().__init__(level=logging.WARNING)
        self.total = 0
        self.mensajes: List[dict] = []

    def emit(self, record):
        self.total += 1
        if len(self.mensajes) < MAX_AVISOS:
            self.mensajes.append(
                {
                    "nivel": record.levelname.lower(),
                    "mensaje": record.getMessage()[:500],
                    "hora": datetime.fromtimestamp(record.created).isoformat(timespec="seconds"),
                }
            )


def corrida_en_curso(session) -> Optional[CorridaScraping]:
    """La corrida abierta, si hay. Cierra como interrumpidas las que quedaron colgadas."""
    abiertas = session.query(CorridaScraping).filter(CorridaScraping.fin.is_(None)).all()
    vigente = None
    for c in abiertas:
        if datetime.now() - c.inicio > CORRIDA_MAXIMA:
            c.estado, c.fin = "interrumpida", c.inicio
        else:
            vigente = c
    session.commit()
    return vigente


def _contar_cambios(session, supermercado: str, desde: datetime) -> tuple:
    nuevos = (
        session.query(func.count(Producto.id))
        .filter(Producto.supermercado == supermercado, Producto.creado >= desde)
        .scalar()
    )
    historial = (
        session.query(func.count(HistorialPrecio.id))
        .join(Producto)
        .filter(Producto.supermercado == supermercado, HistorialPrecio.fecha >= desde)
        .scalar()
    )
    # el primer precio de un producto nuevo también es una fila del historial
    return nuevos or 0, max(0, (historial or 0) - (nuevos or 0))


def ejecutar_scraping(
    supermercados: Optional[List[str]] = None, origen: str = "programada"
) -> dict:
    """
    Scrapea todos los supermercados (o solo los indicados por clave, p. ej. 'disco'),
    guarda los productos y deja registro de la corrida con lo que pasó en cada uno.
    Si ya hay una corrida en curso (en este proceso o en otro), no hace nada.
    """
    if not _lock.acquire(blocking=False):
        logger.info("Ya hay un scrapeo en curso, se omite")
        return estado_scraping["resultados"]
    session = models.SessionLocal()
    try:
        if corrida_en_curso(session) is not None:
            logger.info("Hay una corrida en curso en otro proceso, se omite")
            return estado_scraping["resultados"]
        corrida = CorridaScraping(origen=origen, estado="en_curso")
        session.add(corrida)
        session.commit()

        estado_scraping.update(en_curso=True, inicio=datetime.now(), fin=None, resultados={})
        if supermercados:
            scrapers = [s for s in (get_scraper(n) for n in supermercados) if s]
        else:
            scrapers = get_all_scrapers()

        logger.info("Iniciando scraping de %d supermercados...", len(scrapers))
        total, hubo_error = 0, False
        log_scrapers = logging.getLogger("precios_uy.scrapers")
        for scraper in scrapers:
            inicio = datetime.now()
            avisos = _Avisos()
            log_scrapers.addHandler(avisos)
            resultado = ResultadoScraping(
                corrida_id=corrida.id, supermercado=scraper.supermercado, inicio=inicio
            )
            try:
                # se guarda a medida que avanza (por categoría) para no perder
                # todo si el proceso se corta
                scraper.guardar_parcial = guardar_productos
                productos = scraper.scrapear()
                if scraper.guardados_parciales:
                    cantidad = scraper.guardados_parciales
                else:
                    cantidad = guardar_productos(productos)
                total += cantidad
                resultado.productos = cantidad
                if not cantidad:
                    resultado.estado = "sin_productos"
                else:
                    resultado.estado = "advertencias" if avisos.total else "ok"
                estado_scraping["resultados"][scraper.supermercado] = f"{cantidad} productos"
                logger.info("%s: %d productos guardados", scraper.supermercado, cantidad)
            except Exception as e:
                logger.exception("Error scraping %s", scraper.supermercado)
                hubo_error = True
                resultado.estado = "error"
                resultado.error = f"{type(e).__name__}: {e}"[:2000]
                resultado.productos = scraper.guardados_parciales or 0
                estado_scraping["resultados"][scraper.supermercado] = f"error: {e}"
            finally:
                log_scrapers.removeHandler(avisos)
            resultado.fin = datetime.now()
            resultado.nuevos, resultado.cambios_precio = _contar_cambios(
                session, scraper.supermercado, inicio
            )
            resultado.advertencias = avisos.total
            resultado.detalle = json.dumps(avisos.mensajes, ensure_ascii=False)
            session.add(resultado)
            session.commit()

        corrida.fin = datetime.now()
        corrida.estado = "con_errores" if hubo_error else "ok"
        session.commit()
        logger.info("Scraping completado. Total: %d productos", total)
        mark_scrape()
        return estado_scraping["resultados"]
    finally:
        session.close()
        estado_scraping.update(en_curso=False, fin=datetime.now())
        _lock.release()


def _disparador():
    """Todos los días a SCRAP_HORA si está configurada; si no, cada N horas."""
    if settings.scrap_hora:
        hora, minuto = (int(x) for x in settings.scrap_hora.split(":"))
        return CronTrigger(hour=hora, minute=minuto, timezone=settings.zona_horaria)
    return "interval"


def proxima_corrida() -> Optional[datetime]:
    """Cuándo toca la próxima corrida programada (para mostrar en la vista de admin)."""
    if not settings.scrap_hora:
        return None
    return _disparador().get_next_fire_time(None, datetime.now().astimezone())


scheduler = BackgroundScheduler(timezone=settings.zona_horaria)
# sin next_run_time la primera corrida es recién al cumplirse el horario
_ahora = datetime.now(ZoneInfo(settings.zona_horaria))
_primera = {"next_run_time": _ahora} if settings.scrap_al_iniciar else {}
_intervalo = {} if settings.scrap_hora else {"hours": settings.scrap_interval_hours}
scheduler.add_job(
    ejecutar_scraping,
    _disparador(),
    id="scraping_periodico",
    misfire_grace_time=3600,
    **_intervalo,
    **_primera,
)
