import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashPin } from "@/lib/pin";
import { CashierLogin } from "@/pos/CashierLogin";
import { db, type StaffRow } from "@/pos/db";
import { enqueueEvent } from "@/pos/outbox";

const SAL = "0123456789abcdef0123456789abcdef";
const ITER_RAPIDAS = 1000; // los cajeros de prueba usan pocas iteraciones para que la prueba sea rápida

async function cajero(id: string, nombre: string, pin: string): Promise<StaffRow> {
  const s: StaffRow = {
    id,
    displayName: nombre,
    role: "cajero",
    pinSalt: SAL,
    pinHash: await hashPin(pin, SAL, ITER_RAPIDAS),
    pinIterations: ITER_RAPIDAS,
  };
  await db.staff.put(s);
  return s;
}

function teclear(pin: string) {
  for (const d of pin) {
    fireEvent.click(screen.getByRole("button", { name: d }));
  }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe("hashPin", () => {
  it("es determinista con 210000 iteraciones y distingue PIN distintos", async () => {
    const a = await hashPin("1234", SAL, 210000);
    const b = await hashPin("1234", SAL, 210000);
    const c = await hashPin("1235", SAL, 210000);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });
});

describe("selector de cajero", () => {
  it("muestra un botón por cajero y con el PIN correcto llama onLogin", async () => {
    const ana = await cajero("s-ana", "Ana", "1234");
    await cajero("s-beto", "Beto", "9999");
    const onLogin = vi.fn();
    render(<CashierLogin onLogin={onLogin} />);
    expect(await screen.findByRole("button", { name: "Ana" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Beto" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ana" }));
    teclear("1234");
    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1));
    expect(onLogin.mock.calls[0]?.[0]).toMatchObject({ id: ana.id });
  });

  it("5 PIN incorrectos bloquean 30 s y encolan un evento pin_bloqueado", async () => {
    await cajero("s-ana", "Ana", "1234");
    const onLogin = vi.fn();
    render(<CashierLogin onLogin={onLogin} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ana" }));
    for (let i = 1; i <= 5; i++) {
      teclear("0000");
      const esperado = i < 5 ? "PIN incorrecto" : "Bloqueado 30 s";
      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(esperado));
    }
    expect(onLogin).not.toHaveBeenCalled();
    const eventos = await db.outbox.toArray();
    expect(eventos.filter((e) => e.type === "pin_bloqueado")).toHaveLength(1);
    expect(eventos[0]?.payload).toEqual({ blocked_staff_id: "s-ana" });
  });
});

describe("outbox", () => {
  it("3 eventos reciben clientSeq 1, 2, 3 y eventId distintos", async () => {
    for (let i = 0; i < 3; i++) {
      await enqueueEvent("pin_bloqueado", "s-ana", { blocked_staff_id: "s-ana" });
    }
    const filas = await db.outbox.orderBy("clientSeq").toArray();
    expect(filas.map((f) => f.clientSeq)).toEqual([1, 2, 3]);
    expect(new Set(filas.map((f) => f.eventId)).size).toBe(3);
    for (const f of filas) {
      expect(f.eventId).toMatch(/^[0-9a-f-]{36}$/);
      expect(f.status).toBe("pendiente");
    }
  });
});
