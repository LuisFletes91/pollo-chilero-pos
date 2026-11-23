import { useLiveQuery } from "dexie-react-hooks";
import { type FormEvent, useState } from "react";
import { verifyPin } from "@/lib/pin";
import { buttonVariants, formatLempiras } from "@/lib/utils";
import { db, type StaffRow } from "@/pos/db";
import {
  closeShift,
  type Conteo,
  countTotal,
  DENOMINACIONES_DEFECTO,
  openShift,
} from "@/pos/shift";

function useDenominaciones(): number[] {
  return (
    useLiveQuery(async () => {
      const s = await db.settings.get("denominations");
      return Array.isArray(s?.value) ? (s.value as number[]) : DENOMINACIONES_DEFECTO;
    }, []) ?? DENOMINACIONES_DEFECTO
  );
}

function ConteoDenominaciones({
  conteo,
  onChange,
}: {
  conteo: Conteo;
  onChange: (c: Conteo) => void;
}) {
  const dens = useDenominaciones();
  return (
    <div className="grid max-w-md gap-2">
      {dens.map((d) => {
        const clave = String(d);
        const n = conteo[clave] ?? 0;
        return (
          <div key={clave} className="flex items-center gap-3">
            <span className="w-24 font-bold">{formatLempiras(d)}</span>
            <button
              type="button"
              aria-label={`Menos ${formatLempiras(d)}`}
              className={buttonVariants({ variant: "ghost" })}
              onClick={() => onChange({ ...conteo, [clave]: Math.max(0, n - 1) })}
            >
              −
            </button>
            <span aria-label={`Cantidad ${formatLempiras(d)}`} className="w-10 text-center">
              {n}
            </span>
            <button
              type="button"
              aria-label={`Más ${formatLempiras(d)}`}
              className={buttonVariants({ variant: "ghost" })}
              onClick={() => onChange({ ...conteo, [clave]: n + 1 })}
            >
              +
            </button>
          </div>
        );
      })}
    </div>
  );
}

function soloPositivos(c: Conteo): Conteo {
  return Object.fromEntries(Object.entries(c).filter(([, n]) => n > 0));
}

export function OpenShiftScreen({
  cashier,
  onOpened,
}: {
  cashier: StaffRow;
  onOpened: () => void;
}) {
  const supervisores = useLiveQuery(
    () => db.staff.where("role").equals("supervisor").toArray(),
    [],
  );
  const [conteo, setConteo] = useState<Conteo>({});
  const [supId, setSupId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function abrir(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const sup = supervisores?.find((s) => s.id === supId);
    if (!sup) {
      setError("Elija el supervisor que aprueba");
      return;
    }
    if (sup.id === cashier.id) {
      setError("Se requiere otro supervisor");
      return;
    }
    if (!(await verifyPin(pin, sup))) {
      setError("PIN de supervisor incorrecto");
      setPin("");
      return;
    }
    try {
      await openShift(cashier, sup, soloPositivos(conteo));
      onOpened();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
      <h1 className="text-primary text-3xl font-bold">Caja — Abrir turno</h1>
      <p>Fondo inicial de {cashier.displayName}, por denominación:</p>
      <form className="space-y-4" onSubmit={abrir}>
        <ConteoDenominaciones conteo={conteo} onChange={setConteo} />
        <p className="text-2xl font-bold">Total del fondo: {formatLempiras(countTotal(conteo))}</p>
        <label className="flex max-w-md flex-col gap-1 font-bold">
          Supervisor que aprueba
          <select
            className="border-border rounded border p-2"
            value={supId}
            onChange={(e) => setSupId(e.target.value)}
          >
            <option value="">— Elija —</option>
            {(supervisores ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="flex max-w-md flex-col gap-1 font-bold">
          PIN del supervisor
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            className="border-border rounded border p-2 text-2xl tracking-widest"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </label>
        <button type="submit" className={buttonVariants({ size: "lg" })}>
          Abrir turno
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

export function CloseShiftScreen({
  cashier,
  shiftId,
  onClosed,
}: {
  cashier: StaffRow;
  shiftId: string;
  onClosed: () => void;
}) {
  const [conteo, setConteo] = useState<Conteo>({});
  const [resultado, setResultado] = useState<{
    esperado: number;
    contado: number;
    diferencia: number;
  } | null>(null);

  async function enviar() {
    setResultado(await closeShift(cashier, shiftId, soloPositivos(conteo)));
  }

  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
      <h1 className="text-primary text-3xl font-bold">Caja — Cerrar turno</h1>
      {resultado ? (
        <section aria-label="Resultado del cierre" className="space-y-2 text-xl">
          <p>Esperado: {formatLempiras(resultado.esperado)}</p>
          <p>Contado: {formatLempiras(resultado.contado)}</p>
          <p className="font-bold">Diferencia: {formatLempiras(resultado.diferencia)}</p>
          <button type="button" className={buttonVariants({ size: "lg" })} onClick={onClosed}>
            Terminar
          </button>
        </section>
      ) : (
        <>
          <p>
            Cuente el efectivo de la gaveta por denominación. El sistema no muestra lo esperado
            hasta enviar.
          </p>
          <ConteoDenominaciones conteo={conteo} onChange={setConteo} />
          <button
            type="button"
            className={buttonVariants({ size: "lg" })}
            onClick={() => void enviar()}
          >
            Enviar conteo
          </button>
        </>
      )}
    </main>
  );
}
