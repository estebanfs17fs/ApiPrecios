import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/instrument-sans";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import Admin, { leerRutaAdmin, type RutaAdmin } from "./admin/Admin";
import { api, guardarSesion, haySesion, SIN_SESION, type Cuenta } from "./api";
import Editor from "./paginas/Editor";
import Ingresar from "./paginas/Ingresar";
import MisListas from "./paginas/MisListas";
import ResultadoLista from "./paginas/Resultado";
import "./estilos.css";

// Rutas con hash (#/lista/3) para poder servir la app como archivos estáticos.
type Ruta =
  | { pagina: "inicio" }
  | { pagina: "editor"; id: number | null }
  | { pagina: "resultado"; id: number; ejecucion: number }
  | { pagina: "admin"; admin: RutaAdmin };

function leerRuta(): Ruta {
  const partes = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (partes[0] === "admin") return { pagina: "admin", admin: leerRutaAdmin(partes.slice(1)) };
  if (partes[0] === "nueva") return { pagina: "editor", id: null };
  if (partes[0] === "lista" && partes[1]) {
    const id = Number(partes[1]);
    if (partes[2] === "resultado" && partes[3]) {
      return { pagina: "resultado", id, ejecucion: Number(partes[3]) };
    }
    return { pagina: "editor", id };
  }
  return { pagina: "inicio" };
}

function App() {
  const [ruta, setRuta] = useState(leerRuta);
  useEffect(() => {
    const cambio = () => {
      setRuta(leerRuta());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", cambio);
    return () => window.removeEventListener("hashchange", cambio);
  }, []);

  // undefined: todavía no se sabe; null: sin sesión
  const [cuenta, setCuenta] = useState<Cuenta | null | undefined>(() =>
    haySesion() ? undefined : null,
  );
  useEffect(() => {
    if (cuenta === undefined) api.cuenta().then(setCuenta, () => setCuenta(null));
    const sinSesion = () => setCuenta(null);
    window.addEventListener(SIN_SESION, sinSesion);
    return () => window.removeEventListener(SIN_SESION, sinSesion);
  }, [cuenta]);

  async function salir() {
    try {
      await api.salir();
    } catch {
      /* igual se cierra en este navegador */
    }
    guardarSesion(null);
    setCuenta(null);
    location.hash = "/";
  }

  if (ruta.pagina === "admin") {
    return (
      <>
        <header className="cabecera cabecera-admin">
          <a href="#/admin" className="marca">
            <span className="logo" aria-hidden="true" />
            Listita
          </a>
          <span className="lema">Administración</span>
          <a href="#/" className="ir-app">
            Ver la app
          </a>
        </header>
        <main className="contenido ancho">
          <Admin ruta={ruta.admin} />
        </main>
      </>
    );
  }

  return (
    <>
      <header className="cabecera">
        <a href="#/" className="marca">
          <span className="logo" aria-hidden="true" />
          Listita
        </a>
        <span className="lema">Tu lista, al mejor precio</span>
        {cuenta && (
          <span className="usuario">
            <span className="usuario-nombre">{cuenta.nombre}</span>
            <button type="button" className="enlace" onClick={salir}>
              Salir
            </button>
          </span>
        )}
      </header>
      <main className="contenido">
        {cuenta === undefined && <p className="sutil">Cargando…</p>}
        {cuenta === null && <Ingresar onCuenta={setCuenta} />}
        {cuenta && <Paginas ruta={ruta} />}
      </main>
    </>
  );
}

function Paginas({ ruta }: { ruta: Exclude<Ruta, { pagina: "admin" }> }) {
  return (
    <>
      {ruta.pagina === "inicio" && <MisListas />}
      {ruta.pagina === "editor" && <Editor key={ruta.id ?? "nueva"} id={ruta.id} />}
      {ruta.pagina === "resultado" && (
        <ResultadoLista key={ruta.ejecucion} id={ruta.id} ejecucionId={ruta.ejecucion} />
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
