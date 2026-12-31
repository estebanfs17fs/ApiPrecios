import { useState, type FormEvent } from "react";
import { Aviso } from "../componentes/Aviso";
import { admin, guardarToken, leerToken } from "./api";
import Corridas from "./Corridas";
import Evolucion from "./Evolucion";
import Resumen from "./Resumen";
import Variaciones from "./Variaciones";

export type RutaAdmin =
  | { vista: "resumen" }
  | { vista: "corridas"; id: number | null }
  | { vista: "variaciones" }
  | { vista: "producto"; id: number | null };

export function leerRutaAdmin(partes: string[]): RutaAdmin {
  // partes viene sin "admin": ["corridas", "12"]
  const id = partes[1] ? Number(partes[1]) : null;
  if (partes[0] === "corridas") return { vista: "corridas", id };
  if (partes[0] === "variaciones") return { vista: "variaciones" };
  if (partes[0] === "producto") return { vista: "producto", id };
  return { vista: "resumen" };
}

const SECCIONES: { vista: RutaAdmin["vista"]; ruta: string; nombre: string }[] = [
  { vista: "resumen", ruta: "#/admin", nombre: "Estado" },
  { vista: "corridas", ruta: "#/admin/corridas", nombre: "Búsquedas de precios" },
  { vista: "variaciones", ruta: "#/admin/variaciones", nombre: "Aumentos por período" },
  { vista: "producto", ruta: "#/admin/producto", nombre: "Historial de un producto" },
];

export default function Admin({ ruta }: { ruta: RutaAdmin }) {
  const [token, setToken] = useState(leerToken);

  if (!token) return <Ingreso onIngreso={setToken} />;

  function salir() {
    guardarToken(null);
    setToken(null);
  }

  return (
    <div className="admin">
      <nav className="admin-nav" aria-label="Administración">
        <ul>
          {SECCIONES.map((s) => (
            <li key={s.vista}>
              <a href={s.ruta} aria-current={ruta.vista === s.vista ? "page" : undefined}>
                {s.nombre}
              </a>
            </li>
          ))}
        </ul>
        <button type="button" className="boton fantasma chico" onClick={salir}>
          Salir
        </button>
      </nav>
      <div className="admin-contenido">
        {ruta.vista === "resumen" && <Resumen onSinPermiso={salir} />}
        {ruta.vista === "corridas" && <Corridas id={ruta.id} />}
        {ruta.vista === "variaciones" && <Variaciones />}
        {ruta.vista === "producto" && <Evolucion key={ruta.id ?? 0} id={ruta.id} />}
      </div>
    </div>
  );
}

function Ingreso({ onIngreso }: { onIngreso: (t: string) => void }) {
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [probando, setProbando] = useState(false);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setProbando(true);
    setError(null);
    try {
      await admin.probar(clave.trim());
      guardarToken(clave.trim());
      onIngreso(clave.trim());
    } catch (err) {
      setError((err as Error).message);
      setProbando(false);
    }
  }

  return (
    <form className="ingreso tarjeta" onSubmit={entrar}>
      <h1>Administración</h1>
      <p className="sutil">
        Ingresá la clave de administrador (ADMIN_TOKEN en el archivo del ambiente). Queda guardada en
        este navegador.
      </p>
      <label className="campo">
        <span>Clave</span>
        <input
          type="password"
          value={clave}
          onChange={(e) => setClave(e.target.value)}
          autoComplete="current-password"
          required
        />
      </label>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <button type="submit" className="boton primario" disabled={probando || !clave.trim()}>
        {probando ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}
