import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { hashPin } from "@/lib/pin";
import { db, type SaleRow, type StaffRow } from "@/pos/db";
import { closeShift, internalConsumption, openDrawer, openShift, requestVoid } from "@/pos/shift";
import { CloseShiftScreen } from "@/pos/ShiftScreens";

const SAL = "0123456789abcdef0123456789abcdef";
let cajero: StaffRow;
let sup: StaffRow;

async function persona(id: string, nombre: string, role: StaffRow["role"]): Promise<StaffRow> {
  const s: StaffRow = {
    id,
    displayName: nombre,
    role,
    pinSalt: SAL,
    pinHash: await hashPin("1234", SAL, 1000),
    pinIterations: 1000,
  };
  await db.staff.put(s);
  return s;
}

async function eventos(type?: string) {
  const todos = await db.outbox.orderBy("clientSeq").toArray();
  return type ? todos.filter((e) => e.type === type) : todos;
}

async function ventaLocal(shiftId: string): Promise<SaleRow> {
  const v: SaleRow = {
    id: crypto.randomUUID(),
    receiptNumber: 1,
    receiptCode: "R-00000001",
    shiftId,
    cashierId: cajero.id,
    orderType: "comer_aqui",
    lines: [{ productId: "p", code: "PZ-001", name: "4 piezas", qty: 1, unitPrice: 120 }],
    payments: [
      { paymentId: crypto.randomUUID(), method: "efectivo", amount: 120, cashReceived: 120 },
    ],
    total: 120,
    isv: 15.65,
    createdAt: new Date().toISOString(),
    status: "registrada",
  };
  await db.sales.put(v);
  return v;
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  cajero = await persona("s-caj", "Cajera", "cajero");
  sup = await persona("s-sup", "Socio Encargado", "supervisor");
});

describe("apertura de turno", () => {
  it("fondo {100:3, 50:4} = L 500 y encola turno_abierto con approved_by", async () => {
    const t = await openShift(cajero, sup, { "100": 3, "50": 4 });
    expect(t.openingTotal).toBe(500);
    expect((await db.shifts.get(t.id))?.status).toBe("abierto");
    const ev = await eventos("turno_abierto");
    expect(ev).toHaveLength(1);
    expect(ev[0]?.payload).toMatchObject({ shift_id: t.id, approved_by: sup.id });
  });

  it("si aprueba el mismo staff → 'Se requiere otro supervisor' y 0 eventos", async () => {
    const solo = await persona("s-solo", "Supervisor solo", "supervisor");
    await expect(openShift(solo, solo, { "100": 1 })).rejects.toThrow(
      "Se requiere otro supervisor",
    );
    expect(await eventos()).toHaveLength(0);
  });
});

describe("cierre ciego", () => {
  it("no muestra el esperado antes de enviar; después sí, y encola turno_cerrado", async () => {
    const t = await openShift(cajero, sup, { "100": 3, "50": 4 });
    render(<CloseShiftScreen cashier={cajero} shiftId={t.id} onClosed={() => {}} />);
    expect(screen.queryByText(/Esperado/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Más L 500.00" }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar conteo" }));
    expect(await screen.findByText("Esperado: L 500.00")).toBeTruthy();
    expect(screen.getByText("Contado: L 500.00")).toBeTruthy();
    expect(await eventos("turno_cerrado")).toHaveLength(1);
  });

  it("el esperado suma el fondo y las ventas en efectivo no anuladas", async () => {
    const t = await openShift(cajero, sup, { "100": 3, "50": 4 });
    await ventaLocal(t.id);
    const r = await closeShift(cajero, t.id, { "500": 1, "100": 1 });
    expect(r).toEqual({ esperado: 620, contado: 600, diferencia: -20 });
  });
});

describe("acciones con motivo", () => {
  it("anulación sin PIN queda solicitada; con otro supervisor queda anulada con approved_by", async () => {
    const t = await openShift(cajero, sup, { "100": 1 });
    const v1 = await ventaLocal(t.id);
    expect(await requestVoid(cajero, v1, "Cliente canceló")).toBe("anulacion_solicitada");
    const v2 = await ventaLocal(t.id);
    expect(await requestVoid(cajero, v2, "Cliente canceló", sup)).toBe("anulada");
    const ev = await eventos("anulacion_solicitada");
    expect(ev[0]?.payload.approved_by).toBeUndefined();
    expect(ev[1]?.payload.approved_by).toBe(sup.id);
    expect((await db.sales.get(v2.id))?.status).toBe("anulada");
  });

  it("apertura de gaveta sin motivo no encola; con motivo sí", async () => {
    const t = await openShift(cajero, sup, { "100": 1 });
    await expect(openDrawer(cajero, t.id, "  ")).rejects.toThrow("motivo");
    expect(await eventos("gaveta_abierta")).toHaveLength(0);
    await openDrawer(cajero, t.id, "Cambio de billete");
    expect(await eventos("gaveta_abierta")).toHaveLength(1);
  });

  it("consumo interno con PIN de otro supervisor encola consumo_interno", async () => {
    await internalConsumption(cajero, "ALA", 1, "Almuerzo del personal", sup);
    const ev = await eventos("consumo_interno");
    expect(ev).toHaveLength(1);
    expect(ev[0]?.payload).toMatchObject({ item_code: "ALA", qty: 1, approved_by: sup.id });
  });
});
