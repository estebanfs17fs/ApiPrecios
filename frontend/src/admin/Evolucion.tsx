import { useEffect, useState } from "react";
import { api, fecha, pesos, type Grupo } from "../api";
import { Aviso } from "../componentes/Aviso";
import { admin, type Evolucion as TE } from "./api";
import { GraficoPrecios } from "./Grafico";

export default function Evolucion({ id }: { id: number | null }) {
  const [q, setQ] = useState("");
  const [grupos, setGrupos] = useState<Grupo[] | null>(null);
  const [datos, setDatos] = useState<TE | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    admin.evolucion(id).then(setDatos, (e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    const termino = q.trim();
    if (termino.length < 2) {
      setGrupos(null);
      return;
    }
    const control = new AbortController();
    const t = setTimeout(() => {
      api.buscar(termino, control.signal).then(setGrupos, () => {});
    }, 300);
    return () => {
      clearTimeout(t);
      control.abort();
    };
  }, [q]);

  const nombre = datos?.series.find((s) => s.producto.id === id)?.producto.nombre;

  return (
    <section>
      <h1>{nombre ?? "Historial de un producto"}</h1>
      <p className="sutil">
        Cada vez que cambió el precio, en todos los supermercados que tienen el mismo producto.
      </p>

      <label className="campo buscar-producto">
        <span>{id ? "Buscar otro producto" : "Buscar un producto"}</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Por ejemplo: arroz saman 1 kg"
          autoComplete="off"
        />
      </label>
      {grupos && (
        <ul className="lista-busqueda panel">
          {grupos.slice(0, 10).map((g) => (
            <li key={g.ofertas[0].id}>
              <a href={`#/admin/producto/${g.ofertas[0].id}`} onClick={() => setQ("")}>
                {g.nombre}
              </a>
              <span className="sutil chico">
                {g.ofertas.length === 1 ? "1 supermercado" : `${g.ofertas.length} supermercados`}, desde{" "}
                {pesos(g.precio_min)}
              </span>
            </li>
          ))}
          {grupos.length === 0 && <li className="sutil">No encontré "{q.trim()}".</li>}
        </ul>
      )}

      {error && <Aviso tipo="error">{error}</Aviso>}
      {id && !datos && !error && <p className="sutil">Cargando…</p>}

      {datos && (
        <>
          <div className="panel">
            <GraficoPrecios
              series={datos.series.map((s) => ({
                nombre: s.producto.supermercado,
                puntos: s.historial.map((h) => ({ fecha: h.fecha, precio: h.precio })),
              }))}
            />
          </div>
          <h2 className="subtitulo">Cambios de precio</h2>
          <div className="historiales">
            {datos.series.map((s) => (
              <div key={s.producto.id} className="panel">
                <h3>{s.producto.supermercado}</h3>
                <p className="sutil chico recortado" title={s.producto.nombre}>
                  {s.producto.nombre}
                </p>
                <table className="tabla compacta">
                  <tbody>
                    {[...s.historial].reverse().map((h, i, todos) => {
                      const anterior = todos[i + 1];
                      const cambio = anterior ? ((h.precio - anterior.precio) / anterior.precio) * 100 : null;
                      return (
                        <tr key={h.fecha}>
                          <td>{fecha(h.fecha)}</td>
                          <td className="num">{pesos(h.precio)}</td>
                          <td className="num">
                            {cambio === null ? (
                              <span className="sutil">Primer precio</span>
                            ) : (
                              <span className={`variacion ${cambio > 0 ? "sube" : "baja"}`}>
                                {cambio > 0 ? "+" : ""}
                                {cambio.toFixed(1)} %
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
