import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cashier,
  device,
  type DeviceFixture,
  openShiftEvent,
  panelUser,
  posEvent,
  type PosEvent,
  productId,
  saleEvent,
  supervisorStaff,
} from "./fixtures";
import { asRole, createTestDb } from "./harness";

type Resultado = { client_seq: number; estado: string; error?: string };

let db: PGlite;
let pz001: string;

beforeAll(async () => {
  db = await createTestDb();
  pz001 = await productId(db, "PZ-001");
});

async function push(caja: DeviceFixture, eventos: PosEvent[]): Promise<Resultado[]> {
  const r = await asRole(db, "authenticated", caja.claims, (tx) =>
    tx.query<{ j: { resultados: Resultado[] } }>("select public.pos_push_events($1::jsonb) as j", [
      JSON.stringify(eventos),
    ]),
  );
  return r.rows[0]?.j.resultados ?? [];
}

async function contar(sql: string, params: unknown[] = []): Promise<number> {
  const r = await db.query<{ n: number }>(`select (${sql})::int as n`, params);
  return r.rows[0]?.n ?? -1;
}

async function alertas(kind: string): Promise<Array<{ message: string }>> {
  const r = await db.query<{ message: string }>(
    "select message from alerts where kind = $1 order by id",
    [kind],
  );
  return r.rows;
}

// Escenario por prueba: caja nueva + cajero + supervisor + turno abierto (client_seq 1).
type Escenario = { caja: DeviceFixture; cajero: string; sup: string; turno: string };
let esc: Escenario;
let seq: number;

async function escenario(): Promise<Escenario> {
  const caja = await device(db);
  const cajero = await cashier(db, `Cajero ${caja.deviceId.slice(0, 4)}`);
  const sup = await supervisorStaff(db, `Sup ${caja.deviceId.slice(0, 4)}`);
  const turno = crypto.randomUUID();
  const r = await push(caja, [openShiftEvent(1, cajero, sup, turno)]);
  expect(r[0]?.estado).toBe("aplicado");
  return { caja, cajero, sup, turno };
}

function venta120(receipt: number, extra: Partial<Parameters<typeof saleEvent>[3]> = {}) {
  seq += 1;
  return saleEvent(seq, esc.cajero, esc.turno, {
    receipt,
    lines: [{ productId: pz001, qty: 1, unitPrice: 120 }],
    payments: [{ method: "efectivo", amount: 120, cash_received: 200 }],
    ...extra,
  });
}

describe("idempotencia del lote", () => {
  it("el mismo lote [turno_abierto, venta] dos veces crea 1 turno y 1 venta", async () => {
    const caja = await device(db);
    const cajero = await cashier(db, "Cajera Lote");
    const sup = await supervisorStaff(db, "Sup Lote");
    const turno = crypto.randomUUID();
    const saleId = crypto.randomUUID();
    const lote = [
      openShiftEvent(1, cajero, sup, turno),
      saleEvent(2, cajero, turno, {
        receipt: 1,
        saleId,
        lines: [{ productId: pz001, qty: 1, unitPrice: 120 }],
        payments: [{ method: "efectivo", amount: 120, cash_received: 120 }],
      }),
    ];
    const r1 = await push(caja, lote);
    const r2 = await push(caja, lote);
    expect(r1.map((x) => x.estado)).toEqual(["aplicado", "aplicado"]);
    expect(r2.map((x) => x.estado)).toEqual(["duplicado", "duplicado"]);
    expect(await contar("select count(*) from shifts where device_id = $1", [caja.deviceId])).toBe(
      1,
    );
    expect(await contar("select count(*) from sales where device_id = $1", [caja.deviceId])).toBe(
      1,
    );
    expect(
      await contar("select count(*) from pos_events where device_id = $1", [caja.deviceId]),
    ).toBe(2);
    const l = await db.query<{ base: string; isv: string }>(
      "select line_base::text as base, line_isv::text as isv from sale_lines where sale_id = $1",
      [saleId],
    );
    expect(l.rows).toEqual([{ base: "104.35", isv: "15.65" }]);
  });
});

