from dataclasses import dataclass
from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    inspect,
    text,
)
from sqlalchemy.orm import DeclarativeBase, relationship, sessionmaker

from precios_uy.config import settings

engine = create_engine(settings.database_url, echo=False)
SessionLocal = sessionmaker(bind=engine)


class Base(DeclarativeBase):
    pass


@dataclass
class ProductoScrapeado:
    """Lo que devuelve un scraper. `database.guardar_productos` lo convierte en filas."""

    supermercado: str
    nombre: str
    precio: float
    precio_anterior: Optional[float] = None
    categoria: Optional[str] = None
    marca: Optional[str] = None
    url_producto: Optional[str] = None
    url_imagen: Optional[str] = None
    ean: Optional[str] = None
    sku: Optional[str] = None


class Producto(Base):
    """Un producto de un supermercado, con su precio más reciente."""

    __tablename__ = "productos"
    __table_args__ = (UniqueConstraint("supermercado", "identificador"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    supermercado = Column(String(50), nullable=False, index=True)
    # sku, url o nombre: lo que identifica al producto dentro de su supermercado
    identificador = Column(String(500), nullable=False)
    nombre = Column(String(300), nullable=False)
    nombre_normalizado = Column(String(300), nullable=True, index=True)
    medida = Column(String(30), nullable=True, index=True)
    ean = Column(String(14), nullable=True, index=True)
    precio = Column(Float, nullable=False)
    precio_anterior = Column(Float, nullable=True)
    categoria = Column(String(100), nullable=True)
    marca = Column(String(100), nullable=True)
    url_producto = Column(String(500), nullable=True)
    url_imagen = Column(String(500), nullable=True)
    creado = Column(DateTime, default=datetime.now)
    actualizado = Column(DateTime, default=datetime.now, index=True)

    historial = relationship(
        "HistorialPrecio",
        back_populates="producto",
        cascade="all, delete-orphan",
        order_by="HistorialPrecio.fecha",
    )

    def to_dict(self):
        return {
            "id": self.id,
            "supermercado": self.supermercado,
            "nombre": self.nombre,
            "precio": self.precio,
            "precio_anterior": self.precio_anterior,
            "categoria": self.categoria,
            "marca": self.marca,
            "ean": self.ean,
            "medida": self.medida,
            "url_producto": self.url_producto,
            "url_imagen": self.url_imagen,
            "fecha_scraping": self.actualizado.isoformat() if self.actualizado else None,
        }


class HistorialPrecio(Base):
    """Un precio observado. Solo se agrega una fila cuando el precio cambia."""

    __tablename__ = "precios"

    id = Column(Integer, primary_key=True, autoincrement=True)
    producto_id = Column(Integer, ForeignKey("productos.id"), nullable=False, index=True)
    precio = Column(Float, nullable=False)
    precio_anterior = Column(Float, nullable=True)
    fecha = Column(DateTime, default=datetime.now, index=True)

    producto = relationship("Producto", back_populates="historial")

    def to_dict(self):
        return {
            "precio": self.precio,
            "precio_anterior": self.precio_anterior,
            "fecha": self.fecha.isoformat() if self.fecha else None,
        }


class Cuenta(Base):
    """Cuenta de usuario de la app: nombre y contraseña (sin mail)."""

    __tablename__ = "cuentas"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # en minúsculas: "Esteban" y "esteban" son la misma cuenta
    nombre = Column(String(60), nullable=False, unique=True, index=True)
    clave_hash = Column(String(200), nullable=False)
    creado = Column(DateTime, default=datetime.now)

    sesiones = relationship("SesionCuenta", back_populates="cuenta", cascade="all, delete-orphan")

    @property
    def dueno(self) -> str:
        """Cómo figura la cuenta como dueña de listas (columna listas.usuario)."""
        return f"cuenta:{self.id}"

    def to_dict(self):
        return {"id": self.id, "nombre": self.nombre}


class SesionCuenta(Base):
    """Sesión iniciada en un navegador. Se guarda el hash del token, no el token."""

    __tablename__ = "sesiones_cuenta"

    token_hash = Column(String(64), primary_key=True)
    cuenta_id = Column(Integer, ForeignKey("cuentas.id"), nullable=False, index=True)
    creado = Column(DateTime, default=datetime.now)
    usado = Column(DateTime, default=datetime.now)

    cuenta = relationship("Cuenta", back_populates="sesiones")


class ListaGuardada(Base):
    """Una lista de compras guardada para volver a compararla con precios nuevos."""

    __tablename__ = "listas"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # dueño: "cuenta:<id>" (o el id anónimo de un navegador, de antes de las cuentas)
    usuario = Column(String(64), nullable=False, index=True)
    nombre = Column(String(120), nullable=False)
    # [{"producto_id", "texto", "nombre", "cantidad"}] en JSON
    items = Column(Text, nullable=False)
    # supermercados a considerar en JSON, o NULL para todos
    supermercados = Column(Text, nullable=True)
    creado = Column(DateTime, default=datetime.now)
    actualizado = Column(DateTime, default=datetime.now)

    ejecuciones = relationship(
        "EjecucionLista",
        back_populates="lista",
        cascade="all, delete-orphan",
        order_by="EjecucionLista.fecha",
    )


class EjecucionLista(Base):
    """Resultado de comparar una lista guardada en un momento dado."""

    __tablename__ = "ejecuciones_lista"

    id = Column(Integer, primary_key=True, autoincrement=True)
    lista_id = Column(Integer, ForeignKey("listas.id"), nullable=False, index=True)
    fecha = Column(DateTime, default=datetime.now, index=True)
    total_optimo = Column(Float, nullable=False)
    recomendado = Column(String(50), nullable=True)
    total_recomendado = Column(Float, nullable=True)
    # respuesta completa de la comparación, en JSON
    resultado = Column(Text, nullable=False)

    lista = relationship("ListaGuardada", back_populates="ejecuciones")

    def resumen(self):
        return {
            "id": self.id,
            "fecha": self.fecha.isoformat() if self.fecha else None,
            "total_optimo": self.total_optimo,
            "recomendado": self.recomendado,
            "total_recomendado": self.total_recomendado,
        }


class CorridaScraping(Base):
    """Una búsqueda de precios: todos los supermercados (o algunos), con su resultado."""

    __tablename__ = "corridas_scraping"

    id = Column(Integer, primary_key=True, autoincrement=True)
    inicio = Column(DateTime, default=datetime.now, index=True)
    fin = Column(DateTime, nullable=True)
    # programada (el scheduler) o manual (desde la vista de administrador)
    origen = Column(String(20), nullable=False, default="programada")
    # en_curso, ok, con_errores, interrumpida
    estado = Column(String(20), nullable=False, default="en_curso")

    resultados = relationship(
        "ResultadoScraping",
        back_populates="corrida",
        cascade="all, delete-orphan",
        order_by="ResultadoScraping.id",
    )

    def to_dict(self, con_detalle: bool = False):
        resultados = [r.to_dict(con_detalle) for r in self.resultados]
        return {
            "id": self.id,
            "inicio": self.inicio.isoformat() if self.inicio else None,
            "fin": self.fin.isoformat() if self.fin else None,
            "segundos": (self.fin - self.inicio).total_seconds()
            if self.fin and self.inicio
            else None,
            "origen": self.origen,
            "estado": self.estado,
            "productos": sum(r["productos"] for r in resultados),
            "cambios_precio": sum(r["cambios_precio"] for r in resultados),
            "errores": sum(1 for r in resultados if r["estado"] == "error"),
            "advertencias": sum(r["advertencias"] for r in resultados),
            "resultados": resultados,
        }


class ResultadoScraping(Base):
    """Lo que pasó con un supermercado dentro de una corrida."""

    __tablename__ = "resultados_scraping"

    id = Column(Integer, primary_key=True, autoincrement=True)
    corrida_id = Column(Integer, ForeignKey("corridas_scraping.id"), nullable=False, index=True)
    supermercado = Column(String(50), nullable=False, index=True)
    inicio = Column(DateTime, default=datetime.now)
    fin = Column(DateTime, nullable=True)
    # ok, advertencias (terminó pero algo falló en el camino), error, sin_productos
    estado = Column(String(20), nullable=False)
    productos = Column(Integer, nullable=False, default=0)
    nuevos = Column(Integer, nullable=False, default=0)
    cambios_precio = Column(Integer, nullable=False, default=0)
    error = Column(Text, nullable=True)
    # avisos del log (categorías que fallaron, etc.), en JSON
    detalle = Column(Text, nullable=True)
    advertencias = Column(Integer, nullable=False, default=0)

    corrida = relationship("CorridaScraping", back_populates="resultados")

    def to_dict(self, con_detalle: bool = False):
        import json

        datos = {
            "supermercado": self.supermercado,
            "inicio": self.inicio.isoformat() if self.inicio else None,
            "fin": self.fin.isoformat() if self.fin else None,
            "estado": self.estado,
            "productos": self.productos,
            "nuevos": self.nuevos,
            "cambios_precio": self.cambios_precio,
            "error": self.error,
            "advertencias": self.advertencias,
        }
        if con_detalle:
            datos["detalle"] = json.loads(self.detalle) if self.detalle else []
        return datos


def _renombrar_tabla_vieja():
    """
    La versión anterior guardaba una fila por producto y por scrapeo en `productos`.
    Si se encuentra ese esquema, se renombra a `productos_v1` para migrarlo.
    """
    insp = inspect(engine)
    if "productos" not in insp.get_table_names():
        return False
    columnas = {c["name"] for c in insp.get_columns("productos")}
    if "identificador" in columnas:
        return False
    indices = [i["name"] for i in insp.get_indexes("productos") if i.get("name")]
    with engine.begin() as conn:
        # los índices viejos chocarían por nombre con los de la tabla nueva
        for nombre in indices:
            conn.execute(text(f'DROP INDEX IF EXISTS "{nombre}"'))
        conn.execute(text("ALTER TABLE productos RENAME TO productos_v1"))
    return True


def init_db() -> bool:
    """Crea las tablas. Devuelve True si hay datos del esquema viejo para migrar."""
    vieja = _renombrar_tabla_vieja()
    Base.metadata.create_all(engine)
    return vieja
