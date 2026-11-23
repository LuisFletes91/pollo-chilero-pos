import { round2 } from "@/lib/utils";
import { db, type ProductRow, type SaleRow, type ShiftRow, type StaffRow } from "@/pos/db";
import { enqueueEventInTx } from "@/pos/outbox";

// Carrito y registro de venta. El precio SIEMPRE viene del catálogo local: el cajero no lo cambia.
export type CartLine = {
  productId: string;
  code: string;
  name: string;
  unitPrice: number;
  isvRate: number;
  qty: number;
};
export type OrderType = "comer_aqui" | "para_llevar";
export type PaymentInput = {
  method: "efectivo" | "transferencia";
  amount: number;
  cashReceived?: number;
  transferReference?: string;
};

export function addItem(lines: CartLine[], p: ProductRow): CartLine[] {
  const i = lines.findIndex((l) => l.productId === p.id);
  if (i >= 0) return lines.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
  return [
    ...lines,
    { productId: p.id, code: p.code, name: p.name, unitPrice: p.price, isvRate: p.isvRate, qty: 1 },
  ];
}

export function removeItem(lines: CartLine[], productId: string): CartLine[] {
  return lines.filter((l) => l.productId !== productId);
}

export function setQty(lines: CartLine[], productId: string, qty: number): CartLine[] {
  if (qty <= 0) return removeItem(lines, productId);
  return lines.map((l) => (l.productId === productId ? { ...l, qty: Math.floor(qty) } : l));
}

// ISV por línea, igual que el servidor: base = round2(total / (1 + tasa)), isv = total − base.
export function cartTotals(lines: CartLine[]): { total: number; base: number; isv: number } {
  let total = 0;
  let base = 0;
  for (const l of lines) {
    const lineTotal = round2(l.qty * l.unitPrice);
    const lineBase = round2(lineTotal / (1 + l.isvRate));
    total += lineTotal;
    base += lineBase;
  }
  total = round2(total);
  base = round2(base);
  return { total, base, isv: round2(total - base) };
}

export function cashChange(total: number, received: number): number {
  return round2(received - total);
}

export function validatePayments(total: number, payments: PaymentInput[]): string | null {
  if (payments.length === 0) return "Agregue una forma de pago";
  const suma = round2(payments.reduce((t, p) => t + p.amount, 0));
  if (suma !== round2(total)) return "Los pagos deben sumar el total";
  for (const p of payments) {
    if (!(p.amount > 0)) return "Cada pago debe ser mayor a 0";
    if (p.method === "efectivo" && !((p.cashReceived ?? 0) >= p.amount)) {
      return "El efectivo recibido no alcanza";
    }
    if (p.method === "transferencia" && (p.transferReference ?? "").trim().length < 4) {
      return "Ingrese la referencia de la transferencia";
    }
  }
  return null;
}

export function receiptCode(n: number): string {
  return `R-${String(n).padStart(8, "0")}`;
}

export async function registerSale(args: {
  cart: CartLine[];
  orderType: OrderType;
  payments: PaymentInput[];
  cashier: StaffRow;
  shift: ShiftRow;
}): Promise<SaleRow> {
  const { cart, orderType, payments, cashier, shift } = args;
  if (cart.length === 0) throw new Error("La venta no tiene productos");
  const { total, isv } = cartTotals(cart);
  const error = validatePayments(total, payments);
  if (error) throw new Error(error);

  return db.transaction("rw", [db.meta, db.sales, db.outbox], async () => {
    const last = (await db.meta.get("lastReceiptNumber"))?.value;
    const receiptNumber = (typeof last === "number" ? last : 0) + 1;
    await db.meta.put({ key: "lastReceiptNumber", value: receiptNumber });
    const pagos = payments.map((p) => ({
      paymentId: crypto.randomUUID(),
      method: p.method,
      amount: round2(p.amount),
      ...(p.method === "efectivo" ? { cashReceived: round2(p.cashReceived ?? p.amount) } : {}),
      ...(p.method === "transferencia" ? { transferReference: p.transferReference?.trim() } : {}),
    }));
    const sale: SaleRow = {
      id: crypto.randomUUID(),
      receiptNumber,
      receiptCode: receiptCode(receiptNumber),
      shiftId: shift.id,
      cashierId: cashier.id,
      orderType,
      lines: cart.map((l) => ({
        productId: l.productId,
        code: l.code,
        name: l.name,
        qty: l.qty,
        unitPrice: l.unitPrice,
      })),
      payments: pagos,
      total,
      isv,
      createdAt: new Date().toISOString(),
      status: "registrada",
    };
    await db.sales.add(sale);
    await enqueueEventInTx("venta", cashier.id, {
      sale_id: sale.id,
      receipt_number: receiptNumber,
      shift_id: shift.id,
      order_type: orderType,
      total,
      lines: cart.map((l) => ({ product_id: l.productId, qty: l.qty, unit_price: l.unitPrice })),
      payments: pagos.map((p) => ({
        payment_id: p.paymentId,
        method: p.method,
        amount: p.amount,
        ...(p.cashReceived !== undefined ? { cash_received: p.cashReceived } : {}),
        ...(p.transferReference !== undefined ? { transfer_reference: p.transferReference } : {}),
      })),
    });
    return sale;
  });
}
