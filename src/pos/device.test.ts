import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import type { Backend } from "@/lib/backend";
import { getBackend, queryClient, resetBackendForTests } from "@/lib/backend";
import { BackendError } from "@/lib/utils";
import { db, getMeta, setMeta } from "@/pos/db";
import { pairDevice, pullSnapshot, type Snapshot } from "@/pos/device";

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

function snapshot(version: number, lastReceipt: number): Snapshot {
  return {
    version,
    unchanged: false,
    device: { id: "dev-1", label: "Caja 1", last_receipt_number: lastReceipt, last_client_seq: 30 },
    categories: [{ code: "PZ", name: "Pollo en piezas", sort_order: 3 }],
    products: [
      {
        id: "p-1",
        code: "PZ-001",
        name: "4 piezas de pollo",
        category_code: "PZ",
        price: "120.00",
        isv_rate: "0.15",
        active: true,
        sort_order: 1,
      },
    ],
    staff: [
      {
        id: "s-1",
        display_name: "Ana",
        role: "cajero",
        pin_salt: "0".repeat(32),
        pin_hash: "a".repeat(64),
        pin_iterations: 210000,
      },
    ],
    settings: { cash_diff_threshold: 50 },
  };
}

beforeEach(async () => {
  resetBackendForTests();
  queryClient.clear();
  vi.resetAllMocks();
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe("pairDevice", () => {
  it("inicia sesión anónima, reclama con el código en mayúsculas y guarda deviceId", async () => {
    fake.signInAnonymously.mockResolvedValue({ userId: "u", aal: "aal1", isAnonymous: true });
    fake.rpc.mockImplementation(async (fn: string) => {
      if (fn === "pos_claim_device") return { device_id: "dev-1", label: "Caja 1" };
      return snapshot(1, 0);
    });
    await pairDevice(getBackend("pos"), "abcd2345", "Caja 1");
    expect(fake.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(fake.rpc).toHaveBeenNthCalledWith(1, "pos_claim_device", {
      p_code: "ABCD2345",
      p_label: "Caja 1",
    });
    expect(fake.signInAnonymously.mock.invocationCallOrder[0]).toBeLessThan(
      fake.rpc.mock.invocationCallOrder[0] ?? 0,
    );
    expect(await getMeta("deviceId")).toBe("dev-1");
  });

  it("con CODIGO_INVALIDO no guarda deviceId", async () => {
    fake.signInAnonymously.mockResolvedValue({ userId: "u", aal: "aal1", isAnonymous: true });
    fake.rpc.mockRejectedValue(new BackendError("CODIGO_INVALIDO", "CODIGO_INVALIDO: x"));
    await expect(pairDevice(getBackend("pos"), "abcd2345", "Caja 1")).rejects.toThrow(
      "CODIGO_INVALIDO",
    );
    expect(await getMeta("deviceId")).toBeUndefined();
  });
});

describe("pantalla de emparejamiento", () => {
  it("sin emparejar muestra el encabezado y, con CODIGO_INVALIDO, el mensaje", async () => {
    fake.signInAnonymously.mockResolvedValue({ userId: "u", aal: "aal1", isAnonymous: true });
    fake.rpc.mockRejectedValue(new BackendError("CODIGO_INVALIDO", "CODIGO_INVALIDO: x"));
    render(createElement(MemoryRouter, { initialEntries: ["/pos"] }, createElement(App)));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Caja — Emparejar esta caja" }),
    ).toBeTruthy();
    const campo = screen.getByLabelText("Código de emparejamiento") as HTMLInputElement;
    expect(campo.maxLength).toBe(8);
    fireEvent.change(campo, { target: { value: "abcd2345" } });
    fireEvent.click(screen.getByRole("button", { name: "Emparejar" }));
    expect(await screen.findByText("Código inválido o vencido")).toBeTruthy();
    expect(await getMeta("deviceId")).toBeUndefined();
  });
});

describe("pullSnapshot", () => {
  it("la versión 7 reemplaza las tablas y fija el contador de recibos en el mayor", async () => {
    await db.products.put({
      id: "viejo",
      code: "BE-001",
      name: "x",
      categoryCode: "BE",
      price: 1,
      isvRate: 0.15,
      active: true,
      sortOrder: 1,
    });
    await setMeta("lastReceiptNumber", 15);
    fake.rpc.mockResolvedValue(snapshot(7, 120));
    await pullSnapshot(getBackend("pos"));
    expect(await db.products.toArray()).toHaveLength(1);
    expect((await db.products.get("p-1"))?.price).toBe(120);
    expect(await db.categories.count()).toBe(1);
    expect(await db.staff.count()).toBe(1);
    expect((await db.settings.get("cash_diff_threshold"))?.value).toBe(50);
    expect(await getMeta("snapshotVersion")).toBe(7);
    expect(await getMeta("lastReceiptNumber")).toBe(120);

    await setMeta("lastReceiptNumber", 200);
    await setMeta("snapshotVersion", 0);
    fake.rpc.mockResolvedValue(snapshot(8, 120));
    await pullSnapshot(getBackend("pos"));
    expect(await getMeta("lastReceiptNumber")).toBe(200);
  });

  it("unchanged: true no escribe nada", async () => {
    await setMeta("snapshotVersion", 7);
    await db.products.put({
      id: "local",
      code: "BE-001",
      name: "x",
      categoryCode: "BE",
      price: 1,
      isvRate: 0.15,
      active: true,
      sortOrder: 1,
    });
    fake.rpc.mockResolvedValue({
      version: 7,
      unchanged: true,
      device: { id: "dev-1", label: "Caja 1", last_receipt_number: 999, last_client_seq: 999 },
    });
    await pullSnapshot(getBackend("pos"));
    expect(fake.rpc).toHaveBeenCalledWith("pos_pull_snapshot", { p_since: 7 });
    expect(await db.products.toArray()).toHaveLength(1);
    expect(await getMeta("lastReceiptNumber")).toBeUndefined();
  });
});
