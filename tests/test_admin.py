"""Vista de administrador: clave, registro de corridas y variaciones de precio."""

import logging
from datetime import date, datetime, timedelta

import pytest

from precios_uy import scheduler
from precios_uy.config import settings
from precios_uy.database import guardar_productos
from precios_uy.models import ProductoScrapeado as PS

CLAVE = {"X-Admin-Token": "clave-de-prueba"}


@pytest.fixture(autouse=True)
def con_clave():
    original = settings.admin_token
    settings.admin_token = "clave-de-prueba"
    yield
    settings.admin_token = original


class ScraperBien:
    supermercado = "Disco"
    tiene_tienda = True

    def __init__(self):
        self.guardar_parcial = None
        self.guardados_parciales = 0

    def scrapear(self):
        logging.getLogger("precios_uy.scrapers.disco").warning("Categoría vinos: timeout")
        return [PS("Disco", "Arroz 1 kg", 100, sku="a"), PS("Disco", "Leche 1 L", 50, sku="l")]


class ScraperMal(ScraperBien):
    supermercado = "Tienda Inglesa"

    def scrapear(self):
        raise RuntimeError("403 Forbidden")


def test_sin_clave_configurada_esta_apagado(client):
    settings.admin_token = ""
    r = client.get("/api/admin/resumen", headers=CLAVE)
    assert r.status_code == 503


def test_clave_incorrecta(client):
    assert client.get("/api/admin/resumen").status_code == 401
    assert client.get("/api/admin/resumen", headers={"X-Admin-Token": "otra"}).status_code == 401
    assert client.get("/api/admin/resumen", headers=CLAVE).status_code == 200


def test_registra_cada_corrida_con_errores_y_avisos(client, monkeypatch):
    monkeypatch.setattr(scheduler, "get_all_scrapers", lambda: [ScraperBien(), ScraperMal()])
    scheduler.ejecutar_scraping()
    # una segunda corrida con un cambio de precio
    monkeypatch.setattr(
        ScraperBien,
        "scrapear",
        lambda self: [
            PS("Disco", "Arroz 1 kg", 110, sku="a"),
            PS("Disco", "Leche 1 L", 50, sku="l"),
        ],
    )
    scheduler.ejecutar_scraping(origen="manual")

    corridas = client.get("/api/admin/corridas", headers=CLAVE).json()["corridas"]
    assert [c["origen"] for c in corridas] == ["manual", "programada"]
    primera = corridas[1]
    assert primera["estado"] == "con_errores"
    assert primera["errores"] == 1
    por_super = {r["supermercado"]: r for r in primera["resultados"]}
    assert por_super["Disco"]["estado"] == "advertencias"
    assert por_super["Disco"]["productos"] == 2
    assert por_super["Disco"]["nuevos"] == 2
    assert por_super["Tienda Inglesa"]["estado"] == "error"
    assert "403" in por_super["Tienda Inglesa"]["error"]

    segunda = {r["supermercado"]: r for r in corridas[0]["resultados"]}
    assert segunda["Disco"]["estado"] == "ok"
    assert segunda["Disco"]["cambios_precio"] == 1
    assert segunda["Disco"]["nuevos"] == 0

    detalle = client.get(f"/api/admin/corridas/{primera['id']}", headers=CLAVE).json()
    avisos = {r["supermercado"]: r["detalle"] for r in detalle["resultados"]}
    assert avisos["Disco"][0]["mensaje"] == "Categoría vinos: timeout"

    resumen = client.get("/api/admin/resumen", headers=CLAVE).json()
    assert resumen["productos"] == 2
    supers = {s["supermercado"]: s for s in resumen["supermercados"]}
    # aparece aunque nunca haya traído productos, con su último error
    assert supers["Tienda Inglesa"]["productos"] == 0
    assert supers["Tienda Inglesa"]["ultimo_scraping"]["estado"] == "error"
    assert supers["Disco"]["cambios_7_dias"] == 3
    assert resumen["en_curso"] is None
    assert resumen["ultima_corrida"]["origen"] == "manual"


def test_no_arranca_si_hay_otra_corrida_abierta(client, monkeypatch, session):
    from precios_uy.models import CorridaScraping

    session.add(CorridaScraping(inicio=datetime.now(), estado="en_curso"))
    # una colgada de hace días se da por interrumpida
    session.add(CorridaScraping(inicio=datetime.now() - timedelta(days=2), estado="en_curso"))
    session.commit()
    monkeypatch.setattr(scheduler, "get_all_scrapers", lambda: [ScraperBien()])
    scheduler.ejecutar_scraping()
    assert client.post("/api/admin/scrapear", headers=CLAVE).status_code == 409
    estados = sorted(
        c["estado"] for c in client.get("/api/admin/corridas", headers=CLAVE).json()["corridas"]
    )
    assert estados == ["en_curso", "interrumpida"]


