import { useState } from "react";
import { fecha, pesos } from "../api";

export interface Serie {
  nombre: string;
  puntos: { fecha: string; precio: number }[];
}

// Colores fijos por supermercado, para que cada uno se reconozca en todos los gráficos.
const COLORES = ["#2340a0", "#d4560f", "#16794a", "#8a3fb0", "#b8860b", "#0e7c86", "#c2362b"];

/**
 * Historial de precios como escalones: un precio vale hasta el siguiente cambio.
 * Cada serie se extiende hasta hoy con su último precio.
 */
export function GraficoPrecios({ series }: { series: Serie[] }) {
  const [activa, setActiva] = useState<string | null>(null);
  const conDatos = series.filter((s) => s.puntos.length);
  if (!conDatos.length) return <p className="sutil">Todavía no hay historial de precios.</p>;

  const hoy = Date.now();
  const tiempos = conDatos.flatMap((s) => s.puntos.map((p) => new Date(p.fecha).getTime()));
  const precios = conDatos.flatMap((s) => s.puntos.map((p) => p.precio));
  const t0 = Math.min(...tiempos);
  const t1 = Math.max(hoy, ...tiempos);
  const pMin = Math.min(...precios);
  const pMax = Math.max(...precios);
  const margenP = (pMax - pMin) * 0.12 || pMax * 0.05 || 1;
  const lo = pMin - margenP;
  const hi = pMax + margenP;

  const ancho = 720;
  const alto = 260;
  const izq = 64;
  const der = 16;
  const arriba = 12;
  const abajo = 28;
  const x = (t: number) => izq + ((t - t0) / (t1 - t0 || 1)) * (ancho - izq - der);
  const y = (p: number) => arriba + (1 - (p - lo) / (hi - lo)) * (alto - arriba - abajo);

  const marcasP = [lo + (hi - lo) * 0.15, (lo + hi) / 2, hi - (hi - lo) * 0.15];
  const marcasT = [t0, (t0 + t1) / 2, t1];

  return (
    <figure className="grafico-precios">
      <svg viewBox={`0 0 ${ancho} ${alto}`} role="img" aria-label="Evolución del precio en cada supermercado">
        {marcasP.map((p) => (
          <g key={p}>
            <line x1={izq} x2={ancho - der} y1={y(p)} y2={y(p)} className="guia" />
            <text x={izq - 8} y={y(p) + 4} textAnchor="end" className="eje">
              $ {Math.round(p).toLocaleString("es-UY")}
            </text>
          </g>
        ))}
        {marcasT.map((t, i) => (
          <text
            key={t}
            x={x(t)}
            y={alto - 8}
            textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}
            className="eje"
          >
            {fecha(new Date(t).toISOString())}
          </text>
        ))}
        {conDatos.map((s, i) => {
          const pts = [...s.puntos].sort((a, b) => a.fecha.localeCompare(b.fecha));
          let d = "";
          pts.forEach((p, j) => {
            const px = x(new Date(p.fecha).getTime());
            d += j === 0 ? `M${px},${y(p.precio)}` : `H${px}V${y(p.precio)}`;
          });
          d += `H${x(t1)}`;
          const atenuada = activa !== null && activa !== s.nombre;
          return (
            <g key={s.nombre} opacity={atenuada ? 0.18 : 1}>
              <path d={d} fill="none" stroke={COLORES[i % COLORES.length]} strokeWidth={2.5} />
              {pts.map((p) => (
                <circle
                  key={p.fecha}
                  cx={x(new Date(p.fecha).getTime())}
                  cy={y(p.precio)}
                  r={3.5}
                  fill={COLORES[i % COLORES.length]}
                >
                  <title>
                    {s.nombre}: {pesos(p.precio)} desde el {fecha(p.fecha)}
                  </title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption className="leyenda">
        {conDatos.map((s, i) => (
          <button
            type="button"
            key={s.nombre}
            className={activa === s.nombre ? "activa" : ""}
            aria-pressed={activa === s.nombre}
            onClick={() => setActiva(activa === s.nombre ? null : s.nombre)}
          >
            <span className="muestra" style={{ background: COLORES[i % COLORES.length] }} />
            {s.nombre}
            <span className="sutil">{pesos(s.puntos[s.puntos.length - 1].precio)}</span>
          </button>
        ))}
      </figcaption>
    </figure>
  );
}
