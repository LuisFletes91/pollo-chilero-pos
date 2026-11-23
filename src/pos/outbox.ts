import { db, type OutboxRow } from "@/pos/db";

// Cola de eventos inmutables de la caja. client_seq es consecutivo por caja y es la clave de idempotencia
// en el servidor (device_id, client_seq): reenviar nunca duplica.
export type PosEventPayloads = {
  turno_abierto: {
    shift_id: string;
    opening_float: Record<string, number>;
    approved_by: string;
  };
  turno_cerrado: { shift_id: string; closing_count: Record<string, number> };
  venta: {
    sale_id: string;
    receipt_number: number;
    shift_id: string;
    order_type: "comer_aqui" | "para_llevar";
    total: number;
    lines: Array<{ product_id: string; qty: number; unit_price: number }>;
    payments: Array<{
      payment_id: string;
      method: "efectivo" | "transferencia";
      amount: number;
      cash_received?: number;
      transfer_reference?: string;
    }>;
  };
  anulacion_solicitada: { void_id: string; sale_id: string; reason: string; approved_by?: string };
  reimpresion: { reprint_id: string; sale_id: string };
  gaveta_abierta: { opening_id: string; shift_id: string; reason: string };
  consumo_interno: {
    consumption_id: string;
    item_code: string;
    qty: number;
    reason: string;
    approved_by: string;
  };
  pin_bloqueado: { blocked_staff_id: string };
};

export type PosEventType = keyof PosEventPayloads;

// Debe ejecutarse dentro de una transacción "rw" que incluya db.meta y db.outbox.
export async function enqueueEventInTx<T extends PosEventType>(
  type: T,
  staffId: string,
  payload: PosEventPayloads[T],
): Promise<OutboxRow> {
  const last = (await db.meta.get("lastClientSeq"))?.value;
  const clientSeq = (typeof last === "number" ? last : 0) + 1;
  await db.meta.put({ key: "lastClientSeq", value: clientSeq });
  const row: OutboxRow = {
    clientSeq,
    eventId: crypto.randomUUID(),
    type,
    staffId,
    payload: payload as Record<string, unknown>,
    clientCreatedAt: new Date().toISOString(),
    status: "pendiente",
    attempts: 0,
  };
  await db.outbox.add(row);
  return row;
}

export async function enqueueEvent<T extends PosEventType>(
  type: T,
  staffId: string,
  payload: PosEventPayloads[T],
): Promise<OutboxRow> {
  return db.transaction("rw", [db.meta, db.outbox], () => enqueueEventInTx(type, staffId, payload));
}

export async function pendingEvents(limit = 100): Promise<OutboxRow[]> {
  return db.outbox
    .where("status")
    .anyOf("pendiente", "enviando")
    .sortBy("clientSeq")
    .then((rows) => rows.slice(0, limit));
}
