"""
Copia los datos de una base a otra (p. ej. del SQLite de desarrollo al Postgres de
producción, o de producción a testing). Conserva los ids, así las listas guardadas
siguen apuntando a los mismos productos.
"""

import logging
from typing import Dict

from sqlalchemy import create_engine, func, inspect, select, text

from precios_uy import models
from precios_uy.models import Base

logger = logging.getLogger(__name__)

LOTE = 5000


def copiar_base(origen_url: str, reemplazar: bool = False) -> Dict[str, int]:
    """
    Copia todas las tablas de `origen_url` a la base configurada (DATABASE_URL).
    Si el destino ya tiene datos, se niega salvo con `reemplazar=True`, que lo vacía antes.
    Devuelve cuántas filas se copiaron por tabla.
    """
    origen = create_engine(origen_url)
    destino = models.engine
    Base.metadata.create_all(destino)
    tablas_origen = set(inspect(origen).get_table_names())
    # en orden de dependencias: productos antes que su historial, listas antes que ejecuciones
    tablas = Base.metadata.sorted_tables

    with destino.begin() as conn:
        con_datos = [
            t.name for t in tablas if conn.execute(select(func.count()).select_from(t)).scalar()
        ]
        if con_datos and not reemplazar:
            raise RuntimeError(
                f"El destino ya tiene datos en {', '.join(con_datos)}. "
                "Usá --reemplazar para vaciarlo antes de copiar."
            )
        for t in reversed(tablas):
            conn.execute(t.delete())

    copiadas: Dict[str, int] = {}
    with origen.connect() as leer, destino.begin() as escribir:
        for t in tablas:
            if t.name not in tablas_origen:
                logger.info("%s: no existe en el origen, se omite", t.name)
                continue
            columnas_origen = {c["name"] for c in inspect(origen).get_columns(t.name)}
            columnas = [c for c in t.columns if c.name in columnas_origen]
            total = 0
            resultado = leer.execution_options(yield_per=LOTE).execute(select(*columnas))
            for filas in resultado.partitions(LOTE):
                escribir.execute(t.insert(), [dict(f._mapping) for f in filas])
                total += len(filas)
            copiadas[t.name] = total
            logger.info("%s: %d filas", t.name, total)

        # Postgres: los ids copiados no avanzan la secuencia; sin esto el próximo
        # INSERT chocaría con un id existente
        if escribir.dialect.name == "postgresql":
            for t in tablas:
                if "id" in t.columns:
                    escribir.execute(
                        text(
                            f"SELECT setval(pg_get_serial_sequence('{t.name}', 'id'), "
                            f"COALESCE((SELECT MAX(id) FROM {t.name}), 0) + 1, false)"
                        )
                    )
    origen.dispose()
    return copiadas
