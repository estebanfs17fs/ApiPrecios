import { useId, useState, type KeyboardEvent } from "react";
import { pesos, type Producto } from "../api";

const VISIBLES = 4;

// Precios de un producto en cada supermercado, del más barato al más caro.
const simple = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");

export function Opciones({
  ofertas,
  cantidad = 1,
  compacto = false,
  nombre = "",
  elegido,
  onElegir,
}: {
  ofertas: Producto[];
  cantidad?: number;
  compacto?: boolean;
  /** nombre del item: el de cada supermercado se muestra solo si es distinto */
  nombre?: string;
  /** supermercado donde se va a comprar (con onElegir, se puede cambiar) */
  elegido?: string;
  onElegir?: (supermercado: string) => void;
}) {
  const [todas, setTodas] = useState(false);
  const grupo = useId();
  if (!ofertas.length) {
    return <p className="sutil chico">No está en los supermercados elegidos.</p>;
  }
  const ordenadas = [...ofertas].sort((a, b) => a.precio - b.precio);
  const mejor = ordenadas[0].precio;
  // el elegido siempre a la vista, aunque esté más abajo
  const mostradas =
    todas || !elegido
      ? todas
        ? ordenadas
        : ordenadas.slice(0, VISIBLES)
      : ordenadas.filter((o, i) => i < VISIBLES || o.supermercado === elegido);

  return (
    <ol className={`opciones ${compacto ? "compacto" : ""} ${onElegir ? "elegible" : ""}`}>
      {mostradas.map((o) => {
        const i = ordenadas.indexOf(o);
        const clases = [
          i === 0 && ordenadas.length > 1 ? "mejor" : "",
          onElegir && o.supermercado === elegido ? "elegida" : "",
        ].join(" ");
        return (
          <li
            key={o.id}
            className={clases}
            onClick={onElegir ? () => onElegir(o.supermercado) : undefined}
            // en la búsqueda, cada precio es un botón: agrega el producto comprándolo ahí
            {...(onElegir && compacto
              ? {
                  role: "button",
                  tabIndex: 0,
                  title: `Agregar comprando en ${o.supermercado}`,
                  "aria-label": `Agregar comprando en ${o.supermercado}, ${pesos(o.precio)}`,
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onElegir(o.supermercado);
                    }
                  },
                }
              : {})}
          >
            {onElegir && !compacto && (
              <input
                type="radio"
                name={grupo}
                checked={o.supermercado === elegido}
                onChange={() => onElegir(o.supermercado)}
                aria-label={`Comprar en ${o.supermercado}`}
              />
            )}
            <span className="super">{o.supermercado}</span>
            <span className="precio">
              {o.precio_anterior && o.precio_anterior > o.precio && (
                <s className="sutil">{pesos(o.precio_anterior)}</s>
              )}{" "}
              {pesos(o.precio)}
            </span>
            {!compacto && (
              <span className="dif sutil">
                {i === 0
                  ? ordenadas.length > 1
                    ? "el más barato"
                    : "único"
                  : `+${pesos((o.precio - mejor) * cantidad)}`}
              </span>
            )}
            {!compacto && simple(o.nombre) !== simple(nombre) && (
              <span className="nombre-en-super sutil" title={o.nombre}>
                {o.url_producto ? (
                  <a href={o.url_producto} target="_blank" rel="noopener noreferrer">
                    {o.nombre}
                  </a>
                ) : (
                  o.nombre
                )}
              </span>
            )}
          </li>
        );
      })}
      {ordenadas.length > VISIBLES && (
        <li className="mas">
          <button type="button" className="enlace" onClick={() => setTodas(!todas)}>
            {todas ? "Ver menos" : `Ver ${ordenadas.length - VISIBLES} más`}
          </button>
        </li>
      )}
    </ol>
  );
}