describe("ventas inválidas", () => {
  beforeEach(async () => {
    esc = await escenario();
    seq = 1;
  });

  const casos: Array<[string, Partial<Parameters<typeof saleEvent>[3]>]> = [
    ["TOTAL_INVALIDO", { total: 999 }],
    ["VENTA_VACIA", { lines: [], total: 120 }],
  ];
  it.each(casos)(
    "%s: rechazada, sin venta y con alerta evento_rechazado",
    async (codigo, extra) => {
      const antesAlertas = (await alertas("evento_rechazado")).length;
      const r = await push(esc.caja, [venta120(1, extra)]);
      expect(r[0]?.estado).toBe("rechazado");
      expect(r[0]?.error?.startsWith(codigo)).toBe(true);
      expect(
        await contar("select count(*) from sales where device_id = $1", [esc.caja.deviceId]),
      ).toBe(0);
      expect((await alertas("evento_rechazado")).length).toBe(antesAlertas + 1);
    },
  );

  it("venta sin turno abierto → TURNO_NO_ABIERTO", async () => {
    const caja = await device(db);
    const cajero = await cashier(db, "Cajero Sin Turno");
    const r = await push(caja, [
      saleEvent(1, cajero, crypto.randomUUID(), {
        receipt: 1,
        lines: [{ productId: pz001, qty: 1, unitPrice: 120 }],
        payments: [{ method: "efectivo", amount: 120, cash_received: 120 }],
      }),
    ]);
    expect(r[0]?.error?.startsWith("TURNO_NO_ABIERTO")).toBe(true);
  });

  it("turno aprobado por el mismo cajero → SEGREGACION", async () => {
    const caja = await device(db);
    const cajero = await cashier(db, "Cajero Solo");
    const r = await push(caja, [openShiftEvent(1, cajero, cajero, crypto.randomUUID())]);
    expect(r[0]?.error?.startsWith("SEGREGACION")).toBe(true);
  });
});

describe("alertas de control", () => {
  beforeEach(async () => {
    esc = await escenario();
    seq = 1;
  });

  it("recibo 5 tras el 1 → aplicado con alerta hueco_numeracion", async () => {
    await push(esc.caja, [venta120(1)]);
    const r = await push(esc.caja, [venta120(5)]);
    expect(r[0]?.estado).toBe("aplicado");
    const a = await alertas("hueco_numeracion");
    expect(a.some((x) => x.message.includes("Faltan recibos R-00000002 a R-00000004"))).toBe(true);
  });

  it("precio distinto del catálogo → alerta precio_distinto", async () => {
    const antes = (await alertas("precio_distinto")).length;
    const r = await push(esc.caja, [
      venta120(1, {
        lines: [{ productId: pz001, qty: 1, unitPrice: 100 }],
        payments: [{ method: "efectivo", amount: 100, cash_received: 100 }],
      }),
    ]);
    expect(r[0]?.estado).toBe("aplicado");
    expect((await alertas("precio_distinto")).length).toBe(antes + 1);
  });

  it("turno_cerrado con L 51.00 menos que lo esperado → diferencia_caja", async () => {
    const antes = (await alertas("diferencia_caja")).length;
    // Esperado = fondo L 500.00 (sin ventas). Contado L 449.00 → diferencia −51.00.
    seq += 1;
    const r = await push(esc.caja, [
      posEvent(seq, "turno_cerrado", esc.cajero, {
        shift_id: esc.turno,
        closing_count: { "200": 2, "20": 2, "5": 1, "2": 2 },
      }),
    ]);
    expect(r[0]?.estado).toBe("aplicado");
    expect((await alertas("diferencia_caja")).length).toBe(antes + 1);
  });

  it("gaveta_abierta y reimpresion → 1 alerta cada una", async () => {
    const saleId = crypto.randomUUID();
    await push(esc.caja, [venta120(1, { saleId })]);
    const antesG = (await alertas("apertura_sin_venta")).length;
    const antesR = (await alertas("reimpresion")).length;
    const r = await push(esc.caja, [
      posEvent(seq + 1, "gaveta_abierta", esc.cajero, {
        opening_id: crypto.randomUUID(),
        shift_id: esc.turno,
        reason: "Cambio de billete",
      }),
      posEvent(seq + 2, "reimpresion", esc.cajero, {
        reprint_id: crypto.randomUUID(),
        sale_id: saleId,
      }),
    ]);
    expect(r.map((x) => x.estado)).toEqual(["aplicado", "aplicado"]);
    expect((await alertas("apertura_sin_venta")).length).toBe(antesG + 1);
    expect((await alertas("reimpresion")).length).toBe(antesR + 1);
  });
});

