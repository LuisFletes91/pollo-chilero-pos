import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerSale } from "@/pos/cart";
import { db, type ShiftRow, type StaffRow } from "@/pos/db";
import { SaleScreen } from "@/pos/SaleScreen";

const CATEGORIAS: Array<[string, string, number]> = [
  ["CF", "Combos familiares", 1],
  ["CP", "Combos personales", 2],
  ["PZ", "Pollo en piezas", 3],
  ["CI", "Combos infantiles", 4],
  ["EX", "Extras", 5],
  ["BE", "Bebidas", 6],
];

const cajero: StaffRow = {
  id: "s-caj",
  displayName: "Cajera",
  role: "cajero",
  pinSalt: "0".repeat(32),
  pinHash: "a".repeat(64),
  pinIterations: 1000,
};
const turno: ShiftRow = {
  id: "t-1",
  cashierId: "s-caj",
  approvedBy: "s-sup",
  openedAt: "2026-11-22T16:00:00.000Z",
  openingFloat: { "100": 3, "50": 4 },
  openingTotal: 500,
  status: "abierto",
};

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.categories.bulkPut(
    // Insertadas en desorden a propósito: la pantalla debe ordenarlas por sortOrder.
    [...CATEGORIAS].reverse().map(([code, name, sortOrder]) => ({ code, name, sortOrder })),
  );
  await db.products.bulkPut([
    {
      id: "p-pz1",
      code: "PZ-001",
      name: "4 piezas de pollo",
      categoryCode: "PZ",
      price: 120,
      isvRate: 0.15,
      active: true,
      sortOrder: 1,
    },
    {
      id: "p-be8",
      code: "BE-008",
      name: "12 onzas",
      categoryCode: "BE",
      price: 13,
      isvRate: 0.15,
      active: true,
      sortOrder: 8,
    },
  ]);
  await db.shifts.put(turno);
});

async function pantalla() {
  render(<SaleScreen cashier={cajero} shift={turno} />);
  await screen.findAllByRole("tab");
}

async function abrirCategoria(nombre: string) {
  fireEvent.click(screen.getByRole("tab", { name: nombre }));
}

async function agregarPedido() {
  await abrirCategoria("Pollo en piezas");
  const pz = await screen.findByRole("button", { name: /4 piezas de pollo/ });
  fireEvent.click(pz);
  fireEvent.click(pz);
  await abrirCategoria("Bebidas");
  fireEvent.click(await screen.findByRole("button", { name: /12 onzas/ }));
}

function teclear(monto: string) {
  const dialogo = screen.getByRole("dialog", { name: "Cobro" });
  for (const d of monto) {
    fireEvent.click(within(dialogo).getByRole("button", { name: d === "." ? "Punto" : d }));
  }
}

describe("pantalla de venta", () => {
  it("muestra las 6 categorías en orden y botones de producto de 72 px", async () => {
    await pantalla();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(
      CATEGORIAS.map(([, n]) => n),
    );
    await abrirCategoria("Pollo en piezas");
    const boton = await screen.findByRole("button", { name: /4 piezas de pollo/ });
    expect(boton.textContent).toContain("L 120.00");
    expect(boton.className).toContain("min-h-18");
    expect(boton.className).toContain("min-w-18");
  });

  it("2× PZ-001 + 1× BE-008 = L 253.00 con ISV L 33.00; Cobrar exige tipo de pedido", async () => {
    await pantalla();
    await agregarPedido();
    expect(screen.getByLabelText("Total").textContent).toBe("L 253.00");
    expect(screen.getByLabelText("ISV incluido").textContent).toContain("L 33.00");
    const cobrar = screen.getByRole("button", { name: "Cobrar" }) as HTMLButtonElement;
    expect(cobrar.disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Comer aquí" }));
    expect(cobrar.disabled).toBe(false);
  });

  it("efectivo L 300.00 → cambio L 47.00, recibo R-00000001 y 1 evento venta", async () => {
    await pantalla();
    await agregarPedido();
    fireEvent.click(screen.getByRole("radio", { name: "Para llevar" }));
    fireEvent.click(screen.getByRole("button", { name: "Cobrar" }));
    teclear("300");
    expect(screen.getByLabelText("Cambio").textContent).toContain("L 47.00");
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByText("Recibo R-00000001 registrado")).toBeTruthy();
    const ventas = await db.sales.toArray();
    expect(ventas.map((v) => [v.receiptCode, v.total, v.orderType])).toEqual([
      ["R-00000001", 253, "para_llevar"],
    ]);
    const eventos = await db.outbox.toArray();
    expect(eventos.map((e) => e.type)).toEqual(["venta"]);
    expect(eventos[0]?.payload).toMatchObject({ receipt_number: 1, total: 253 });
  });

  it("mixto L 200.00 + L 53.00 sin referencia deja Confirmar deshabilitado", async () => {
    await pantalla();
    await agregarPedido();
    fireEvent.click(screen.getByRole("radio", { name: "Comer aquí" }));
    fireEvent.click(screen.getByRole("button", { name: "Cobrar" }));
    fireEvent.click(screen.getByRole("button", { name: "Mixto" }));
    teclear("200");
    const confirmar = screen.getByRole("button", { name: "Confirmar" }) as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Referencia de la transferencia"), {
      target: { value: "BAC-12345" },
    });
    await waitFor(() => expect(confirmar.disabled).toBe(false));
  });
});

describe("registerSale concurrente", () => {
  it("dos ventas simultáneas → R-00000001 y R-00000002, 2 eventos consecutivos, sin red", async () => {
    const espia = vi.spyOn(globalThis, "fetch");
    const cart = [
      {
        productId: "p-pz1",
        code: "PZ-001",
        name: "4 piezas de pollo",
        unitPrice: 120,
        isvRate: 0.15,
        qty: 1,
      },
    ];
    const pagos = [{ method: "efectivo" as const, amount: 120, cashReceived: 120 }];
    const ventas = await Promise.all([
      registerSale({
        cart,
        orderType: "comer_aqui",
        payments: pagos,
        cashier: cajero,
        shift: turno,
      }),
      registerSale({
        cart,
        orderType: "comer_aqui",
        payments: pagos,
        cashier: cajero,
        shift: turno,
      }),
    ]);
    expect(ventas.map((v) => v.receiptCode).sort()).toEqual(["R-00000001", "R-00000002"]);
    const eventos = await db.outbox.orderBy("clientSeq").toArray();
    expect(eventos.filter((e) => e.type === "venta")).toHaveLength(2);
    expect(eventos.map((e) => e.clientSeq)).toEqual([1, 2]);
    expect(espia).not.toHaveBeenCalled();
  });
});
