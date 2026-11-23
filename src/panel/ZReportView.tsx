import { downloadCsv, toCsv } from "@/lib/csv";
import { buttonVariants, formatLempiras } from "@/lib/utils";

// Reporte Z de solo lectura: no tiene controles de edición. El día cerrado es inmutable en la BD.
export type ZReport = Record<string, unknown> & {
  fecha?: string;
  recibos?: { primero?: string; ultimo?: string; cantidad?: number };
  ventas_total?: number;
  ventas_por_forma_pago?: Record<string, number>;
  ventas_por_categoria?: Array<{ categoria: string; unidades?: number; monto: number }>;
  isv_incluido?: Record<string, number>;
  anulaciones?: { cantidad: number; monto: number };
  reimpresiones?: number;
  aperturas_sin_venta?: number;
  efectivo?: {
    esperado?: number;
    contado?: number;
    diferencia?: number;
    justificacion?: string | null;
    por_turno?: Array<{ cajero: string; esperado: number; contado: number; diferencia: number }>;
  };
  merma?: Array<{ item: string; unidades: number; valor: number }>;
  ingreso?: { tipo?: string; monto?: number; recibe?: string };
  firmado_por?: string;
  firmado_en?: string;
};

const L = (n: unknown) => formatLempiras(Number(n ?? 0));

function aplanar(z: ZReport): Array<{ campo: string; valor: unknown }> {
  const filas: Array<{ campo: string; valor: unknown }> = [];
  const recorrer = (prefijo: string, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k, x] of Object.entries(v)) recorrer(prefijo ? `${prefijo}.${k}` : k, x);
    } else {
      filas.push({ campo: prefijo, valor: v });
    }
  };
  recorrer("", z);
  return filas;
}

export function ZReportView({ z, zHash }: { z: ZReport; zHash?: string | null }) {
  const efectivo = z.efectivo ?? {};
  return (
    <article
      aria-label={`Reporte Z ${z.fecha ?? ""}`}
      className="bg-surface max-w-2xl space-y-3 rounded-lg p-4"
    >
      <h2 className="text-xl font-bold">Reporte Z · {z.fecha}</h2>
      <p>
        Recibos: {z.recibos?.primero ?? "—"} a {z.recibos?.ultimo ?? "—"} (
        {z.recibos?.cantidad ?? 0})
      </p>
      <p className="text-2xl font-bold">Ventas: {L(z.ventas_total)}</p>
      <section aria-label="Formas de pago">
        <h3 className="font-bold">Formas de pago</h3>
        {Object.entries(z.ventas_por_forma_pago ?? {}).map(([k, v]) => (
          <p key={k}>
            {k}: {L(v)}
          </p>
        ))}
      </section>
      <section aria-label="Por categoría">
        <h3 className="font-bold">Por categoría</h3>
        {(z.ventas_por_categoria ?? []).map((c) => (
          <p key={c.categoria}>
            {c.categoria}: {L(c.monto)}
          </p>
        ))}
      </section>
      <section aria-label="ISV incluido">
        <h3 className="font-bold">ISV incluido</h3>
        {Object.entries(z.isv_incluido ?? {}).map(([k, v]) => (
          <p key={k}>
            {k}: {L(v)}
          </p>
        ))}
      </section>
      <p>
        Anulaciones: {z.anulaciones?.cantidad ?? 0} ({L(z.anulaciones?.monto)}) · Reimpresiones:{" "}
        {z.reimpresiones ?? 0} · Aperturas sin venta: {z.aperturas_sin_venta ?? 0}
      </p>
      <section aria-label="Efectivo">
        <h3 className="font-bold">Efectivo</h3>
        <p>Esperado: {L(efectivo.esperado)}</p>
        <p>Contado: {L(efectivo.contado)}</p>
        <p>Diferencia: {L(efectivo.diferencia)}</p>
        {efectivo.justificacion && <p>Justificación: {efectivo.justificacion}</p>}
        {(efectivo.por_turno ?? []).map((t, i) => (
          <p key={i}>
            {t.cajero}: esperado {L(t.esperado)}, contado {L(t.contado)}, diferencia{" "}
            {L(t.diferencia)}
          </p>
        ))}
      </section>
      <section aria-label="Merma">
        <h3 className="font-bold">Merma</h3>
        {(z.merma ?? []).length === 0 && <p>Sin merma</p>}
        {(z.merma ?? []).map((m) => (
          <p key={m.item}>
            {m.item}: {m.unidades} u · {L(m.valor)}
          </p>
        ))}
      </section>
      {z.ingreso && (
        <p>
          Ingreso: {z.ingreso.tipo === "deposito_banco" ? "depósito en banco" : "entrega a socio"} ·{" "}
          {L(z.ingreso.monto)} · recibe {z.ingreso.recibe}
        </p>
      )}
      <p className="text-sm">
        Firmado {z.firmado_por ? `por ${z.firmado_por} ` : ""}en {z.firmado_en ?? "—"}
      </p>
      {zHash && <p className="font-mono text-xs break-all">z_hash: {zHash}</p>}
      <button
        type="button"
        className={buttonVariants({ variant: "secondary" })}
        onClick={() =>
          downloadCsv(
            `reporte-z-${z.fecha ?? "dia"}`,
            toCsv(aplanar(z), [
              { key: "campo", header: "Campo" },
              { key: "valor", header: "Valor" },
            ]),
          )
        }
      >
        Exportar Z (CSV)
      </button>
    </article>
  );
}
