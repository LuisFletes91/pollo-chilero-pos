import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useBackend } from "@/lib/backend";
import { hashPin } from "@/lib/pin";
import { buttonVariants, cn, formatLempiras, toBackendError, toLocalHN } from "@/lib/utils";
import { type ZReport, ZReportView } from "@/panel/ZReportView";

// Cierre del día del socio supervisor, en orden y a ciegas: no muestra el efectivo esperado ni las ventas
// hasta firmar. La BD vuelve a imponer el orden (ORDEN_CIERRE) y la segregación.
const DENOMINACIONES = [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];
const PASOS = ["Efectivo", "Inventario", "Transferencias", "Ingreso", "Firma"] as const;

type EstadoCierre = {
  status: "en_progreso" | "cerrado";
  efectivo: boolean;
  inventario: boolean;
  ingreso: boolean;
  z_report: ZReport | null;
} | null;
type Stock = { code: string; name: string; kind: string };
type Transferencia = {
  payment_id: string;
  receipt_code: string;
  amount: number;
  reference: string;
  business_date: string;
};

export function DayCloseWizard() {
  const backend = useBackend("panel");
  const qc = useQueryClient();
  const [fecha, setFecha] = useState(toLocalHN(new Date().toISOString()).fecha);
  const [iniciado, setIniciado] = useState(false);
  const [paso, setPaso] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const estado = useQuery({
    queryKey: ["cierre", fecha],
    queryFn: () =>
      backend.rpc<EstadoCierre>("panel_list", { p_kind: "cierre", p_from: fecha, p_to: fecha }),
    enabled: iniciado,
  });
  const stock = useQuery({
    queryKey: ["lista", "stock"],
    queryFn: () => backend.rpc<Stock[]>("panel_list", { p_kind: "stock" }),
    enabled: iniciado,
  });
  const transferencias = useQuery({
    queryKey: ["lista", "transferencias_pendientes"],
    queryFn: () =>
      backend.rpc<Transferencia[]>("panel_list", { p_kind: "transferencias_pendientes" }),
    enabled: iniciado,
  });
  const rpc = useMutation({
    mutationFn: ({ fn, args }: { fn: string; args?: Record<string, unknown> }) =>
      backend.rpc<unknown>(fn, args),
    onSettled: () => void qc.invalidateQueries(),
  });

  async function llamar(fn: string, args?: Record<string, unknown>): Promise<unknown> {
    setError(null);
    try {
      return await rpc.mutateAsync({ fn, args });
    } catch (e) {
      setError(toBackendError(e).message);
      throw e;
    }
  }

  // Paso 1
  const [conteo, setConteo] = useState<Record<string, number>>({});
  const totalContado = Object.entries(conteo).reduce((t, [d, n]) => t + Number(d) * n, 0);
  // Paso 2
  const [fisico, setFisico] = useState<Record<string, string>>({});
  // Paso 4
  const [ingreso, setIngreso] = useState({ tipo: "entrega_socio", monto: "", recibe: "" });
  const [foto, setFoto] = useState<File | null>(null);
  // Paso 5
  const [pin, setPin] = useState("");
  const [pideJustificacion, setPideJustificacion] = useState(false);
  const [justificacion, setJustificacion] = useState("");
  const [z, setZ] = useState<ZReport | null>(null);

  const pendientesDelDia = (transferencias.data ?? []).filter((t) => t.business_date === fecha);
  const e = estado.data;
  const completo = [
    Boolean(e?.efectivo),
    Boolean(e?.inventario),
    Boolean(e?.inventario) && pendientesDelDia.length === 0,
    Boolean(e?.ingreso),
    e?.status === "cerrado" || z !== null,
  ];

  async function firmar() {
    const params = (await llamar("my_pin_params")) as { pin_salt: string; pin_iterations: number };
    const hash = await hashPin(pin, params.pin_salt, params.pin_iterations);
    try {
      const r = (await rpc.mutateAsync({
        fn: "day_close_finalize",
        args: {
          p_date: fecha,
          p_pin_hash: hash,
          p_justification: pideJustificacion ? justificacion.trim() : null,
        },
      })) as ZReport;
      setZ(r);
    } catch (err) {
      const be = toBackendError(err);
      if (be.code === "JUSTIFICACION_REQUERIDA") {
        setPideJustificacion(true);
        setError(
          "La diferencia de caja supera el umbral: escriba la justificación (10 o más caracteres).",
        );
      } else {
        setError(be.message);
      }
    }
  }

  if (z || e?.status === "cerrado") {
    return (
      <main className="space-y-4 p-4">
        <h1 className="text-primary text-2xl font-bold">Cierre del día</h1>
        <ZReportView z={(z ?? e?.z_report ?? {}) as ZReport} />
      </main>
    );
  }

  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-4">
      <h1 className="text-primary text-2xl font-bold">Cierre del día</h1>
      {!iniciado ? (
        <div className="flex items-end gap-2">
          <label className="flex flex-col">
            Fecha del cierre
            <input
              type="date"
              className="border-border rounded border p-2"
              value={fecha}
              onChange={(ev) => setFecha(ev.target.value)}
            />
          </label>
          <button
            type="button"
            className={buttonVariants()}
            onClick={() =>
              void llamar("day_close_start", { p_date: fecha }).then(
                () => setIniciado(true),
                () => undefined,
              )
            }
          >
            Iniciar cierre
          </button>
        </div>
      ) : (
        <>
          <ol aria-label="Pasos del cierre" className="flex flex-wrap gap-2">
            {PASOS.map((p, i) => (
              <li
                key={p}
                aria-current={i === paso ? "step" : undefined}
                className={cn(
                  "rounded px-3 py-1",
                  i === paso ? "bg-accent font-bold" : "bg-surface",
                )}
              >
                {i + 1}. {p} {completo[i] ? "✓" : ""}
              </li>
            ))}
          </ol>

          {paso === 0 && (
            <section aria-label="Efectivo" className="max-w-md space-y-2">
              <p>Cuente el efectivo por denominación.</p>
              {DENOMINACIONES.map((d) => (
                <label key={d} className="flex items-center gap-2">
                  <span className="w-24">{formatLempiras(d)}</span>
                  <input
                    aria-label={`Cantidad de ${formatLempiras(d)}`}
                    inputMode="numeric"
                    className="border-border w-20 rounded border p-1"
                    value={conteo[String(d)] ?? ""}
                    onChange={(ev) =>
                      setConteo({
                        ...conteo,
                        [String(d)]: Number(ev.target.value.replace(/\D/g, "")) || 0,
                      })
                    }
                  />
                </label>
              ))}
              <p className="font-bold">Total contado: {formatLempiras(totalContado)}</p>
              <button
                type="button"
                className={buttonVariants()}
                onClick={() =>
                  void llamar("day_close_cash_count", {
                    p_date: fecha,
                    p_counts: Object.fromEntries(Object.entries(conteo).filter(([, n]) => n > 0)),
                  }).catch(() => undefined)
                }
              >
                Guardar conteo de efectivo
              </button>
            </section>
          )}

          {paso === 1 && (
            <section aria-label="Inventario" className="max-w-md space-y-2">
              <p>Cuente lo que hay físicamente (sin ver lo teórico).</p>
              {(stock.data ?? [])
                .filter((s) => s.kind !== "insumo")
                .map((s) => (
                  <label key={s.code} className="flex items-center gap-2">
                    <span className="w-40">{s.code}</span>
                    <input
                      aria-label={`Conteo de ${s.code}`}
                      inputMode="numeric"
                      className="border-border w-20 rounded border p-1"
                      value={fisico[s.code] ?? ""}
                      onChange={(ev) =>
                        setFisico({ ...fisico, [s.code]: ev.target.value.replace(/[^\d.]/g, "") })
                      }
                    />
                  </label>
                ))}
              <button
                type="button"
                className={buttonVariants()}
                onClick={() =>
                  void llamar("day_close_inventory_count", {
                    p_date: fecha,
                    p_lines: Object.entries(fisico)
                      .filter(([, v]) => v !== "")
                      .map(([item_code, v]) => ({ item_code, counted: Number(v) })),
                  }).catch(() => undefined)
                }
              >
                Guardar conteo de inventario
              </button>
            </section>
          )}

          {paso === 2 && (
            <section aria-label="Transferencias" className="max-w-md space-y-2">
              {pendientesDelDia.length === 0 && <p>Sin transferencias pendientes del día.</p>}
              {pendientesDelDia.map((t) => (
                <p key={t.payment_id} className="flex flex-wrap items-center gap-2">
                  {t.receipt_code} · {formatLempiras(Number(t.amount))} · Ref. {t.reference}
                  <button
                    type="button"
                    className={buttonVariants()}
                    onClick={() =>
                      void llamar("confirm_transfer", { p_payment_id: t.payment_id }).catch(
                        () => undefined,
                      )
                    }
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    className={buttonVariants({ variant: "danger" })}
                    onClick={() => {
                      const motivo = window.prompt("Motivo del rechazo");
                      if (motivo?.trim())
                        void llamar("reject_transfer", {
                          p_payment_id: t.payment_id,
                          p_reason: motivo.trim(),
                        }).catch(() => undefined);
                    }}
                  >
                    Rechazar
                  </button>
                </p>
              ))}
            </section>
          )}

          {paso === 3 && (
            <section aria-label="Ingreso" className="max-w-md space-y-2">
              <label className="flex flex-col">
                Tipo de ingreso
                <select
                  className="border-border rounded border p-2"
                  value={ingreso.tipo}
                  onChange={(ev) => setIngreso({ ...ingreso, tipo: ev.target.value })}
                >
                  <option value="entrega_socio">Entrega a socio</option>
                  <option value="deposito_banco">Depósito en banco</option>
                </select>
              </label>
              <label className="flex flex-col">
                Monto entregado (L)
                <input
                  inputMode="decimal"
                  className="border-border rounded border p-2"
                  value={ingreso.monto}
                  onChange={(ev) => setIngreso({ ...ingreso, monto: ev.target.value })}
                />
              </label>
              <label className="flex flex-col">
                Quién recibe
                <input
                  className="border-border rounded border p-2"
                  value={ingreso.recibe}
                  onChange={(ev) => setIngreso({ ...ingreso, recibe: ev.target.value })}
                />
              </label>
              <label className="flex flex-col">
                Foto del comprobante (opcional)
                <input
                  type="file"
                  accept="image/*"
                  onChange={(ev) => setFoto(ev.target.files?.[0] ?? null)}
                />
              </label>
              <button
                type="button"
                className={buttonVariants()}
                onClick={() =>
                  void (async () => {
                    const ruta = foto
                      ? await backend.uploadReceiptPhoto(`cierres/${fecha}.jpg`, foto)
                      : null;
                    await llamar("day_close_deposit", {
                      p_date: fecha,
                      p_kind: ingreso.tipo,
                      p_amount: Number(ingreso.monto),
                      p_receiver: ingreso.recibe.trim(),
                      p_photo_path: ruta,
                    });
                  })().catch(() => undefined)
                }
              >
                Guardar ingreso
              </button>
            </section>
          )}

          {paso === 4 && (
            <section aria-label="Firma" className="max-w-md space-y-2">
              <label className="flex flex-col">
                PIN del supervisor
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  className="border-border rounded border p-2"
                  value={pin}
                  onChange={(ev) => setPin(ev.target.value.replace(/\D/g, "").slice(0, 4))}
                />
              </label>
              {pideJustificacion && (
                <label className="flex flex-col">
                  Justificación de la diferencia
                  <textarea
                    required
                    minLength={10}
                    className="border-border rounded border p-2"
                    value={justificacion}
                    onChange={(ev) => setJustificacion(ev.target.value)}
                  />
                </label>
              )}
              <button
                type="button"
                className={buttonVariants({ size: "lg" })}
                disabled={
                  pin.length !== 4 || (pideJustificacion && justificacion.trim().length < 10)
                }
                onClick={() => void firmar().catch(() => undefined)}
              >
                Firmar y cerrar el día
              </button>
            </section>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              className={buttonVariants({ variant: "ghost" })}
              disabled={paso === 0}
              onClick={() => setPaso(paso - 1)}
            >
              Anterior
            </button>
            <button
              type="button"
              className={buttonVariants({ variant: "secondary" })}
              disabled={paso >= PASOS.length - 1 || !completo[paso]}
              onClick={() => setPaso(paso + 1)}
            >
              Siguiente
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive font-bold">
          {error}
        </p>
      )}
    </main>
  );
}