def test_lanzar_a_mano(client, monkeypatch):
    llamado = {}
    monkeypatch.setattr(
        "precios_uy.api.admin_routes.ejecutar_scraping",
        lambda sups=None, origen=None: llamado.update(sups=sups, origen=origen),
    )
    r = client.post("/api/admin/scrapear?supermercado=disco", headers=CLAVE)
    assert r.status_code == 202
    assert llamado == {"sups": ["disco"], "origen": "manual"}
    disponibles = client.get("/api/admin/supermercados-disponibles", headers=CLAVE).json()
    claves = {s["clave"] for s in disponibles["supermercados"]}
    assert "disco" in claves and "kinko" not in claves


@pytest.fixture
def historia():
    """Precios en tres momentos: 1 de noviembre, 1 de diciembre y 20 de diciembre."""
    nov, dic, fin = datetime(2026, 11, 1, 10), datetime(2026, 12, 1, 10), datetime(2026, 12, 20, 10)
    arroz_d = PS("Disco", "Arroz Saman 1 kg", 100, sku="a", categoria="Almacén")
    arroz_t = PS("Ta-Ta", "Arroz Saman 1 kg", 90, sku="b", categoria="Almacén")
    leche = PS("Disco", "Leche Conaprole 1 L", 50, sku="c", categoria="Lácteos")
    guardar_productos([arroz_d, arroz_t, leche], fecha=nov)
    guardar_productos(
        [
            PS("Disco", "Arroz Saman 1 kg", 120, sku="a", categoria="Almacén"),
            PS("Ta-Ta", "Arroz Saman 1 kg", 90, sku="b", categoria="Almacén"),
            PS("Disco", "Leche Conaprole 1 L", 45, sku="c", categoria="Lácteos"),
        ],
        fecha=dic,
    )
    guardar_productos(
        [PS("Ta-Ta", "Arroz Saman 1 kg", 99, sku="b", categoria="Almacén")], fecha=fin
    )


def test_variaciones_por_periodo(client, historia):
    r = client.get("/api/admin/variaciones?desde=2026-11-15&hasta=2026-12-25", headers=CLAVE).json()
    assert r["total"]["comparables"] == 3
    assert r["total"]["suben"] == 2
    assert r["total"]["bajan"] == 1
    assert [a["variacion"] for a in r["aumentos"]] == [20.0, 10.0]
    assert r["aumentos"][0]["producto"]["supermercado"] == "Disco"
    assert r["bajas"][0]["precio_inicio"] == 50 and r["bajas"][0]["precio_fin"] == 45
    supers = {s["supermercado"]: s for s in r["por_supermercado"]}
    assert supers["Disco"]["variacion_promedio"] == 5.0  # (+20 % - 10 %) / 2
    assert supers["Ta-Ta"]["variacion_promedio"] == 10.0
    cats = {c["categoria"]: c for c in r["por_categoria"]}
    assert cats["Lácteos"]["variacion_promedio"] == -10.0

    # un período antes del primer precio no tiene con qué comparar
    vacio = client.get(
        "/api/admin/variaciones?desde=2026-10-01&hasta=2026-12-25", headers=CLAVE
    ).json()
    assert vacio["total"]["comparables"] == 0

    solo = client.get(
        "/api/admin/variaciones?desde=2026-11-15&hasta=2026-12-10&supermercado=Ta-Ta",
        headers=CLAVE,
    ).json()
    assert solo["total"] == {
        "comparables": 1,
        "suben": 0,
        "bajan": 0,
        "variacion_promedio": 0.0,
        "variacion_mediana": 0.0,
    }
    texto = client.get(
        "/api/admin/variaciones?desde=2026-11-15&hasta=2026-12-25&q=leche", headers=CLAVE
    ).json()
    assert texto["total"]["comparables"] == 1
    assert (
        client.get(
            f"/api/admin/variaciones?desde={date(2026, 12, 2)}&hasta=2026-12-01", headers=CLAVE
        ).status_code
        == 422
    )


def test_evolucion_de_un_producto_en_cada_supermercado(client, historia):
    arroz = client.get("/api/productos/buscar?q=arroz").json()["productos"]
    disco = next(p for p in arroz if p["supermercado"] == "Disco")
    r = client.get(f"/api/admin/productos/{disco['id']}/evolucion", headers=CLAVE).json()
    series = {
        s["producto"]["supermercado"]: [h["precio"] for h in s["historial"]] for s in r["series"]
    }
    assert series == {"Disco": [100, 120], "Ta-Ta": [90, 99]}
    assert client.get("/api/admin/productos/9999/evolucion", headers=CLAVE).status_code == 404


def test_busqueda_diaria_a_hora_fija(client, monkeypatch):
    monkeypatch.setattr(settings, "scrap_hora", "05:00")
    proxima = scheduler.proxima_corrida()
    assert (proxima.hour, proxima.minute) == (5, 0)
    assert str(proxima.tzinfo) == "America/Montevideo"
    assert proxima - datetime.now(proxima.tzinfo) <= timedelta(days=1)
    r = client.get("/api/admin/resumen", headers=CLAVE).json()
    assert r["programacion"]["hora"] == "05:00"
    assert r["programacion"]["proxima"].startswith(proxima.date().isoformat())
