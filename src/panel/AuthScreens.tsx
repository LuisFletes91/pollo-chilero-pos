import { type FormEvent, useEffect, useState } from "react";
import { type TotpEnrollment, useBackend } from "@/lib/backend";
import { buttonVariants } from "@/lib/utils";

// Inicio de sesión del panel (sin registro público: los socios se invitan desde Supabase Auth)
// y verificación en 2 pasos TOTP obligatoria antes de ver cualquier dato.
export function LoginScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const backend = useBackend("panel");
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      await backend.signInWithPassword(correo.trim(), clave);
      onSignedIn();
    } catch {
      setError("Correo o contraseña incorrectos");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="bg-background text-foreground flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-primary text-3xl font-bold">Panel de socios</h1>
      <h2 className="text-xl font-bold">Iniciar sesión</h2>
      <form
        className="bg-surface flex w-full max-w-sm flex-col gap-3 rounded-lg p-6"
        onSubmit={entrar}
      >
        <label className="flex flex-col gap-1">
          Correo
          <input
            type="email"
            autoComplete="username"
            required
            className="border-border rounded border p-2"
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          Contraseña
          <input
            type="password"
            autoComplete="current-password"
            required
            className="border-border rounded border p-2"
            value={clave}
            onChange={(e) => setClave(e.target.value)}
          />
        </label>
        <button type="submit" className={buttonVariants({ size: "lg" })} disabled={enviando}>
          Entrar
        </button>
        {error && (
          <p role="alert" className="text-destructive font-bold">
            {error}
          </p>
        )}
      </form>
    </main>
  );
}

export function MfaScreen({ onVerified }: { onVerified: () => void }) {
  const backend = useBackend("panel");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [enrolamiento, setEnrolamiento] = useState<TotpEnrollment | null>(null);
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const factores = await backend.listTotpFactors();
        const verificado = factores.find((f) => f.status === "verified");
        if (!vivo) return;
        if (verificado) {
          setFactorId(verificado.id);
        } else {
          const e = await backend.enrollTotp();
          if (!vivo) return;
          setEnrolamiento(e);
          setFactorId(e.factorId);
        }
      } catch (e) {
        if (vivo) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      vivo = false;
    };
  }, [backend]);

  async function verificar(e: FormEvent) {
    e.preventDefault();
    if (!factorId) return;
    setError(null);
    try {
      await backend.verifyTotp(factorId, codigo);
      onVerified();
    } catch {
      setError("Código incorrecto o vencido");
      setCodigo("");
    }
  }

  return (
    <main className="bg-background text-foreground flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-primary text-3xl font-bold">Panel de socios</h1>
      <h2 className="text-xl font-bold">Verificación en 2 pasos</h2>
      {enrolamiento && (
        <section aria-label="Configurar autenticador" className="max-w-sm space-y-2 text-center">
          <p>Escanee este código con Google Authenticator o similar:</p>
          <img
            alt="Código QR para el autenticador"
            className="mx-auto h-48 w-48 bg-white"
            src={`data:image/svg+xml;utf-8,${encodeURIComponent(enrolamiento.qrCodeSvg)}`}
          />
          <p className="text-sm">
            Clave manual: <code className="break-all">{enrolamiento.secret}</code>
          </p>
        </section>
      )}
      <form
        className="bg-surface flex w-full max-w-sm flex-col gap-3 rounded-lg p-6"
        onSubmit={verificar}
      >
        <label className="flex flex-col gap-1">
          Código de 6 dígitos
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            className="border-border rounded border p-2 text-2xl tracking-widest"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))}
          />
        </label>
        <button type="submit" className={buttonVariants({ size: "lg" })} disabled={!factorId}>
          Verificar
        </button>
        {error && (
          <p role="alert" className="text-destructive font-bold">
            {error}
          </p>
        )}
      </form>
    </main>
  );
}
