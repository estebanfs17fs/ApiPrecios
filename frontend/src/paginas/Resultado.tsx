import { useEffect, useState, type FormEvent } from "react";
import { api, fecha, pesos, type Fila, type Lista, type Resultado } from "../api";
import { Aviso } from "../componentes/Aviso";
import { Historial } from "../componentes/Historial";
import { ir } from "../ruta";

function claveTildes(ejecucion: number) {
  return `listita_tildes_${ejecucion}`;
}

function leerTildes(ejecucion: number): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(claveTildes(ejecucion)) ?? "[]"));
  } catch {
    return new Set();
  }
}

function textoParaCompartir(lista: Lista, r: Resultado) {
  const lineas = [`${lista.nombre}: ${pesos(r.combinacion_optima.total)}`];
  for (const s of r.combinacion_optima.por_supermercado) {
    lineas.push("", `${s.supermercado} (${pesos(s.total)})`);
    for (const f of s.detalle) {
      lineas.push(`- ${f.cantidad} × ${f.producto.nombre}: ${pesos(f.subtotal)}`);
    }
  }
  if (r.combinacion_optima.faltantes.length) {
    lineas.push("", "No encontrado:");
    for (const i of r.combinacion_optima.faltantes) lineas.push(`- ${r.items[i].descripcion}`);
  }
  return lineas.join("\n");
}

