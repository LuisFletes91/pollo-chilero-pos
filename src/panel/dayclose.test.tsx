import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import type { Backend } from "@/lib/backend";
import { queryClient, resetBackendForTests } from "@/lib/backend";
import { toCsv } from "@/lib/csv";
import { BackendError } from "@/lib/utils";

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

const Z = {
  fecha: "2026-11-22",
  recibos: { primero: "R-00000001", ultimo: "R-00000003", cantidad: 3 },
  ventas_total: 329,
  ventas_por_forma_pago: { efectivo: 329 },
  isv_incluido: { isv_15: 42.91 },
  anulaciones: { cantidad: 1, monto: 25 },
  efectivo: { esperado: 829, contado: 829, diferencia: 0 },
  merma: [],
};

let cierre: {
  status: string;
  efectivo: boolean;
  inventario: boolean;
  ingreso: boolean;
  z_report: null;
};
let intentosFirma = 0;

beforeEach(() => {
  resetBackendForTests();
  queryClient.clear();
  vi.resetAllMocks();
  cierre = {
    status: "en_progreso",
    efectivo: false,
    inventario: false,
    ingreso: false,
    z_report: null,
  };
  intentosFirma = 0;
  fake.getSession.mockResolvedValue({ userId: "u", aal: "aal2", isAnonymous: false });
  fake.rpc.mockImplementation(async (fn: string, args?: Record<string, unknown>) => {
    if (fn === "panel_whoami")
      return { staff_id: "s", display_name: "Socio Encargado", role: "supervisor" };
    if (fn === "panel_list") {
      if (args?.p_kind === "cierre") return { ...cierre };
      if (args?.p_kind === "stock") return [{ code: "ALA", name: "Ala", kind: "pieza" }];
      return [];
    }
    if (fn === "day_close_cash_count") cierre.efectivo = true;
    if (fn === "day_close_inventory_count") cierre.inventario = true;
    if (fn === "day_close_deposit") cierre.ingreso = true;
    if (fn === "my_pin_params") return { pin_salt: "0".repeat(32), pin_iterations: 1000 };
    if (fn === "day_close_finalize") {
      intentosFirma += 1;
      if (intentosFirma === 1)
        throw new BackendError("JUSTIFICACION_REQUERIDA", "JUSTIFICACION_REQUERIDA: x");
      return Z;
    }
    return null;
  });
});

function siguiente() {
  return screen.getByRole("button", { name: "Siguiente" }) as HTMLButtonElement;
}

describe("asistente de cierre del día", () => {
  it("5 pasos en orden, ciego, con justificación y Z sin edición", async () => {
    render(
      <MemoryRouter initialEntries={["/panel/cierre"]}>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Iniciar cierre" }));
    const pasos = await screen.findByRole("list", { name: "Pasos del cierre" });
    expect(
      within(pasos)
        .getAllByRole("listitem")
        .map((l) => l.textContent?.replace(/[✓\s]+$/, "")),
    ).toEqual(["1. Efectivo", "2. Inventario", "3. Transferencias", "4. Ingreso", "5. Firma"]);
    expect(siguiente().disabled).toBe(true);
    expect(screen.queryByText(/esperado/i)).toBeNull();
    expect(screen.queryByText("L 829.00")).toBeNull();

    fireEvent.change(screen.getByLabelText("Cantidad de L 500.00"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar conteo de efectivo" }));
    await waitFor(() => expect(siguiente().disabled).toBe(false));
    fireEvent.click(siguiente());

    expect(siguiente().disabled).toBe(true);
    fireEvent.change(await screen.findByLabelText("Conteo de ALA"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar conteo de inventario" }));
    await waitFor(() => expect(siguiente().disabled).toBe(false));
    fireEvent.click(siguiente());
    await waitFor(() => expect(siguiente().disabled).toBe(false));
    fireEvent.click(siguiente());

    expect(siguiente().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Monto entregado (L)"), { target: { value: "829" } });
    fireEvent.change(screen.getByLabelText("Quién recibe"), {
      target: { value: "Socio encargado" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar ingreso" }));
    await waitFor(() => expect(siguiente().disabled).toBe(false));
    fireEvent.click(siguiente());

    fireEvent.change(screen.getByLabelText("PIN del supervisor"), { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Firmar y cerrar el día" }));
    const justif = await screen.findByLabelText("Justificación de la diferencia");
    fireEvent.change(justif, { target: { value: "Faltante por cambio mal dado" } });
    fireEvent.click(screen.getByRole("button", { name: "Firmar y cerrar el día" }));
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith(
        "day_close_finalize",
        expect.objectContaining({ p_justification: "Faltante por cambio mal dado" }),
      ),
    );
    expect(await screen.findByText(/Reporte Z/)).toBeTruthy();
    expect(screen.getByText("Esperado: L 829.00")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Editar/ })).toBeNull();
  });
});

describe("CSV", () => {
  it("empieza con BOM y escapa comillas según RFC 4180", () => {
    const t = toCsv(
      [{ nombre: 'Pollo "chilero", 8 pzs' }],
      [{ key: "nombre", header: "Producto" }],
    );
    expect(t.startsWith("﻿")).toBe(true);
    expect(t).toContain('"Pollo ""chilero"", 8 pzs"');
    expect(t).toContain("Producto\r\n");
  });
});
