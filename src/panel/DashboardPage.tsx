import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useBackend } from "@/lib/backend";
import { buttonVariants, cn, formatLempiras, toLocalHN } from "@/lib/utils";
import { usePanelUser } from "@/panel/PanelGuard";

type Resumen = {
  venta_total: number;
  recibos: number;
  ticket_promedio: number;
  por_hora: Array<{ hora: number; monto: number }>;
  por_categoria: Array<{ categoria: string; monto: number }>;
  por_forma_pago: { efectivo: number; transferencia: number };
  diferencias_caja: Array<{ cajero: string; turnos: number; diferencia: number }>;
  merma_piezas: Array<{ item: string; unidades: number; valor: number }>;
  anulaciones: { cantidad: number; monto: number };
  reimpresiones: number;
  aperturas_sin_venta: number;
  cajas: Array<{ id: string; label: string; last_seen_at: string | null }>;
};
type Alerta = { id: number; kind: string; severity: string; message: string; created_at: string };
type Transferencia = {
  payment_id: string;
  receipt_code: string;
  amount: number;
  reference: string;
};
type Anulacion = {
  void_id: string;
  receipt_code: string;
  total: number;
  reason: string;
  requested_by: string;
};
type Rango = "hoy" | "ayer" | "7dias";

function fechaMenos(dias: number): string {
  return toLocalHN(new Date(Date.now() - dias * 86_400_000).toISOString()).fecha;
}

function rango(r: Rango): [string, string] {
  if (r === "ayer") return [fechaMenos(1), fechaMenos(1)];
  if (r === "7dias") return [fechaMenos(6), fechaMenos(0)];
  return [fechaMenos(0), fechaMenos(0)];
}

function Tarjeta({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section aria-label={titulo} className="bg-surface rounded-lg p-4 shadow-sm">
      <h2 className="text-muted-foreground text-sm font-bold">{titulo}</h2>
      <div className="mt-1">{children}</div>
    </section>
  );
}

