import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "@/lib/backend";
import { BackendError, toLocalHN } from "@/lib/utils";
import { db } from "@/pos/db";
import { buildEmergencyExport } from "@/pos/emergency-export";
import { enqueueEvent } from "@/pos/outbox";
import { retryDelaySeconds, type SyncState, startSync, syncOnce } from "@/pos/sync";
import { SyncIndicator } from "@/pos/SyncIndicator";

type Enviado = { client_seq: number };

// Transporte falso: registra cada lote y responde según `responder`.
function transporte(responder: (lote: Enviado[]) => unknown) {
  const lotes: number[][] = [];
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    if (fn !== "pos_push_events") throw new Error(`rpc inesperada ${fn}`);
    const lote = args?.p_events as Enviado[];
    lotes.push(lote.map((e) => e.client_seq));
    return responder(lote);
  });
  const backend = { rpc } as unknown as Backend;
  return { backend, rpc, lotes };
}

const todos = (estado: string) => (lote: Enviado[]) => ({
  resultados: lote.map((e) => ({ client_seq: e.client_seq, estado })),
});

async function encolar(n: number) {
  for (let i = 0; i < n; i++) {
    await enqueueEvent("pin_bloqueado", "s-1", { blocked_staff_id: "s-1" });
  }
}

async function estado(): Promise<SyncState> {
  return (await db.meta.get("syncState"))?.value as SyncState;
}

function vaciar(): Promise<void> {
  return new Promise((r) => setImmediate(r));
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("syncOnce", () => {
  it("50 pendientes → 2 lotes de 25 en orden y 0 pendientes", async () => {
    await encolar(50);
    const t = transporte(todos("aplicado"));
    const s = await syncOnce(t.backend);
    expect(t.lotes).toHaveLength(2);
    expect(t.lotes[0]).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(t.lotes[1]).toEqual(Array.from({ length: 25 }, (_, i) => i + 26));
    expect(s.pendientes).toBe(0);
    expect(s.estado).toBe("sincronizado");
  });

  it("duplicado se confirma sin crear filas nuevas", async () => {
    await encolar(3);
    const s = await syncOnce(transporte(todos("duplicado")).backend);
    expect(s.pendientes).toBe(0);
    expect(await db.outbox.count()).toBe(3);
    expect((await db.outbox.toArray()).map((e) => e.status)).toEqual([
      "duplicado",
      "duplicado",
      "duplicado",
    ]);
  });

  it("RED conserva pendientes, estado sin_conexion y reintentos 2, 4, 8 … 300 s", async () => {
    await encolar(2);
    const t = transporte(() => {
      throw new BackendError("RED", "Failed to fetch");
    });
    const esperados = [2, 4, 8];
    for (const seg of esperados) {
      const s = await syncOnce(t.backend);
      expect(s.estado).toBe("sin_conexion");
      expect(s.pendientes).toBe(2);
      expect(s.proximoIntentoSegundos).toBe(seg);
    }
    expect((await db.outbox.toArray()).every((e) => e.status === "pendiente")).toBe(true);
    expect(retryDelaySeconds(8)).toBe(256);
    expect(retryDelaySeconds(9)).toBe(300);
    expect(retryDelaySeconds(20)).toBe(300);
  });

  it("rechazado → estado error con 1 rechazado y su mensaje", async () => {
    await encolar(2);
    const t = transporte((lote) => ({
      resultados: lote.map((e) =>
        e.client_seq === 2
          ? { client_seq: 2, estado: "rechazado", error: "TOTAL_INVALIDO: no cuadra" }
          : { client_seq: e.client_seq, estado: "aplicado" },
      ),
    }));
    const s = await syncOnce(t.backend);
    expect(s.estado).toBe("error");
    expect(s.rechazados).toBe(1);
    expect((await db.outbox.get(2))?.lastError).toBe("TOTAL_INVALIDO: no cuadra");
  });
});

describe("startSync programa los reintentos", () => {
  it("sin red reintenta a los 2 s y luego a los 4 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    await encolar(1);
    const t = transporte(() => {
      throw new BackendError("RED", "Failed to fetch");
    });
    const parar = startSync(t.backend);
    for (let i = 0; i < 50 && t.rpc.mock.calls.length < 1; i++) await vaciar();
    expect(t.rpc).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++) await vaciar();

    await vi.advanceTimersByTimeAsync(1999);
    expect(t.rpc).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    for (let i = 0; i < 50 && t.rpc.mock.calls.length < 2; i++) await vaciar();
    expect(t.rpc).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 20; i++) await vaciar();

    await vi.advanceTimersByTimeAsync(3999);
    expect(t.rpc).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    for (let i = 0; i < 50 && t.rpc.mock.calls.length < 3; i++) await vaciar();
    expect(t.rpc).toHaveBeenCalledTimes(3);
    parar();
  });
});

describe("respaldo e indicador", () => {
  it("la exportación de emergencia incluye outbox, sales, shifts y meta", async () => {
    await encolar(1);
    const datos = await buildEmergencyExport();
    expect(Object.keys(datos).sort()).toEqual([
      "exportado_en",
      "meta",
      "outbox",
      "sales",
      "shifts",
    ]);
    expect(datos.outbox).toHaveLength(1);
  });

  it("Sincronizado muestra 0 pendientes y la hora de la última sincronización", async () => {
    await encolar(1);
    await syncOnce(transporte(todos("aplicado")).backend);
    const s = await estado();
    render(<SyncIndicator onRetry={() => {}} />);
    const insignia = await screen.findByText(/Sincronizado.*Última sincronización/);
    expect(insignia.textContent).toContain("0 pendientes");
    expect(insignia.textContent).toContain(
      `Última sincronización ${toLocalHN(s.ultimaSincronizacion ?? "").hora}`,
    );
  });
});
