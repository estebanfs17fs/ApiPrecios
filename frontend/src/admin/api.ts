// Cliente de las rutas /api/admin. La clave se guarda en este navegador.
import { ErrorApi, type Producto } from "../api";

export interface ResultadoSuper {
  supermercado: string;
  inicio: string | null;
  fin: string | null;
  estado: "ok" | "advertencias" | "error" | "sin_productos";
  productos: number;
  nuevos: number;
  cambios_precio: number;
  error: string | null;
  advertencias: number;
  detalle?: { nivel: string; mensaje: string; hora: string }[];
}

export interface Corrida {
  id: number;
  inicio: string;
  fin: string | null;
  segundos: number | null;
  origen: "programada" | "manual";
  estado: "en_curso" | "ok" | "con_errores" | "interrumpida";
  productos: number;
  cambios_precio: number;
  errores: number;
  advertencias: number;
  resultados: ResultadoSuper[];
}

export interface Resumen {
  productos: number;
  supermercados: {
    supermercado: string;
    productos: number;
    ultima_actualizacion: string | null;
    cambios_7_dias: number;
    ultimo_scraping: ResultadoSuper | null;
  }[];
  en_curso: Corrida | null;
  ultima_corrida: Corrida | null;
  programacion: { hora: string | null; cada_horas: number | null; proxima: string | null };
}

export interface Estadisticas {
  comparables: number;
  suben: number;
  bajan: number;
  variacion_promedio: number | null;
  variacion_mediana: number | null;
}

export interface FilaVariacion {
  producto: Producto;
  precio_inicio: number;
  precio_fin: number;
  variacion: number;
  diferencia: number;
}

export interface Variaciones {
  desde: string;
  hasta: string;
  total: Estadisticas;
  por_supermercado: ({ supermercado: string } & Estadisticas)[];
  por_categoria: ({ categoria: string } & Estadisticas)[];
  aumentos: FilaVariacion[];
  bajas: FilaVariacion[];
}

export interface Evolucion {
  producto_id: number;
  series: { producto: Producto; historial: { precio: number; fecha: string }[] }[];
}

const CLAVE = "listita_admin_token";
const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export function leerToken(): string | null {
  try {
    return localStorage.getItem(CLAVE);
  } catch {
    return null;
  }
}

export function guardarToken(token: string | null) {
  try {
    if (token) localStorage.setItem(CLAVE, token);
    else localStorage.removeItem(CLAVE);
  } catch {
    /* sin almacenamiento: hay que volver a ingresarla */
  }
}

async function pedir<T>(ruta: string, opciones: RequestInit = {}, token = leerToken()): Promise<T> {
  let r: Response;
  try {
    r = await fetch(BASE + "/api/admin" + ruta, {
      ...opciones,
      headers: { "X-Admin-Token": token ?? "" },
    });
  } catch {
    throw new ErrorApi(0, "No se pudo conectar con la API");
  }
  if (!r.ok) {
    let detalle = `Error ${r.status}`;
    try {
      const cuerpo = await r.json();
      if (typeof cuerpo.detail === "string") detalle = cuerpo.detail;
    } catch {
      /* sin cuerpo */
    }
    throw new ErrorApi(r.status, detalle);
  }
  return r.json();
}

const consulta = (params: Record<string, string | string[] | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else if (v) q.set(k, v);
  }
  const texto = q.toString();
  return texto ? `?${texto}` : "";
};

export const admin = {
  probar: (token: string) => pedir<Resumen>("/resumen", {}, token),
  resumen: () => pedir<Resumen>("/resumen"),
  corridas: (antesDe?: number) =>
    pedir<{ corridas: Corrida[] }>(`/corridas${consulta({ antes_de: antesDe?.toString() })}`).then(
      (r) => r.corridas,
    ),
  corrida: (id: number) => pedir<Corrida>(`/corridas/${id}`),
  disponibles: () =>
    pedir<{ supermercados: { clave: string; nombre: string }[] }>(
      "/supermercados-disponibles",
    ).then((r) => r.supermercados),
  scrapear: (claves: string[]) =>
    pedir<{ mensaje: string }>(`/scrapear${consulta({ supermercado: claves })}`, {
      method: "POST",
    }),
  variaciones: (p: {
    desde: string;
    hasta: string;
    supermercado?: string[];
    categoria?: string;
    q?: string;
  }) => pedir<Variaciones>(`/variaciones${consulta({ ...p, limite: "100" })}`),
  categorias: () => pedir<{ categorias: string[] }>("/categorias").then((r) => r.categorias),
  evolucion: (id: number) => pedir<Evolucion>(`/productos/${id}/evolucion`),
};

export const porcentaje = (n: number | null) =>
  n === null ? "Sin datos" : `${n > 0 ? "+" : ""}${n.toLocaleString("es-UY", { maximumFractionDigits: 1 })} %`;

export const fechaHoraLarga = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("es-UY", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Nunca";

export function duracion(segundos: number | null) {
  if (segundos === null) return "En curso";
  const h = Math.floor(segundos / 3600);
  const m = Math.round((segundos % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