export default function ResultadoLista({ id, ejecucionId }: { id: number; ejecucionId: number }) {
  const [lista, setLista] = useState<Lista | null>(null);
  const [r, setR] = useState<Resultado | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recomparando, setRecomparando] = useState(false);
  const [tildes, setTildes] = useState(() => leerTildes(ejecucionId));
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    Promise.all([api.lista(id), api.ejecucion(id, ejecucionId)]).then(
      ([l, res]) => {
        setLista(l);
        setR(res);
      },
      (e) => setError(e.message),
    );
  }, [id, ejecucionId]);

  function tildar(clave: string) {
    setTildes((actual) => {
      const nuevo = new Set(actual);
      if (nuevo.has(clave)) nuevo.delete(clave);
      else nuevo.add(clave);
      try {
        localStorage.setItem(claveTildes(ejecucionId), JSON.stringify([...nuevo]));
      } catch {
        /* sin almacenamiento */
      }
      return nuevo;
    });
  }

  async function recomparar() {
    setRecomparando(true);
    try {
      const nuevo = await api.ejecutar(id);
      ir(`/lista/${id}/resultado/${nuevo.ejecucion!.id}`);
    } catch (e) {
      setError((e as Error).message);
      setRecomparando(false);
    }
  }

  async function copiar() {
    if (!lista || !r) return;
    try {
      await navigator.clipboard.writeText(textoParaCompartir(lista, r));
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setError("No se pudo copiar al portapapeles");
    }
  }

  if (error) return <Aviso tipo="error">{error}</Aviso>;
  if (!lista || !r) return <p className="sutil">Cargando…</p>;

  const optima = r.combinacion_optima;
  // por producto, lo más caro que sale en algún súper (sin contar los "parecidos")
  const masCaro = new Map<number, number>();
  for (const sup of r.supermercados) {
    for (const f of sup.detalle) {
      if (f.aproximado) continue;
      masCaro.set(f.indice, Math.max(masCaro.get(f.indice) ?? 0, f.subtotal));
    }
  }
  const ahorroDe = (f: Fila) => Math.max(0, (masCaro.get(f.indice) ?? f.subtotal) - f.subtotal);
  const ahorroTotal = optima.detalle.reduce((suma, f) => suma + ahorroDe(f), 0);
  const recomendado = r.supermercados.find((s) => s.supermercado === r.recomendado);
  const ahorro = recomendado ? recomendado.total - optima.total : 0;
  const eligio = optima.detalle.some((f) => f.elegido);
  const extra = optima.total_mas_barato != null ? optima.total - optima.total_mas_barato : 0;
  const ultima = lista.ejecuciones?.[0];
  const esVieja = ultima && ultima.id !== ejecucionId;

  return (
    <section className="resultado-pagina">
      <div className="titulo-pagina">
        <a href="#/" className="volver">
          Mis listas
        </a>
        <a href={`#/lista/${id}`} className="boton fantasma chico">
          Editar lista
        </a>
      </div>

      <Nombre lista={lista} onCambio={setLista} />
      <p className="sutil">
        Precios del {fecha(r.ejecucion!.fecha)}
        {esVieja && (
          <>
            {". "}
            <a href={`#/lista/${id}/resultado/${ultima.id}`}>Ver la más reciente</a>
          </>
        )}
      </p>

      <div className="resumen">
        <div className="resumen-principal">
          <span className="sutil">
            {eligio
              ? "Tu compra, con los supermercados que elegiste"
              : "Comprando cada cosa donde está más barata"}
          </span>
          <strong className="total">{pesos(optima.total)}</strong>
          <span className="sutil">
            en {optima.por_supermercado.length}{" "}
            {optima.por_supermercado.length === 1 ? "supermercado" : "supermercados"}
          </span>
          {ahorroTotal >= 1 && (
            <span className="ahorro-total grande">
              Ahorrás {pesos(ahorroTotal)} frente a comprar cada cosa donde está más cara
            </span>
          )}
          {extra > 0.5 && (
            <span className="extra-eleccion">
              {pesos(extra)} más que comprando todo donde es más barato
            </span>
          )}
        </div>
        {recomendado && optima.por_supermercado.length > 1 && (
          <div className="resumen-alternativa">
            <span className="sutil">Si preferís ir a un solo lugar</span>
            <strong>
              {recomendado.supermercado}: {pesos(recomendado.total)}
            </strong>
            {ahorro > 0.5 && (
              <span className="ahorro">Dividiendo la compra ahorrás {pesos(ahorro)}</span>
            )}
          </div>
        )}
      </div>

      {optima.por_supermercado.length > 0 && (
        <section className="reparto" aria-label="Cómo se reparte la compra">
          <h2 className="subtitulo">Cómo se reparte la compra</h2>
          <div className="reparto-barra" aria-hidden="true">
            {optima.por_supermercado.map((s, i) => (
              <span
                key={s.supermercado}
                className={`tramo tramo-${i % 6}`}
                style={{ flexGrow: s.total || 1 }}
              />
            ))}
          </div>
          <ul className="reparto-lista">
            {optima.por_supermercado.map((s, i) => (
              <li key={s.supermercado}>
                <span className={`punto tramo-${i % 6}`} aria-hidden="true" />
                <a href={`#super-${i}`} className="reparto-super">
                  {s.supermercado}
                </a>
                <span className="sutil">
                  {s.detalle.length} {s.detalle.length === 1 ? "producto" : "productos"}
                </span>
                <span className="reparto-total">{pesos(s.total)}</span>
                <span className="sutil reparto-pct">
                  {Math.round((s.total / (optima.total || 1)) * 100)}%
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="acciones">
        <button
          type="button"
          className="boton primario"
          disabled={recomparando}
          onClick={recomparar}
        >
          {recomparando ? "Comparando…" : "Volver a comparar con precios de hoy"}
        </button>
        <button type="button" className="boton" onClick={copiar}>
          {copiado ? "¡Copiada!" : "Copiar las listas"}
        </button>
      </div>

      <h2 className="subtitulo">La lista de cada supermercado</h2>
      <div className="por-super">
        {optima.por_supermercado.map((s, i) => (
          <article key={s.supermercado} id={`super-${i}`} className="tarjeta lista-super">
            <header>
              <h3>{s.supermercado}</h3>
              <span className="total-super">{pesos(s.total)}</span>
            </header>
            <ul>
              {s.detalle.map((f) => (
                <FilaCompra
                  key={f.indice}
                  fila={f}
                  pedido={r.items[f.indice].descripcion}
                  ahorro={ahorroDe(f)}
                  tildado={tildes.has(`${s.supermercado}-${f.indice}`)}
                  onTildar={() => tildar(`${s.supermercado}-${f.indice}`)}
                />
              ))}
            </ul>
          </article>
        ))}
      </div>

      {optima.faltantes.length > 0 && (
        <Aviso tipo="info">
          No encontramos en ningún supermercado:{" "}
          {optima.faltantes.map((i) => r.items[i].descripcion).join(", ")}.
        </Aviso>
      )}

      <h2 className="subtitulo">Toda la lista en un solo supermercado</h2>
      <table className="tabla">
        <thead>
          <tr>
            <th>Supermercado</th>
            <th className="num">Tiene</th>
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {r.supermercados.map((s) => (
            <tr
              key={s.supermercado}
              className={s.supermercado === r.recomendado ? "destacada" : ""}
            >
              <td>
                {s.supermercado}
                {s.faltantes.length > 0 && (
                  <span className="sutil chico bloque">
                    Le falta: {s.faltantes.map((i) => r.items[i].descripcion).join(", ")}
                  </span>
                )}
              </td>
              <td className="num">
                {s.encontrados}/{r.items.length}
              </td>
              <td className="num">{pesos(s.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {lista.ejecuciones && lista.ejecuciones.length > 0 && (
        <>
          <h2 className="subtitulo">Cómo cambió el total</h2>
          <Historial id={id} ejecuciones={lista.ejecuciones} actual={ejecucionId} />
        </>
      )}
    </section>
  );
}

function Nombre({ lista, onCambio }: { lista: Lista; onCambio: (l: Lista) => void }) {
  const [editando, setEditando] = useState(false);
  const [nombre, setNombre] = useState(lista.nombre);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const nuevo = nombre.trim();
    if (!nuevo || nuevo === lista.nombre) {
      setEditando(false);
      return;
    }
    try {
      const actualizada = await api.actualizar(lista.id, {
        nombre: nuevo,
        items: lista.items,
        supermercados: lista.supermercados,
      });
      onCambio({ ...lista, nombre: actualizada.nombre });
      setEditando(false);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!editando) {
    return (
      <div className="nombre-lista">
        <h1>{lista.nombre}</h1>
        <button
          type="button"
          className="boton fantasma chico"
          onClick={() => {
            setNombre(lista.nombre);
            setEditando(true);
          }}
        >
          Cambiar nombre
        </button>
      </div>
    );
  }
  return (
    <form className="nombre-lista editando" onSubmit={guardar}>
      <label className="visualmente-oculto" htmlFor="nombre-lista">
        Nombre de la lista
      </label>
      <input
        id="nombre-lista"
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        maxLength={120}
        autoFocus
      />
      <button type="submit" className="boton primario chico">
        Guardar
      </button>
      <button type="button" className="boton fantasma chico" onClick={() => setEditando(false)}>
        Cancelar
      </button>
      {error && <span className="error-texto">{error}</span>}
    </form>
  );
}

function FilaCompra({
  fila,
  pedido,
  ahorro,
  tildado,
  onTildar,
}: {
  fila: Fila;
  pedido: string;
  ahorro: number;
  tildado: boolean;
  onTildar: () => void;
}) {
  const p = fila.producto;
  return (
    <li className={tildado ? "tildado" : ""}>
      <label>
        <input type="checkbox" checked={tildado} onChange={onTildar} />
        <span className="fila-texto">
          <span className="fila-nombre">
            {fila.cantidad} × {p.nombre}
          </span>
          {fila.elegido && <span className="marca-eleccion propia">elegido por vos</span>}
          {fila.aproximado && <span className="nota-parecido">parecido a "{pedido}"</span>}
          <span className="sutil chico bloque">
            {pesos(p.precio)} c/u
            {p.url_producto && (
              <>
                {". "}
                <a href={p.url_producto} target="_blank" rel="noopener noreferrer">
                  Ver en la web
                </a>
              </>
            )}
          </span>
        </span>
        <span className="subtotal">
          {pesos(fila.subtotal)}
          {ahorro >= 1 && <span className="ahorro-item bloque">ahorrás {pesos(ahorro)}</span>}
        </span>
      </label>
    </li>
  );
}
