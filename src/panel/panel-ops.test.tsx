import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import type { Backend } from "@/lib/backend";
import { queryClient, resetBackendForTests } from "@/lib/backend";

const fake = {
  rpc: vi.fn(),
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  listTotpFactors: vi.fn(),
  enrollTotp: vi.fn(),
  verifyTotp: vi.fn(),
  uploadReceiptPhoto: vi.fn(),
} satisfies Record<keyof Backend, ReturnType<typeof vi.fn>>;

vi.mock("@/lib/backend-impl", () => ({ createBackendImpl: () => fake }));

const STOCK = [
  {
    code: "POLLO-ENTERO",
    name: "Pollo entero",
    kind: "pollo_entero",
    qty: 10,
    min_stock: 0,
    avg_cost: 227.5,
  },
  { code: "ALA", name: "Ala", kind: "pieza", qty: 4, min_stock: 0, avg_cost: 28.4 },
];

function preparar() {
  fake.getSession.mockResolvedValue({ userId: "u-1", aal: "aal2", isAnonymous: false });
  fake.rpc.mockImplementation(async (fn: string, args?: Record<string, unknown>) => {
    if (fn === "panel_whoami")
      return { staff_id: "s-sup", display_name: "Socio Encargado", role: "supervisor" };
    if (fn === "panel_list") {
      if (args?.p_kind === "stock") return STOCK;
      if (args?.p_kind === "productos")
        return [
          {
            code: "CP-004",
            name: "Hamburguesa sola",
            price: 70,
            active: true,
            category_code: "CP",
          },
        ];
      if (args?.p_kind === "recetas")
        return [{ product_code: "CP-004", item_code: "PAN-HAMB", qty: 1 }];
      if (args?.p_kind === "staff" || args?.p_kind === "dispositivos") return [];
      return [];
    }
    if (fn === "create_pairing_code")
      return { code: "ABCD2345", expires_at: "2026-11-22T16:15:00Z" };
    return null;
  });
}

function abrir(ruta: string) {
  render(
    <MemoryRouter initialEntries={[ruta]}>
      <App />
    </MemoryRouter>,
  );
}

function llamadas(fn: string) {
  return fake.rpc.mock.calls.filter((c) => c[0] === fn);
}

beforeEach(() => {
  resetBackendForTests();
  queryClient.clear();
  vi.resetAllMocks();
  preparar();
});

describe("inventario", () => {
  it("compra de pollo sin libras muestra el mensaje y no llama register_purchase", async () => {
    abrir("/panel/inventario");
    const form = await screen.findByRole("region", { name: "Registrar compra" });
    fireEvent.change(within(form).getByLabelText("Cantidad"), { target: { value: "10" } });
    fireEvent.change(within(form).getByLabelText("Costo total (L)"), { target: { value: "2275" } });
    fireEvent.change(within(form).getByLabelText("Proveedor"), {
      target: { value: "Avícola del Valle" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Registrar compra" }));
    expect(
      await within(form).findByText("Las libras son obligatorias para pollo entero"),
    ).toBeTruthy();
    expect(llamadas("register_purchase")).toHaveLength(0);
  });

  it("compra válida llama register_purchase con sus parámetros", async () => {
    abrir("/panel/inventario");
    const form = await screen.findByRole("region", { name: "Registrar compra" });
    fireEvent.change(within(form).getByLabelText("Cantidad"), { target: { value: "10" } });
    fireEvent.change(within(form).getByLabelText("Costo total (L)"), { target: { value: "2275" } });
    fireEvent.change(within(form).getByLabelText("Proveedor"), {
      target: { value: "Avícola del Valle" },
    });
    fireEvent.change(within(form).getByLabelText("Libras"), { target: { value: "45.5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Registrar compra" }));
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith(
        "register_purchase",
        expect.objectContaining({
          p_item_code: "POLLO-ENTERO",
          p_qty: 10,
          p_total_cost: 2275,
          p_pounds: 45.5,
          p_supplier: "Avícola del Valle",
        }),
      ),
    );
  });

  it("corte de 3 pollos propone 6 de cada pieza y envía el desglose editado", async () => {
    abrir("/panel/inventario");
    const form = await screen.findByRole("region", { name: "Corte" });
    fireEvent.change(within(form).getByLabelText("Pollos a cortar"), { target: { value: "3" } });
    for (const p of ["ALA", "PIERNA", "MUSLO", "PECHUGA"]) {
      expect((within(form).getByLabelText(`Piezas ${p}`) as HTMLInputElement).value).toBe("6");
    }
    fireEvent.change(within(form).getByLabelText("Piezas PECHUGA"), { target: { value: "5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Registrar corte" }));
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith("register_cut", {
        p_chickens: 3,
        p_pieces: { ALA: 6, PIERNA: 6, MUSLO: 6, PECHUGA: 5 },
      }),
    );
  });

  it("una receta sin líneas válidas se rechaza; con líneas llama upsert_recipe", async () => {
    abrir("/panel/inventario");
    const form = await screen.findByRole("region", { name: "Recetas" });
    await waitFor(() => expect(within(form).getAllByRole("option").length).toBeGreaterThan(1));
    fireEvent.change(within(form).getByLabelText("Producto"), { target: { value: "CP-004" } });
    fireEvent.change(within(form).getByLabelText("Cantidad de la línea 1"), {
      target: { value: "0" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Guardar receta" }));
    expect(await within(form).findByText("La receta necesita al menos una línea")).toBeTruthy();
    expect(llamadas("upsert_recipe")).toHaveLength(0);

    fireEvent.change(within(form).getByLabelText("Cantidad de la línea 1"), {
      target: { value: "1" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Agregar línea" }));
    fireEvent.change(within(form).getByLabelText("Ítem de la línea 2"), {
      target: { value: "carne-hamb" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Guardar receta" }));
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith("upsert_recipe", {
        p_product_code: "CP-004",
        p_lines: [
          { item_code: "PAN-HAMB", qty: 1 },
          { item_code: "CARNE-HAMB", qty: 1 },
        ],
      }),
    );
  });
});

describe("administración", () => {
  it("crear cajero con PIN 4821 envía sal y hash, nunca el PIN", async () => {
    abrir("/panel/administracion");
    const form = await screen.findByRole("region", { name: "Personal" });
    fireEvent.change(within(form).getByLabelText("Nombre"), { target: { value: "Ana" } });
    fireEvent.change(within(form).getByLabelText("PIN de 4 dígitos"), {
      target: { value: "4821" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Guardar personal" }));
    await waitFor(() => expect(llamadas("upsert_staff")).toHaveLength(1), { timeout: 10_000 });
    const args = llamadas("upsert_staff")[0]?.[1] as Record<string, unknown>;
    expect(args.p_pin_salt).toMatch(/^[0-9a-f]{32}$/);
    expect(args.p_pin_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(args)).not.toContain("4821");
  });

  it("generar código de emparejamiento muestra el código y que vence en 15 minutos", async () => {
    abrir("/panel/administracion");
    const seccion = await screen.findByRole("region", { name: "Cajas" });
    fireEvent.click(
      within(seccion).getByRole("button", { name: "Generar código de emparejamiento" }),
    );
    const aviso = await within(seccion).findByText(/vence en 15 minutos/);
    expect(aviso.textContent).toContain("ABCD2345");
  });
});
