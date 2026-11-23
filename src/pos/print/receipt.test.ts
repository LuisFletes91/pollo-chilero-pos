import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, type SaleRow } from "@/pos/db";
import { printSale, reprintSale } from "@/pos/print/print-service";
import { buildReceiptLines, COLUMNAS } from "@/pos/print/receipt";

function venta(parcial: Partial<SaleRow> = {}): SaleRow {
  return {
    id: "v-1",
    receiptNumber: 1,
    receiptCode: "R-00000001",
    shiftId: "t-1",
    cashierId: "s-ana",
    orderType: "comer_aqui",
    lines: [
      {
        productId: "p-cf1",
        code: "CF-001",
        name: "2 Muslos + 1 pierna + 1 ala + 1 papa + 1 refresco",
        qty: 1,
        unitPrice: 209,
      },
    ],
    payments: [{ paymentId: "pg-1", method: "efectivo", amount: 209, cashReceived: 300 }],
    total: 209,
    isv: 27.26,
    createdAt: "2026-11-22T16:00:00.000Z",
    status: "registrada",
    ...parcial,
  };
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Puerto Web Serial falso que guarda los bytes escritos.
function serialFalso() {
  const escritos: Uint8Array[] = [];
  let abierto = false;
  const port = {
    async open() {
      abierto = true;
    },
    async close() {},
    get writable() {
      return abierto
        ? {
            getWriter: () => ({
              write: async (b: Uint8Array) => {
                escritos.push(b);
              },
              releaseLock() {},
            }),
          }
        : null;
    },
  };
  Object.defineProperty(navigator, "serial", {
    configurable: true,
    value: { requestPort: async () => port, getPorts: async () => [port] },
  });
  return escritos;
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.staff.put({
    id: "s-ana",
    displayName: "Ana",
    role: "cajero",
    pinSalt: "0".repeat(32),
    pinHash: "a".repeat(64),
    pinIterations: 1000,
  });
  await db.meta.put({ key: "deviceLabel", value: "Caja 1" });
  await db.settings.put({
    key: "printer",
    value: { modo: "serial", baudios: 9600, columnas: 48 },
  });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "serial");
});

describe("recibo de venta", () => {
  it("contiene los datos y ninguna línea pasa de 48 columnas", () => {
    const lineas = buildReceiptLines(venta(), {
      copy: false,
      cashierName: "Ana",
      deviceLabel: "Caja 1",
    });
    const texto = lineas.join("\n");
    for (const esperado of [
      "POLLO CHILERO",
      "RECIBO DE VENTA",
      "R-00000001",
      "Ana",
      "Comer aquí",
      "L 209.00",
      "Recibido",
      "L 300.00",
      "Cambio",
      "L 91.00",
      "Este documento no es una factura",
    ]) {
      expect(texto).toContain(esperado);
    }
    for (const l of lineas) expect(l.length).toBeLessThanOrEqual(COLUMNAS);
  });

  it("un monto de 1234.5 se imprime como L 1,234.50", () => {
    const lineas = buildReceiptLines(
      venta({
        total: 1234.5,
        lines: [{ productId: "p", code: "PZ-005", name: "24 piezas", qty: 1, unitPrice: 1234.5 }],
        payments: [{ paymentId: "pg", method: "efectivo", amount: 1234.5, cashReceived: 1234.5 }],
      }),
      { copy: false, cashierName: "Ana", deviceLabel: "Caja 1" },
    );
    expect(lineas.join("\n")).toContain("L 1,234.50");
  });

  it("transferencia imprime su referencia y Para llevar", () => {
    const texto = buildReceiptLines(
      venta({
        orderType: "para_llevar",
        payments: [
          { paymentId: "pg", method: "transferencia", amount: 209, transferReference: "BAC-12345" },
        ],
      }),
      { copy: false, cashierName: "Ana", deviceLabel: "Caja 1" },
    ).join("\n");
    expect(texto).toContain("Para llevar");
    expect(texto).toContain("Ref.: BAC-12345");
  });
});

describe("impresión", () => {
  it("serial con efectivo: bytes del recibo sin pulso de gaveta (se abre a mano)", async () => {
    const escritos = serialFalso();
    expect(await printSale(venta(), { copy: false })).toBe("serial");
    const h = hex(escritos[0] ?? new Uint8Array());
    expect(h).toContain("1b40");
    expect(h).toContain("1d56");
    expect(h).not.toContain("1b70");
  });

  it("serial con solo transferencia: tampoco envía pulso", async () => {
    const escritos = serialFalso();
    await printSale(
      venta({
        payments: [
          { paymentId: "pg", method: "transferencia", amount: 209, transferReference: "BAC-1" },
        ],
      }),
      { copy: false },
    );
    expect(hex(escritos[0] ?? new Uint8Array())).not.toContain("1b70");
  });

  it("sin Web Serial imprime con el navegador una vez", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    expect(await printSale(venta(), { copy: false })).toBe("navegador");
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".receipt-80mm")?.textContent).toContain("RECIBO DE VENTA");
  });

  it("la reimpresión agrega *** COPIA *** y encola un evento reimpresion", async () => {
    vi.spyOn(window, "print").mockImplementation(() => {});
    await reprintSale(venta(), "s-ana");
    expect(document.querySelector(".receipt-80mm")?.textContent).toContain("*** COPIA ***");
    const eventos = await db.outbox.toArray();
    expect(eventos.map((e) => e.type)).toEqual(["reimpresion"]);
    expect(eventos[0]?.payload).toMatchObject({ sale_id: "v-1" });
  });
});
