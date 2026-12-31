import { useEffect, useState } from "react";
import { Aviso } from "../componentes/Aviso";
import { admin, duracion, fechaHoraLarga, type Corrida } from "./api";
import { Estado, miles } from "./comunes";

export default function Corridas({ id }: { id: number | null }) {
  return id ? <Detalle id={id} /> : <Lista />;
}

function Lista() {
  const [corridas, setCorridas] = useState<Corrida[] | null>(null);
  const [hayMas, setHayMas] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    admin.corridas().then(
      (c) => {
        setCorridas(c);
        setHayMas(c.length === 30);
      },
      (e) => setError(e.message),
    );
  }, []);

  async function masViejas() {
    const ultima = corridas?.[corridas.length - 1];
    if (!ultima) return;
    const mas = await admin.corridas(ultima.id);
    setCorridas((c) => [...(c ?? []), ...mas]);
    setHayMas(mas.length === 30);
  }

  return (
    <section>
      <h1>Búsquedas de precios</h1>
      <p className="sutil">Cada vez que se trajeron precios, con lo que pasó en cada supermercado.</p>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {corridas === null && !error && <p className="sutil">Cargando…</p>}
      {corridas?.length === 0 && (
        <div className="vacio">
          <h2>Todavía no hubo búsquedas</h2>
          <p>La primera corre a la hora programada, o lanzala desde Estado.</p>
          <a className="boton primario" href="#/admin">
            Ir a Estado
          </a>
        </div>
      )}
      {corridas && corridas.length > 0 && (
        <div className="tabla-scroll">
          <table className="tabla filas-enlace">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Resultado</th>
                <th className="num">Productos</th>
                <th className="num">Cambios de precio</th>
                <th>Supermercados con problemas</th>
                <th className="num">Duración</th>
              </tr>
            </thead>
            <tbody>
              {corridas.map((c) => {
                const problemas = c.resultados.filter((r) => r.estado !== "ok");
                return (
                  <tr key={c.id}>
                    <td>
                      <a href={`#/admin/corridas/${c.id}`} className="fuerte">
                        {fechaHoraLarga(c.inicio)}
                      </a>
                      {c.origen === "manual" && <span className="sutil chico bloque">Lanzada a mano</span>}
                    </td>
                    <td>
                      <Estado estado={c.estado} />
                    </td>
                    <td className="num">{miles(c.productos)}</td>
                    <td className="num">{miles(c.cambios_precio)}</td>
                    <td>
                      {problemas.length ? (
                        problemas.map((r) => r.supermercado).join(", ")
                      ) : (
                        <span className="sutil">Ninguno</span>
                      )}
                    </td>
                    <td className="num">{duracion(c.segundos)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {hayMas && (
        <button type="button" className="boton" onClick={masViejas}>
          Ver búsquedas anteriores
        </button>
      )}
    </section>
  );
}

function Detalle({ id }: { id: number }) {
  const [c, setC] = useState<Corrida | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    admin.corrida(id).then(setC, (e) => setError(e.message));
  }, [id]);

  if (error) return <Aviso tipo="error">{error}</Aviso>;
  if (!c) return <p className="sutil">Cargando…</p>;

  return (
    <section>
      <a href="#/admin/corridas" className="volver">
        Todas las búsquedas
      </a>
      <h1>Búsqueda del {fechaHoraLarga(c.inicio)}</h1>
      <p className="sutil">
        <Estado estado={c.estado} /> {c.origen === "manual" ? "Lanzada a mano. " : "Programada. "}
        {miles(c.productos)} productos y {miles(c.cambios_precio)} cambios de precio en{" "}
        {duracion(c.segundos)}.
      </p>

      <div className="resultados-super">
        {c.resultados.map((r) => (
          <article key={r.supermercado} className={`panel resultado-super ${r.estado}`}>
            <header>
              <h2>{r.supermercado}</h2>
              <Estado estado={r.estado} />
            </header>
            <dl className="cifras">
              <div>
                <dt>Productos</dt>
                <dd>{miles(r.productos)}</dd>
              </div>
              <div>
                <dt>Nuevos</dt>
                <dd>{miles(r.nuevos)}</dd>
              </div>
              <div>
                <dt>Cambiaron de precio</dt>
                <dd>{miles(r.cambios_precio)}</dd>
              </div>
              <div>
                <dt>Tardó</dt>
                <dd>
                  {r.inicio && r.fin
                    ? duracion((new Date(r.fin).getTime() - new Date(r.inicio).getTime()) / 1000)
                    : "En curso"}
                </dd>
              </div>
            </dl>
            {r.error && (
              <div className="error-super">
                <strong>Error</strong>
                <code>{r.error}</code>
              </div>
            )}
            {r.detalle && r.detalle.length > 0 && (
              <details>
                <summary>
                  {r.advertencias === 1 ? "1 aviso" : `${miles(r.advertencias)} avisos`}
                  {r.advertencias > r.detalle.length && ` (se muestran los primeros ${r.detalle.length})`}
                </summary>
                <ol className="avisos">
                  {r.detalle.map((a, i) => (
                    <li key={i} className={a.nivel}>
                      <time>{new Date(a.hora).toLocaleTimeString("es-UY")}</time>
                      <span>{a.mensaje}</span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </article>
        ))}
        {c.resultados.length === 0 && <p className="sutil">Todavía no terminó ningún supermercado.</p>}
      </div>
    </section>
  );
}
