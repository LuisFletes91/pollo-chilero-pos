import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useState } from "react";
import {
  clearFailures,
  lockedUntil,
  PIN_LOCKOUT_DEFECTO,
  type PinLockout,
  registerFailure,
  verifyPin,
} from "@/lib/pin";
import { buttonVariants, cn } from "@/lib/utils";
import { db, type StaffRow } from "@/pos/db";
import { enqueueEvent } from "@/pos/outbox";

const TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "←"] as const;

export function CashierLogin({ onLogin }: { onLogin: (staff: StaffRow) => void }) {
  const personal = useLiveQuery(
    async () =>
      (await db.staff.toArray())
        .filter((s) => (s.role === "cajero" || s.role === "supervisor") && s.pinHash)
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [],
  );
  const politica = useLiveQuery(async () => {
    const s = await db.settings.get("pin_lockout");
    return (s?.value as PinLockout | undefined) ?? PIN_LOCKOUT_DEFECTO;
  }, []);
  const [elegido, setElegido] = useState<StaffRow | null>(null);
  const [pin, setPin] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);

  const verificar = useCallback(
    async (staff: StaffRow, valor: string) => {
      setVerificando(true);
      try {
        const politicaActual = politica ?? PIN_LOCKOUT_DEFECTO;
        if (await lockedUntil(db.pinAttempts, staff.id)) {
          setMensaje(`Bloqueado ${politicaActual.segundos} s`);
          return;
        }
        if (await verifyPin(valor, staff)) {
          await clearFailures(db.pinAttempts, staff.id);
          onLogin(staff);
          return;
        }
        if (await registerFailure(db.pinAttempts, staff.id, politicaActual)) {
          setMensaje(`Bloqueado ${politicaActual.segundos} s`);
          await enqueueEvent("pin_bloqueado", staff.id, { blocked_staff_id: staff.id });
        } else {
          setMensaje("PIN incorrecto");
        }
      } finally {
        setPin("");
        setVerificando(false);
      }
    },
    [onLogin, politica],
  );

  const pulsar = useCallback(
    (tecla: string) => {
      if (!elegido || verificando) return;
      if (tecla === "←") {
        setPin((p) => p.slice(0, -1));
        return;
      }
      if (!/^[0-9]$/.test(tecla)) return;
      setMensaje(null);
      setPin((p) => {
        const nuevo = (p + tecla).slice(0, 4);
        if (nuevo.length === 4) {
          void verificar(elegido, nuevo);
        }
        return nuevo;
      });
    },
    [elegido, verificando, verificar],
  );

  useEffect(() => {
    if (!elegido) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Backspace") pulsar("←");
      else pulsar(e.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [elegido, pulsar]);

  return (
    <main className="bg-background text-foreground min-h-screen space-y-6 p-6">
      <h1 className="text-primary text-3xl font-bold">Caja — ¿Quién atiende?</h1>
      <div className="flex flex-wrap gap-4">
        {(personal ?? []).map((s) => (
          <button
            key={s.id}
            type="button"
            className={cn(
              buttonVariants({
                size: "pos",
                variant: elegido?.id === s.id ? "secondary" : "primary",
              }),
              "px-6",
            )}
            onClick={() => {
              setElegido(s);
              setPin("");
              setMensaje(null);
            }}
          >
            {s.displayName}
          </button>
        ))}
      </div>
      {elegido && (
        <section aria-label="Teclado de PIN" className="max-w-xs space-y-3">
          <p className="font-bold">PIN de {elegido.displayName}</p>
          <p aria-label="PIN ingresado" className="text-3xl tracking-[0.5em]">
            {"•".repeat(pin.length).padEnd(4, "○")}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {TECLAS.map((t, i) =>
              t === "" ? (
                <span key={i} />
              ) : (
                <button
                  key={t}
                  type="button"
                  aria-label={t === "←" ? "Borrar" : t}
                  className={buttonVariants({ size: "pos", variant: "ghost" })}
                  onClick={() => pulsar(t)}
                >
                  {t}
                </button>
              ),
            )}
          </div>
        </section>
      )}
      {mensaje && (
        <p role="alert" className="text-destructive text-xl font-bold">
          {mensaje}
        </p>
      )}
    </main>
  );
}
