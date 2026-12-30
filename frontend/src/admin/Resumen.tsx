import { useCallback, useEffect, useState } from "react";
import { ErrorApi } from "../api";
import { Aviso } from "../componentes/Aviso";
import { admin, duracion, fechaHoraLarga, type Resumen as TResumen } from "./api";
import { Estado, miles } from "./comunes";

export default function Resumen({ onSinPermiso }: { onSinPermiso: () => void }) {
  const [datos, setDatos] = useState<TResumen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [disponibles, setDisponibles] = useState<{ clave: string; nombre: string }[]>([]);
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const [lanzando, setLanzando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      setDatos(await admin.resumen());
      setError(null);
    } catch (e) {
      if (e instanceof ErrorApi && e.estado === 401) onSinPermiso();
      else setError((e as Error).message);
    }
  }, [onSinPermiso]);

  useEffect(() => {
    cargar();
    admin.disponibles().then(setDisponibles, () => setDisponibles([]));
  }, [cargar]);

  // mientras corre una búsqueda, se refresca para ver el avance
  useEffect(() => {
    if (!datos?.en_curso) return;
    const t = setInterval(cargar, 10000);
    return () => clearInterval(t);
  }, [datos?.en_curso, cargar]);

  async function lanzar() {
    setLanzando(true);
    setAviso(null);
    try {
      await admin.scrapear([...elegidos]);
      setAviso(
        elegidos.size
          ? `Búsqueda iniciada en ${elegidos.size === 1 ? "1 supermercado" : `${elegidos.size} supermercados`}.`
          : "Búsqueda iniciada en todos los supermercados.",
      );
      setTimeout(cargar, 1500);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLanzando(false);
    }
  }

  function alternar(clave: string) {
    setElegidos((s) => {
      const n = new Set(s);
      if (n.has(clave)) n.delete(clave);
      else n.add(clave);
      return n;
    });
  }

  if (error && !datos) return <Aviso tipo="error">{error}</Aviso>;
  if (!datos) return <p className="sutil">Cargando…</p>;

  const p = datos.programacion;
  const curso = datos.en_curso;

  return (
    <section>
      <h1>Estado de los datos</h1>
      <p className="sutil">
        {miles(datos.productos)} productos con precio.{" "}
        {p.hora
          ? `La búsqueda de precios corre todos los días a las ${p.hora}.`
          : `La búsqueda de precios corre cada ${p.cada_horas} horas.`}{" "}
        {p.proxima && `Próxima: ${fechaHoraLarga(p.proxima)}.`}
      </p>

      {error && <Aviso tipo="error">{error}</Aviso>}

      {curso ? (
        <div className="panel en-curso" role="status">
          <h2>Buscando precios ahora</h2>
          <p className="sutil">
            Empezó {fechaHoraLarga(curso.inicio)}
            {curso.origen === "manual" ? ", lanzada a mano" : ""}. Esta página se actualiza sola.
          </p>
          <ul className="avance">
            {curso.resultados.map((r) => (
              <li key={r.supermercado}>
                <span>{r.supermercado}</span>
                <Estado estado={r.estado} />
                <span className="num">{miles(r.productos)} productos</span>
              </li>
            ))}
            <li className="sutil">
              <span>Siguiente supermercado…</span>
            </li>
          </ul>
        </div>
      ) : (
        <div className="panel lanzar">
          <div>
            <h2>Buscar precios ahora</h2>
            <p className="sutil chico">
              Sin elegir ninguno se buscan todos. Una búsqueda completa tarda varias horas.
            </p>
            <div className="chips">
              {disponibles.map((s) => (
                <button
                  type="button"
                  key={s.clave}
                  className={`chip ${elegidos.has(s.clave) ? "activo" : ""}`}
                  aria-pressed={elegidos.has(s.clave)}
                  onClick={() => alternar(s.clave)}
                >
                  {s.nombre}
                </button>
              ))}
            </div>
          </div>
          <button type="button" className="boton primario" disabled={lanzando} onClick={lanzar}>
            {lanzando
              ? "Iniciando…"
              : elegidos.size
                ? `Buscar en ${elegidos.size === 1 ? "1 supermercado" : `${elegidos.size} supermercados`}`
                : "Buscar en todos"}
          </button>
        </div>
      )}
      {aviso && <Aviso tipo="info">{aviso}</Aviso>}

      <h2 className="subtitulo">Por supermercado</h2>
      <div className="tabla-scroll">
        <table className="tabla">
          <thead>
            <tr>
              <th>Supermercado</th>
              <th className="num">Productos</th>
              <th>Precios al día de</th>
              <th className="num">Cambios en 7 días</th>
              <th>Última búsqueda</th>
            </tr>
          </thead>
          <tbody>
            {datos.supermercados.map((s) => (
              <tr key={s.supermercado}>
                <td className="fuerte">{s.supermercado}</td>
                <td className="num">{miles(s.productos)}</td>
                <td>{fechaHoraLarga(s.ultima_actualizacion)}</td>
                <td className="num">{miles(s.cambios_7_dias)}</td>
                <td>
                  {s.ultimo_scraping ? (
                    <>
                      <Estado estado={s.ultimo_scraping.estado} />
                      {s.ultimo_scraping.error && (
                        <span className="sutil chico bloque recortado" title={s.ultimo_scraping.error}>
                          {s.ultimo_scraping.error}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="sutil">Sin registro</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {datos.ultima_corrida && (
        <>
          <h2 className="subtitulo">Última búsqueda terminada</h2>
          <a className="panel enlace-panel" href={`#/admin/corridas/${datos.ultima_corrida.id}`}>
            <span>
              <Estado estado={datos.ultima_corrida.estado} /> {fechaHoraLarga(datos.ultima_corrida.inicio)}
            </span>
            <span className="sutil">
              {miles(datos.ultima_corrida.productos)} productos, {miles(datos.ultima_corrida.cambios_precio)}{" "}
              cambios de precio, {duracion(datos.ultima_corrida.segundos)}
            </span>
            <span className="ver">Ver detalle</span>
          </a>
        </>
      )}
    </section>
  );
}
