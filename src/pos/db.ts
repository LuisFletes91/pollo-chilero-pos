import Dexie, { type EntityTable } from "dexie";

// Almacén local de la caja (IndexedDB "pollo-chilero-pos", versión 1). Todo se escribe aquí primero;
// la sincronización lo envía al servidor. Ningún registro de outbox, sales o shifts se borra en v1.
export type MetaRow = { key: string; value: unknown };
export type CategoryRow = { code: string; name: string; sortOrder: number };
export type ProductRow = {
  id: string;
  code: string;
  name: string;
  categoryCode: string;
  price: number;
  isvRate: number;
  active: boolean;
  sortOrder: number;
};
export type StaffRow = {
  id: string;
  displayName: string;
  role: "cajero" | "supervisor";
  pinSalt: string;
  pinHash: string;
  pinIterations: number;
};
export type SettingRow = { key: string; value: unknown };
export type OutboxStatus = "pendiente" | "enviando" | "aplicado" | "duplicado" | "rechazado";
export type OutboxRow = {
  clientSeq: number;
  eventId: string;
  type: string;
  staffId: string;
  payload: Record<string, unknown>;
  clientCreatedAt: string;
  status: OutboxStatus;
  attempts: number;
  lastError?: string;
  ackedAt?: string;
};
export type SaleLineLocal = {
  productId: string;
  code: string;
  name: string;
  qty: number;
  unitPrice: number;
};
export type SalePaymentLocal = {
  paymentId: string;
  method: "efectivo" | "transferencia";
  amount: number;
  cashReceived?: number;
  transferReference?: string;
};
export type SaleRow = {
  id: string;
  receiptNumber: number;
  receiptCode: string;
  shiftId: string;
  cashierId: string;
  orderType: "comer_aqui" | "para_llevar";
  lines: SaleLineLocal[];
  payments: SalePaymentLocal[];
  total: number;
  isv: number;
  createdAt: string;
  status: "registrada" | "anulacion_solicitada" | "anulada";
};
export type ShiftRow = {
  id: string;
  cashierId: string;
  approvedBy: string;
  openedAt: string;
  openingFloat: Record<string, number>;
  openingTotal: number;
  closingCount?: Record<string, number>;
  closedAt?: string;
  status: "abierto" | "cerrado";
};
export type PinAttemptRow = { staffId: string; failures: number; lockedUntil?: number };

export class PosDb extends Dexie {
  meta!: EntityTable<MetaRow, "key">;
  categories!: EntityTable<CategoryRow, "code">;
  products!: EntityTable<ProductRow, "id">;
  staff!: EntityTable<StaffRow, "id">;
  settings!: EntityTable<SettingRow, "key">;
  outbox!: EntityTable<OutboxRow, "clientSeq">;
  sales!: EntityTable<SaleRow, "id">;
  shifts!: EntityTable<ShiftRow, "id">;
  pinAttempts!: EntityTable<PinAttemptRow, "staffId">;

  constructor() {
    super("pollo-chilero-pos");
    this.version(1).stores({
      meta: "key", // deviceId, deviceLabel, snapshotVersion, lastReceiptNumber, lastClientSeq, storagePersisted, syncState
      categories: "code, sortOrder",
      products: "id, code, categoryCode, active",
      staff: "id, role", // displayName, pinSalt, pinHash, pinIterations
      settings: "key",
      outbox: "clientSeq, status, eventId", // type, staffId, payload, clientCreatedAt, attempts, lastError, ackedAt
      sales: "id, receiptNumber, shiftId, createdAt, status", // receiptCode, cashierId, orderType, lines, payments, total, isv
      shifts: "id, status, cashierId", // openedAt, openingFloat, openingTotal, closingCount, closedAt, approvedBy
      pinAttempts: "staffId", // failures, lockedUntil
    });
  }
}

export const db = new PosDb();

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
