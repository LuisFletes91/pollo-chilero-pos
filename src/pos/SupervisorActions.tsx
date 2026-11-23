import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { verifyPin } from "@/lib/pin";
import { buttonVariants, formatLempiras } from "@/lib/utils";
import { db, type SaleRow, type ShiftRow, type StaffRow } from "@/pos/db";
import { internalConsumption, openDrawer, requestVoid } from "@/pos/shift";

const PIEZAS = ["ALA", "PIERNA", "MUSLO", "PECHUGA", "PAPA-PERS"];

// Busca un supervisor distinto del actor cuyo PIN coincide (null si el PIN está vacío o no coincide).
async function supervisorPorPin(actor: StaffRow, pin: string): Promise<StaffRow | null> {
  if (pin.length !== 4) return null;
  const sups = await db.staff.where("role").equals("supervisor").toArray();
  for (const s of sups) {
    if (s.id !== actor.id && (await verifyPin(pin, s))) return s;
  }
  return null;
}

function PinSupervisor({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      {label}
      <input
        type="password"
        inputMode="numeric"
        maxLength={4}
        className="border-border rounded border p-2"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
      />
    </label>
  );
}

export function SupervisorActions({ actor, shift }: { actor: StaffRow; shift: ShiftRow }) {
  const ventas = useLiveQuery(
    () => db.sales.orderBy("createdAt").reverse().limit(20).toArray(),
    [],
  );
  const bebidas = useLiveQuery(() => db.products.where("categoryCode").equals("BE").toArray(), []);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [anular, setAnular] = useState<SaleRow | null>(null);
  const [motivo, setMotivo] = useState("");
  const [pin, setPin] = useState("");
  const [motivoGaveta, setMotivoGaveta] = useState("");
  const [item, setItem] = useState("ALA");
  const [cantidad, setCantidad] = useState(1);
  const [motivoConsumo, setMotivoConsumo] = useState("");
  const [pinConsumo, setPinConsumo] = useState("");

  async function ejecutar(fn: () => Promise<string>) {
    setError(null);
    setMensaje(null);
    try {
      setMensaje(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <main className="bg-background text-foreground min-h-screen space-y-6 p-6">
      <h1 className="text-primary text-3xl font-bold">Caja — Acciones de supervisor</h1>

      <section className="space-y-2">
        <h2 className="text-xl font-bold">Últimas ventas</h2>
        <ul className="space-y-1">
          {(ventas ?? []).map((v) => (
            <li key={v.id} className="flex items-center gap-3">
              <span>
                {v.receiptCode} · {formatLempiras(v.total)} · {v.status}
              </span>
              {v.status === "registrada" && (
                <button
                  type="button"
                  className={buttonVariants({ variant: "ghost" })}
                  onClick={() => setAnular(v)}
                >
                  Solicitar anulación
                </button>
              )}
            </li>
          ))}
        </ul>
        {anular && (
          <div className="bg-surface max-w-md space-y-2 rounded p-4">
            <p className="font-bold">Anular {anular.receiptCode}</p>
            <label className="flex flex-col gap-1">
              Motivo de la anulación
              <input
                className="border-border rounded border p-2"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
              />
            </label>
            <PinSupervisor label="PIN de supervisor (opcional)" value={pin} onChange={setPin} />
            <button
              type="button"
              className={buttonVariants({ variant: "danger" })}
              onClick={() =>
                void ejecutar(async () => {
                  const sup = pin ? await supervisorPorPin(actor, pin) : null;
                  if (pin && !sup)
                    throw new Error("PIN de supervisor incorrecto o es el mismo usuario");
                  const r = await requestVoid(actor, anular, motivo, sup ?? undefined);
                  setAnular(null);
                  setMotivo("");
                  setPin("");
                  return r === "anulada" ? "Venta anulada" : "Anulación pendiente de aprobación";
                })
              }
            >
              Confirmar anulación
            </button>
          </div>
        )}
      </section>

      <section className="max-w-md space-y-2">
        <h2 className="text-xl font-bold">Apertura de gaveta sin venta</h2>
        <p className="text-muted-foreground">
          La gaveta se abre a mano; aquí queda constancia de quién y por qué.
        </p>
        <label className="flex flex-col gap-1">
          Motivo de la apertura
          <input
            className="border-border rounded border p-2"
            value={motivoGaveta}
            onChange={(e) => setMotivoGaveta(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={buttonVariants({ variant: "secondary" })}
          onClick={() =>
            void ejecutar(async () => {
              await openDrawer(actor, shift.id, motivoGaveta);
              setMotivoGaveta("");
              return "Apertura de gaveta registrada";
            })
          }
        >
          Registrar apertura de gaveta sin venta
        </button>
      </section>

      <section className="max-w-md space-y-2">
        <h2 className="text-xl font-bold">Consumo interno</h2>
        <label className="flex flex-col gap-1">
          Ítem
          <select
            className="border-border rounded border p-2"
            value={item}
            onChange={(e) => setItem(e.target.value)}
          >
            {PIEZAS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
            {(bebidas ?? []).map((b) => (
              <option key={b.code} value={b.code}>
                {b.code} · {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Cantidad
          <input
            type="number"
            min={1}
            className="border-border rounded border p-2"
            value={cantidad}
            onChange={(e) => setCantidad(Number(e.target.value))}
          />
        </label>
        <label className="flex flex-col gap-1">
          Motivo del consumo
          <input
            className="border-border rounded border p-2"
            value={motivoConsumo}
            onChange={(e) => setMotivoConsumo(e.target.value)}
          />
        </label>
        <PinSupervisor label="PIN de supervisor" value={pinConsumo} onChange={setPinConsumo} />
        <button
          type="button"
          className={buttonVariants({ variant: "secondary" })}
          onClick={() =>
            void ejecutar(async () => {
              const sup = await supervisorPorPin(actor, pinConsumo);
              if (!sup) throw new Error("Se requiere otro supervisor");
              await internalConsumption(actor, item, cantidad, motivoConsumo, sup);
              setMotivoConsumo("");
              setPinConsumo("");
              return "Consumo interno registrado";
            })
          }
        >
          Registrar consumo interno
        </button>
      </section>

      {mensaje && <p role="status">{mensaje}</p>}
      {error && (
        <p role="alert" className="text-destructive font-bold">
          {error}
        </p>
      )}
    </main>
  );
}
