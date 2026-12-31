import { useState, type FormEvent } from "react";
import { api, guardarSesion, type Cuenta } from "../api";
import { Aviso } from "../componentes/Aviso";

// Entrar o crear la cuenta: con eso las listas quedan guardadas en tu usuario y
// las ves desde cualquier equipo.
export default function Ingresar({ onCuenta }: { onCuenta: (c: Cuenta) => void }) {
  const [modo, setModo] = useState<"ingresar" | "registro">("ingresar");
  const [nombre, setNombre] = useState("");
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      const r =
        modo === "ingresar"
          ? await api.ingresar(nombre, clave)
          : await api.registrarse(nombre, clave);
      guardarSesion(r.token);
      onCuenta(r.cuenta);
    } catch (err) {
      setError((err as Error).message);
      setEnviando(false);
    }
  }

  const registro = modo === "registro";

  return (
    <section className="ingresar">
      <h1>{registro ? "Creá tu cuenta" : "Entrá a tus listas"}</h1>
      <p className="sutil">
        {registro
          ? "Con tu usuario, tus listas quedan guardadas y las ves desde el celular o la compu."
          : "Tus listas quedan guardadas en tu usuario."}
      </p>

      <form onSubmit={enviar} className="form-ingresar">
        <label className="campo">
          <span>Usuario</span>
          <input
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            minLength={3}
            maxLength={60}
          />
          {registro && <small className="sutil">Letras o números, sin espacios.</small>}
        </label>
        <label className="campo">
          <span>Contraseña</span>
          <input
            type="password"
            value={clave}
            onChange={(e) => setClave(e.target.value)}
            autoComplete={registro ? "new-password" : "current-password"}
            required
            minLength={registro ? 8 : 1}
          />
          {registro && <small className="sutil">Al menos 8 caracteres.</small>}
        </label>

        {error && <Aviso tipo="error">{error}</Aviso>}

        <button type="submit" className="boton primario" disabled={enviando}>
          {enviando ? "Un momento…" : registro ? "Crear cuenta" : "Entrar"}
        </button>
      </form>

      <p className="cambiar-modo">
        {registro ? "¿Ya tenés usuario? " : "¿Primera vez? "}
        <button
          type="button"
          className="enlace"
          onClick={() => {
            setModo(registro ? "ingresar" : "registro");
            setError(null);
          }}
        >
          {registro ? "Entrá" : "Creá tu cuenta"}
        </button>
      </p>
    </section>
  );
}