export function DashboardPage() {
  const backend = useBackend("panel");
  const usuario = usePanelUser();
  const esSupervisor = usuario.role === "supervisor";
  const qc = useQueryClient();
  const [r, setR] = useState<Rango>("hoy");
  const [desde, hasta] = rango(r);

  const resumen = useQuery({
    queryKey: ["summary", desde, hasta],
    queryFn: () => backend.rpc<Resumen>("panel_summary", { p_from: desde, p_to: hasta }),
    refetchInterval: 60_000,
  });
  const lista = <T,>(kind: string) => ({
    queryKey: ["lista", kind],
    queryFn: () => backend.rpc<T[]>("panel_list", { p_kind: kind }),
    refetchInterval: 60_000,
  });
  const alertas = useQuery(lista<Alerta>("alertas"));
  const transferencias = useQuery(lista<Transferencia>("transferencias_pendientes"));
  const anulaciones = useQuery(lista<Anulacion>("anulaciones_pendientes"));

  const accion = useMutation({
    mutationFn: ({ fn, args }: { fn: string; args: Record<string, unknown> }) =>
      backend.rpc(fn, args),
    onSettled: () => void qc.invalidateQueries(),
  });

  function rechazarTransferencia(id: string) {
    const motivo = window.prompt("Motivo del rechazo");
    if (motivo && motivo.trim().length > 0) {
      accion.mutate({ fn: "reject_transfer", args: { p_payment_id: id, p_reason: motivo.trim() } });
    }
  }

  const s = resumen.data;
  const maxHora = Math.max(1, ...(s?.por_hora ?? []).map((h) => Number(h.monto)));

  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-4">
      <h1 className="text-primary text-2xl font-bold">Panel de socios</h1>
      <p>
        {usuario.displayName} · {esSupervisor ? "Supervisor" : "Socio"}
      </p>
      <div role="group" aria-label="Rango" className="flex gap-2">
        {(
          [
            ["hoy", "Hoy"],
            ["ayer", "Ayer"],
            ["7dias", "7 días"],
          ] as const
        ).map(([v, t]) => (
          <button
            key={v}
            type="button"
            aria-pressed={r === v}
            className={buttonVariants({ variant: r === v ? "secondary" : "ghost" })}
            onClick={() => setR(v)}
          >
            {t}
          </button>
        ))}
      </div>

      {resumen.isPending && <p>Cargando…</p>}
      {resumen.isError && (
        <p role="alert" className="text-destructive font-bold">
          No se pudo cargar el resumen
        </p>
      )}
      {s && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tarjeta titulo="Venta total">
            <p className="text-3xl font-bold">{formatLempiras(Number(s.venta_total))}</p>
          </Tarjeta>
          <Tarjeta titulo="Recibos">
            <p className="text-3xl font-bold">{s.recibos}</p>
          </Tarjeta>
          <Tarjeta titulo="Ticket promedio">
            <p className="text-3xl font-bold">{formatLempiras(Number(s.ticket_promedio))}</p>
          </Tarjeta>
          <Tarjeta titulo="Efectivo y transferencia">
            <p>Efectivo: {formatLempiras(Number(s.por_forma_pago.efectivo))}</p>
            <p>Transferencia: {formatLempiras(Number(s.por_forma_pago.transferencia))}</p>
          </Tarjeta>
          <Tarjeta titulo="Venta por hora">
            {s.por_hora.map((h) => (
              <div key={h.hora} className="flex items-center gap-2 text-sm">
                <span className="w-10">{String(h.hora).padStart(2, "0")}h</span>
                <span
                  className="bg-primary h-3 rounded"
                  style={{ width: `${(Number(h.monto) / maxHora) * 100}%` }}
                />
              </div>
            ))}
          </Tarjeta>
          <Tarjeta titulo="Por categoría">
            {s.por_categoria.map((c) => (
              <p key={c.categoria}>
                {c.categoria}: {formatLempiras(Number(c.monto))}
              </p>
            ))}
          </Tarjeta>
          <Tarjeta titulo="Diferencias de caja">
            {s.diferencias_caja.length === 0 && <p>Sin turnos cerrados</p>}
            {s.diferencias_caja.map((d) => (
              <p
                key={d.cajero}
                className={cn(Number(d.diferencia) !== 0 && "text-destructive font-bold")}
              >
                {d.cajero}: {formatLempiras(Number(d.diferencia))}
              </p>
            ))}
          </Tarjeta>
          <Tarjeta titulo="Merma de piezas">
            {s.merma_piezas.length === 0 && <p>Sin merma registrada</p>}
            {s.merma_piezas.map((m) => (
              <p key={m.item}>
                {m.item}: {m.unidades} u · {formatLempiras(Number(m.valor))}
              </p>
            ))}
          </Tarjeta>
          <Tarjeta titulo="Control">
            <p>Anulaciones: {s.anulaciones.cantidad}</p>
            <p>Reimpresiones: {s.reimpresiones}</p>
            <p>Aperturas de gaveta sin venta: {s.aperturas_sin_venta}</p>
          </Tarjeta>
          <Tarjeta titulo="Estado de la caja">
            {s.cajas.map((c) => (
              <p key={c.id}>
                {c.label}: última sincronización{" "}
                {c.last_seen_at
                  ? `${toLocalHN(c.last_seen_at).fecha} ${toLocalHN(c.last_seen_at).hora}`
                  : "nunca"}
              </p>
            ))}
          </Tarjeta>
        </div>
      )}

      <section aria-label="Alertas" className="space-y-2">
        <h2 className="text-xl font-bold">Alertas</h2>
        {alertas.data?.length === 0 && <p>Sin alertas abiertas</p>}
        <ul className="space-y-1">
          {(alertas.data ?? []).map((a) => (
            <li key={a.id} className="flex items-center gap-2">
              <span className={cn(a.severity === "alta" && "text-destructive font-bold")}>
                {a.message}
              </span>
              {esSupervisor && (
                <button
                  type="button"
                  className={buttonVariants({ variant: "ghost" })}
                  onClick={() => accion.mutate({ fn: "ack_alert", args: { p_alert_id: a.id } })}
                >
                  Reconocer
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Transferencias pendientes" className="space-y-2">
        <h2 className="text-xl font-bold">Transferencias pendientes</h2>
        {transferencias.data?.length === 0 && <p>Sin transferencias pendientes</p>}
        <ul className="space-y-1">
          {(transferencias.data ?? []).map((t) => (
            <li key={t.payment_id} className="flex flex-wrap items-center gap-2">
              <span>
                {t.receipt_code} · {formatLempiras(Number(t.amount))} · Ref. {t.reference}
              </span>
              {esSupervisor && (
                <>
                  <button
                    type="button"
                    className={buttonVariants()}
                    onClick={() =>
                      accion.mutate({
                        fn: "confirm_transfer",
                        args: { p_payment_id: t.payment_id },
                      })
                    }
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    className={buttonVariants({ variant: "danger" })}
                    onClick={() => rechazarTransferencia(t.payment_id)}
                  >
                    Rechazar
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Anulaciones pendientes" className="space-y-2">
        <h2 className="text-xl font-bold">Anulaciones pendientes</h2>
        {anulaciones.data?.length === 0 && <p>Sin anulaciones pendientes</p>}
        <ul className="space-y-1">
          {(anulaciones.data ?? []).map((v) => (
            <li key={v.void_id} className="flex flex-wrap items-center gap-2">
              <span>
                {v.receipt_code} · {formatLempiras(Number(v.total))} · {v.reason} · pidió{" "}
                {v.requested_by}
              </span>
              {esSupervisor && (
                <>
                  <button
                    type="button"
                    className={buttonVariants()}
                    onClick={() =>
                      accion.mutate({
                        fn: "decide_void",
                        args: { p_void_id: v.void_id, p_approve: true },
                      })
                    }
                  >
                    Aprobar
                  </button>
                  <button
                    type="button"
                    className={buttonVariants({ variant: "danger" })}
                    onClick={() =>
                      accion.mutate({
                        fn: "decide_void",
                        args: { p_void_id: v.void_id, p_approve: false },
                      })
                    }
                  >
                    Rechazar
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
      {accion.isSuccess && accion.variables?.fn === "decide_void" && (
        <p role="status" className="text-success font-bold">
          {accion.variables.args.p_approve
            ? "Anulación aprobada: la venta quedó anulada"
            : "Anulación rechazada"}
        </p>
      )}
      {accion.isError && (
        <p role="alert" className="text-destructive font-bold">
          {toLocalError(accion.error)}
        </p>
      )}
    </main>
  );
}

function toLocalError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
