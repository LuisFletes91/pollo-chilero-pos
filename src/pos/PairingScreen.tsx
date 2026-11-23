import { type FormEvent, useState } from "react";
import { useBackend } from "@/lib/backend";
import { buttonVariants, toBackendError } from "@/lib/utils";
import { pairDevice } from "@/pos/device";

function mensajeError(e: unknown): string {
  const err = toBackendError(e);
  if (err.code === "CODIGO_INVALIDO") return "Código inválido o vencido";
  if (err.code === "RED") return "Sin conexión: el emparejamiento necesita internet";
  return err.message;
}

export function PairingScreen() {
  const backend = useBackend("pos");
  const [codigo, setCodigo] = useState("");
  const [nombre, setNombre] = useState("Caja 1");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function emparejar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      await pairDevice(backend, codigo, nombre);
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="bg-background text-foreground flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <h1 className="text-primary text-3xl font-bold">Caja — Emparejar esta caja</h1>
      <form
        className="bg-surface flex w-full max-w-md flex-col gap-4 rounded-lg p-6"
        onSubmit={emparejar}
      >
        <label className="flex flex-col gap-1 font-bold">
          Código de emparejamiento
          <input
            className="border-border rounded border p-3 font-mono text-2xl tracking-widest uppercase"
            value={codigo}
            maxLength={8}
            minLength={8}
            required
            autoComplete="off"
            onChange={(e) => setCodigo(e.target.value.toUpperCase())}
          />
        </label>
        <label className="flex flex-col gap-1 font-bold">
          Nombre de la caja
          <input
            className="border-border rounded border p-3"
            value={nombre}
            required
            onChange={(e) => setNombre(e.target.value)}
          />
        </label>
        <button type="submit" className={buttonVariants({ size: "lg" })} disabled={enviando}>
          Emparejar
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
