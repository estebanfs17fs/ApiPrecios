import type { Corrida, ResultadoSuper } from "./api";

const ESTADOS: Record<string, { texto: string; tono: string }> = {
  ok: { texto: "Bien", tono: "bien" },
  advertencias: { texto: "Con avisos", tono: "alerta" },
  sin_productos: { texto: "Sin productos", tono: "alerta" },
  error: { texto: "Falló", tono: "mal" },
  con_errores: { texto: "Con fallas", tono: "mal" },
  en_curso: { texto: "En curso", tono: "curso" },
  interrumpida: { texto: "Interrumpida", tono: "mal" },
};

export function Estado({ estado }: { estado: ResultadoSuper["estado"] | Corrida["estado"] }) {
  const e = ESTADOS[estado] ?? { texto: estado, tono: "" };
  return <span className={`estado ${e.tono}`}>{e.texto}</span>;
}

export const miles = (n: number) => n.toLocaleString("es-UY");
