import { useEffect, useState, type FormEvent } from "react";
import { api, pesos } from "../api";
import { Aviso } from "../componentes/Aviso";
import { admin, porcentaje, type Estadisticas, type FilaVariacion, type Variaciones as TV } from "./api";
import { miles } from "./comunes";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const haceDias = (n: number) => iso(new Date(Date.now() - n * 86400000));

const PERIODOS = [
  { dias: 7, nombre: "Última semana" },
  { dias: 30, nombre: "Último mes" },
  { dias: 90, nombre: "Últimos 3 meses" },
  { dias: 365, nombre: "Último año" },
];

export default function Variaciones() {
  const [desde, setDesde] = useState(haceDias(30));
  const [hasta, setHasta] = useState(iso(new Date()));
  const [supers, setSupers] = useState<string[]>([]);
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const [categorias, setCategorias] = useState<string[]>([]);
  const [categoria, setCategoria] = useState("");
  const [texto, setTexto] = useState("");
  const [datos, setDatos] = useState<TV | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lado, setLado] = useState<"aumentos" | "bajas">("aumentos");

  async function consultar(d = desde, h = hasta) {
    setCargando(true);
    setError(null);
    try {
      setDatos(
        await admin.variaciones({
          desde: d,
          hasta: h,
          supermercado: [...elegidos],
          categoria: categoria || undefined,
          q: texto.trim() || undefined,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    api.supermercados().then(setSupers, () => setSupers([]));
    admin.categorias().then(setCategorias, () => setCategorias([]));
    consultar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function periodo(dias: number) {
    const d = haceDias(dias);
    const h = iso(new Date());
    setDesde(d);
    setHasta(h);
    consultar(d, h);
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    consultar();
  }

  const lista = datos ? (lado === "aumentos" ? datos.aumentos : datos.bajas) : [];

  return (
    <section>
      <h1>Aumentos por período</h1>
      <p className="sutil">
        Compara el precio de cada producto al final de dos días. Solo entran los productos que ya tenían
        precio en la fecha de inicio.
      </p>

      <form className="panel filtros" onSubmit={enviar}>
        <div className="atajos">
          {PERIODOS.map((p) => (
            <button
              type="button"
              key={p.dias}
              className={`chip ${desde === haceDias(p.dias) && hasta === iso(new Date()) ? "activo" : ""}`}
              onClick={() => periodo(p.dias)}
            >
              {p.nombre}
            </button>
          ))}
        </div>
        <div className="campos">
          <label className="campo">
            <span>Desde</span>
            <input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />
          </label>
          <label className="campo">
            <span>Hasta</span>
            <input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />
          </label>
          <label className="campo">
            <span>Categoría</span>
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
              <option value="">Todas</option>
              {categorias.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="campo">
            <span>Producto</span>
            <input
              type="search"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Por ejemplo: yerba"
            />
          </label>
        </div>
        <div className="chips" role="group" aria-label="Supermercados">
          {supers.map((s) => (
            <button
              type="button"
              key={s}
              className={`chip ${elegidos.has(s) ? "activo" : ""}`}
              aria-pressed={elegidos.has(s)}
              onClick={() =>
                setElegidos((x) => {
                  const n = new Set(x);
                  if (n.has(s)) n.delete(s);
                  else n.add(s);
                  return n;
                })
              }
            >
              {s}
            </button>
          ))}
          <span className="sutil chico">{elegidos.size ? "" : "Todos los supermercados"}</span>
        </div>
        <button type="submit" className="boton primario" disabled={cargando}>
          {cargando ? "Calculando…" : "Calcular"}
        </button>
      </form>

      {error && <Aviso tipo="error">{error}</Aviso>}

      {datos && datos.total.comparables === 0 && (
        <Aviso tipo="info">
          No hay productos con precio en las dos fechas. Probá con un período que empiece después de la
          primera búsqueda de precios.
        </Aviso>
      )}

      {datos && datos.total.comparables > 0 && (
        <>
          <p className="conclusion">
            Entre el {new Date(datos.desde + "T12:00").toLocaleDateString("es-UY")} y el{" "}
            {new Date(datos.hasta + "T12:00").toLocaleDateString("es-UY")}, los precios variaron{" "}
            <Variacion valor={datos.total.variacion_promedio} /> en promedio. Subieron{" "}
            {miles(datos.total.suben)} de {miles(datos.total.comparables)} productos y bajaron{" "}
            {miles(datos.total.bajan)}.
          </p>

          <h2 className="subtitulo">Por supermercado</h2>
          <TablaEstadisticas
            filas={datos.por_supermercado.map((s) => ({ nombre: s.supermercado, ...s }))}
            titulo="Supermercado"
          />

          <h2 className="subtitulo">Productos que más cambiaron</h2>
          <div className="pestanas" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={lado === "aumentos"}
              onClick={() => setLado("aumentos")}
            >
              Subieron ({datos.aumentos.length})
            </button>
            <button type="button" role="tab" aria-selected={lado === "bajas"} onClick={() => setLado("bajas")}>
              Bajaron ({datos.bajas.length})
            </button>
          </div>
          <TablaProductos key={lado} filas={lista} />

          <h2 className="subtitulo">Por categoría</h2>
          <TablaEstadisticas
            filas={datos.por_categoria.map((c) => ({ nombre: c.categoria, ...c }))}
            titulo="Categoría"
          />
        </>
      )}
    </section>
  );
}

function Variacion({ valor }: { valor: number | null }) {
  const clase = valor === null ? "" : valor > 0.05 ? "sube" : valor < -0.05 ? "baja" : "";
  return <strong className={`variacion ${clase}`}>{porcentaje(valor)}</strong>;
}

function TablaEstadisticas({
  filas,
  titulo,
}: {
  filas: ({ nombre: string } & Estadisticas)[];
  titulo: string;
}) {
  const maximo = Math.max(1, ...filas.map((f) => Math.abs(f.variacion_promedio ?? 0)));
  return (
    <div className="tabla-scroll">
      <table className="tabla">
        <thead>
          <tr>
            <th>{titulo}</th>
            <th className="num">Productos</th>
            <th className="num">Subieron</th>
            <th className="num">Bajaron</th>
            <th className="num">Mediana</th>
            <th>Variación promedio</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => {
            const v = f.variacion_promedio ?? 0;
            return (
              <tr key={f.nombre}>
                <td className="fuerte">{f.nombre}</td>
                <td className="num">{miles(f.comparables)}</td>
                <td className="num">{miles(f.suben)}</td>
                <td className="num">{miles(f.bajan)}</td>
                <td className="num">{porcentaje(f.variacion_mediana)}</td>
                <td>
                  <span className="barra-variacion">
                    <span className="eje-cero" />
                    <span
                      className={`barra ${v >= 0 ? "sube" : "baja"}`}
                      style={{
                        width: `${(Math.abs(v) / maximo) * 50}%`,
                        [v >= 0 ? "left" : "right"]: "50%",
                      }}
                    />
                  </span>
                  <Variacion valor={f.variacion_promedio} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const VISIBLES = 15;

function TablaProductos({ filas }: { filas: FilaVariacion[] }) {
  const [todas, setTodas] = useState(false);
  if (!filas.length) return <p className="sutil">Ninguno en este período.</p>;
  const mostradas = todas ? filas : filas.slice(0, VISIBLES);
  return (
    <>
    <div className="tabla-scroll">
      <table className="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th>Supermercado</th>
            <th className="num">Antes</th>
            <th className="num">Después</th>
            <th className="num">Cambio</th>
          </tr>
        </thead>
        <tbody>
          {mostradas.map((f) => (
            <tr key={f.producto.id}>
              <td>
                <a href={`#/admin/producto/${f.producto.id}`}>{f.producto.nombre}</a>
                {f.producto.categoria && <span className="sutil chico bloque">{f.producto.categoria}</span>}
              </td>
              <td>{f.producto.supermercado}</td>
              <td className="num">{pesos(f.precio_inicio)}</td>
              <td className="num">{pesos(f.precio_fin)}</td>
              <td className="num">
                <Variacion valor={f.variacion} />
                <span className="sutil chico bloque">
                  {f.diferencia > 0 ? "+" : ""}
                  {pesos(f.diferencia)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {filas.length > VISIBLES && (
      <button type="button" className="boton chico mas-filas" onClick={() => setTodas(!todas)}>
        {todas ? "Ver menos" : `Ver los ${filas.length}`}
      </button>
    )}
    </>
  );
}