describe("anulaciones", () => {
  beforeEach(async () => {
    esc = await escenario();
    seq = 1;
  });

  async function estadoVenta(id: string): Promise<string | undefined> {
    const r = await db.query<{ status: string }>("select status from sales where id = $1", [id]);
    return r.rows[0]?.status;
  }

  it("aprobada por quien la pide → SEGREGACION", async () => {
    const saleId = crypto.randomUUID();
    await push(esc.caja, [venta120(1, { saleId })]);
    const r = await push(esc.caja, [
      posEvent(seq + 1, "anulacion_solicitada", esc.cajero, {
        void_id: crypto.randomUUID(),
        sale_id: saleId,
        reason: "Cliente cambió de pedido",
        approved_by: esc.cajero,
      }),
    ]);
    expect(r[0]?.error?.startsWith("SEGREGACION")).toBe(true);
  });

  it("sin approved_by queda pendiente; otro supervisor la anula; el mismo staff no", async () => {
    const saleId = crypto.randomUUID();
    const voidId = crypto.randomUUID();
    await push(esc.caja, [venta120(1, { saleId })]);
    const r = await push(esc.caja, [
      posEvent(seq + 1, "anulacion_solicitada", esc.cajero, {
        void_id: voidId,
        sale_id: saleId,
        reason: "Cliente cambió de pedido",
      }),
    ]);
    expect(r[0]?.estado).toBe("aplicado");
    expect(await estadoVenta(saleId)).toBe("anulacion_pendiente");

    // Un supervisor de panel cuyo staff es el mismo que pidió la anulación → SEGREGACION.
    const mismo = await panelUser(db, "supervisor");
    await db.query("update void_requests set requested_by = $1 where id = $2", [
      mismo.staffId,
      voidId,
    ]);
    const f = await asRole(db, "authenticated", mismo.claims("aal2"), (tx) =>
      tx.query("select public.decide_void($1, true)", [voidId]),
    ).then(
      () => "",
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    expect(f.startsWith("SEGREGACION")).toBe(true);

    const otro = await panelUser(db, "supervisor");
    await asRole(db, "authenticated", otro.claims("aal2"), (tx) =>
      tx.query("select public.decide_void($1, true)", [voidId]),
    );
    expect(await estadoVenta(saleId)).toBe("anulada");
  });
});

describe("transferencias", () => {
  beforeEach(async () => {
    esc = await escenario();
    seq = 1;
  });

  async function ventaTransferencia(
    receipt: number,
  ): Promise<{ saleId: string; paymentId: string }> {
    const saleId = crypto.randomUUID();
    const paymentId = crypto.randomUUID();
    const r = await push(esc.caja, [
      venta120(receipt, {
        saleId,
        payments: [
          {
            payment_id: paymentId,
            method: "transferencia",
            amount: 120,
            transfer_reference: "BAC-12345",
          },
        ],
      }),
    ]);
    expect(r[0]?.estado).toBe("aplicado");
    return { saleId, paymentId };
  }

  async function estado(id: string): Promise<string | undefined> {
    const r = await db.query<{ status: string }>("select status from sales where id = $1", [id]);
    return r.rows[0]?.status;
  }

  it("pendiente → confirm_transfer → pagada", async () => {
    const v = await ventaTransferencia(1);
    expect(await estado(v.saleId)).toBe("pago_pendiente");
    const sup = await panelUser(db, "supervisor");
    await asRole(db, "authenticated", sup.claims("aal2"), (tx) =>
      tx.query("select public.confirm_transfer($1)", [v.paymentId]),
    );
    expect(await estado(v.saleId)).toBe("pagada");
  });

  it("reject_transfer → cobro_fallido + alerta transferencia_rechazada", async () => {
    const antes = (await alertas("transferencia_rechazada")).length;
    const v = await ventaTransferencia(1);
    const sup = await panelUser(db, "supervisor");
    await asRole(db, "authenticated", sup.claims("aal2"), (tx) =>
      tx.query("select public.reject_transfer($1, $2)", [v.paymentId, "No llegó a la cuenta"]),
    );
    expect(await estado(v.saleId)).toBe("cobro_fallido");
    expect((await alertas("transferencia_rechazada")).length).toBe(antes + 1);
  });
});
