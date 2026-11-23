import { round2 } from "@/lib/utils";
import { db, type SaleRow, type ShiftRow, type StaffRow } from "@/pos/db";
import { enqueueEventInTx } from "@/pos/outbox";

// Turno de caja: fondo aprobado por otro supervisor, cierre ciego, y acciones con motivo.
// La gaveta NO tiene conexión con el sistema: "abrir gaveta" solo deja constancia (quién y por qué).
export const DENOMINACIONES_DEFECTO = [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];
export type Conteo = Record<string, number>;

export async function denominaciones(): Promise<number[]> {
  const s = await db.settings.get("denominations");
  return Array.isArray(s?.value) ? (s.value as number[]) : DENOMINACIONES_DEFECTO;
}

export function countTotal(counts: Conteo): number {
  return round2(
    Object.entries(counts).reduce((t, [den, n]) => t + Number(den) * (Number(n) || 0), 0),
  );
}

function exigirMotivo(reason: string): string {
  const r = reason.trim();
  if (r.length < 5) throw new Error("El motivo debe tener al menos 5 caracteres");
  return r;
}

function exigirOtroSupervisor(actor: StaffRow, approver: StaffRow): void {
  if (approver.role !== "supervisor" || approver.id === actor.id) {
    throw new Error("Se requiere otro supervisor");
  }
}

export async function currentShift(): Promise<ShiftRow | undefined> {
  return db.shifts.where("status").equals("abierto").first();
}

export async function openShift(
  cashier: StaffRow,
  approver: StaffRow,
  counts: Conteo,
): Promise<ShiftRow> {
  exigirOtroSupervisor(cashier, approver);
  const shift: ShiftRow = {
    id: crypto.randomUUID(),
    cashierId: cashier.id,
    approvedBy: approver.id,
    openedAt: new Date().toISOString(),
    openingFloat: counts,
    openingTotal: countTotal(counts),
    status: "abierto",
  };
  await db.transaction("rw", [db.meta, db.outbox, db.shifts], async () => {
    if (await currentShift()) throw new Error("Ya hay un turno abierto en esta caja");
    await db.shifts.add(shift);
    await enqueueEventInTx("turno_abierto", cashier.id, {
      shift_id: shift.id,
      opening_float: counts,
      approved_by: approver.id,
    });
  });
  return shift;
}

export async function expectedCash(shiftId: string): Promise<number> {
  const shift = await db.shifts.get(shiftId);
  const ventas = await db.sales.where("shiftId").equals(shiftId).toArray();
  const efectivo = ventas
    .filter((v) => v.status !== "anulada")
    .flatMap((v) => v.payments)
    .filter((p) => p.method === "efectivo")
    .reduce((t, p) => t + p.amount, 0);
  return round2((shift?.openingTotal ?? 0) + efectivo);
}

export async function closeShift(
  cashier: StaffRow,
  shiftId: string,
  counts: Conteo,
): Promise<{ esperado: number; contado: number; diferencia: number }> {
  const esperado = await expectedCash(shiftId);
  const contado = countTotal(counts);
  await db.transaction("rw", [db.meta, db.outbox, db.shifts], async () => {
    await db.shifts.update(shiftId, {
      closingCount: counts,
      closedAt: new Date().toISOString(),
      status: "cerrado",
    });
    await enqueueEventInTx("turno_cerrado", cashier.id, {
      shift_id: shiftId,
      closing_count: counts,
    });
  });
  return { esperado, contado, diferencia: round2(contado - esperado) };
}

export async function requestVoid(
  actor: StaffRow,
  sale: SaleRow,
  reason: string,
  approver?: StaffRow,
): Promise<SaleRow["status"]> {
  const motivo = exigirMotivo(reason);
  if (approver) exigirOtroSupervisor(actor, approver);
  const nuevo: SaleRow["status"] = approver ? "anulada" : "anulacion_solicitada";
  await db.transaction("rw", [db.meta, db.outbox, db.sales], async () => {
    await db.sales.update(sale.id, { status: nuevo });
    await enqueueEventInTx("anulacion_solicitada", actor.id, {
      void_id: crypto.randomUUID(),
      sale_id: sale.id,
      reason: motivo,
      ...(approver ? { approved_by: approver.id } : {}),
    });
  });
  return nuevo;
}

export async function openDrawer(actor: StaffRow, shiftId: string, reason: string): Promise<void> {
  const motivo = exigirMotivo(reason);
  await db.transaction("rw", [db.meta, db.outbox], () =>
    enqueueEventInTx("gaveta_abierta", actor.id, {
      opening_id: crypto.randomUUID(),
      shift_id: shiftId,
      reason: motivo,
    }),
  );
}

export async function internalConsumption(
  actor: StaffRow,
  itemCode: string,
  qty: number,
  reason: string,
  approver: StaffRow,
): Promise<void> {
  const motivo = exigirMotivo(reason);
  exigirOtroSupervisor(actor, approver);
  if (!Number.isInteger(qty) || qty < 1)
    throw new Error("La cantidad debe ser un entero mayor a 0");
  await db.transaction("rw", [db.meta, db.outbox], () =>
    enqueueEventInTx("consumo_interno", actor.id, {
      consumption_id: crypto.randomUUID(),
      item_code: itemCode,
      qty,
      reason: motivo,
      approved_by: approver.id,
    }),
  );
}
