"""Copiar los datos de una base a otra conservando ids e historial."""

import os
import tempfile

import pytest
from click.testing import CliRunner
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from precios_uy import listas, models
from precios_uy.cli import cli
from precios_uy.copia import copiar_base
from precios_uy.database import buscar_productos, guardar_productos, obtener_historial
from precios_uy.models import Base, ProductoScrapeado


@pytest.fixture
def origen():
    """Una base SQLite aparte con productos, historial y una lista guardada."""
    archivo = tempfile.mktemp(suffix=".db")
    url = f"sqlite:///{archivo}"
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    destino_engine, destino_session = models.engine, models.SessionLocal
    models.engine, models.SessionLocal = engine, sessionmaker(bind=engine)
    try:
        guardar_productos([ProductoScrapeado("Disco", "Arroz 1 kg", 100, sku="a")])
        guardar_productos([ProductoScrapeado("Disco", "Arroz 1 kg", 90, sku="a")])
        guardar_productos([ProductoScrapeado("Ta-Ta", "Leche 1 L", 50, sku="b")])
        arroz = buscar_productos("arroz")[0]
        lista = listas.crear(
            "usuario-copia", "Semana", [{"producto_id": arroz.id, "nombre": "Arroz", "cantidad": 2}]
        )
        listas.ejecutar("usuario-copia", lista["id"])
    finally:
        models.engine, models.SessionLocal = destino_engine, destino_session
        engine.dispose()
    yield url
    os.remove(archivo)


def test_copia_todo_con_ids_e_historial(origen):
    copiadas = copiar_base(origen)
    assert copiadas == {
        "productos": 2,
        "precios": 3,
        "listas": 1,
        "ejecuciones_lista": 1,
        "corridas_scraping": 0,
        "resultados_scraping": 0,
        "cuentas": 0,
        "sesiones_cuenta": 0,
    }

    arroz = buscar_productos("arroz")[0]
    assert arroz.precio == 90
    assert [h.precio for h in obtener_historial(arroz.id)] == [100, 90]
    # la lista sigue apuntando al mismo producto y se puede volver a ejecutar
    guardada = listas.listar("usuario-copia")[0]
    assert guardada["items"][0]["producto_id"] == arroz.id
    assert listas.ejecutar("usuario-copia", guardada["id"])["combinacion_optima"]["total"] == 180

    # después de copiar se pueden agregar filas nuevas sin chocar ids
    guardar_productos([ProductoScrapeado("Devoto", "Yerba 1 kg", 300, sku="c")])
    assert len(buscar_productos("yerba")) == 1


def test_no_pisa_datos_salvo_que_se_pida(origen):
    guardar_productos([ProductoScrapeado("Frog", "Pan", 60, sku="p")])
    runner = CliRunner()
    r = runner.invoke(cli, ["copiar-db", origen])
    assert r.exit_code != 0
    assert "--reemplazar" in r.output
    assert buscar_productos("pan")

    r = runner.invoke(cli, ["copiar-db", origen, "--reemplazar"])
    assert r.exit_code == 0, r.output
    assert "productos: 2 filas" in r.output
    assert not buscar_productos("pan")
