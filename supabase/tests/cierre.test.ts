import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  cashier,
  device,
  type DeviceFixture,
  openShiftEvent,
  panelUser,
  type PanelUser,
  PIN_PRUEBA,
  posEvent,
  type PosEvent,
  productId,
  saleEvent,
  supervisorStaff,
} from "./fixtures";
import { asRole, createTestDb, dbFailure } from "./harness";

type Resultado = { client_seq: number; estado: string; error?: string };

// Escenario secuencial: las pruebas comparten la BD y corren en orden.
const DIA1 = "2026-11-22";
const DIA2 = "2026-11-23";
const HORA1 = "2026-11-22T16:00:00.000Z";
const HORA2 = "2026-11-23T16:00:00.000Z";
const CONTEO1 = { "500": 1, "200": 1, "100": 1, "20": 1, "5": 1, "2": 2 };
const PIN_MAL = "f".repeat(64);

let db: PGlite;
let caja: DeviceFixture;
let cajero: string;
let supCaja: string;
let sup: PanelUser;
let socio: PanelUser;
let seq = 0;
const venta1 = crypto.randomUUID();
const venta3 = crypto.randomUUID();

async function push(eventos: PosEvent[]): Promise<Resultado[]> {
  const r = await asRole(db, "authenticated", caja.claims, (tx) =>
    tx.query<{ j: { resultados: Resultado[] } }>("select public.pos_push_events($1::jsonb) as j", [
      JSON.stringify(eventos),
    ]),
  );
  return r.rows[0]?.j.resultados ?? [];
}

function comoSup<T>(sql: string, params: unknown[] = []) {
  return asRole(db, "authenticated", sup.claims("aal2"), (tx) => tx.query<T>(sql, params));
}

function next(): number {
  seq += 1;
  return seq;
}

beforeAll(async () => {
  db = await createTestDb();
  caja = await device(db);
  cajero = await cashier(db, "Cajera Cierre");
  supCaja = await supervisorStaff(db, "Supervisor de Caja");
  sup = await panelUser(db, "supervisor", { pin: PIN_PRUEBA, name: "Socio Encargado" });
  socio = await panelUser(db, "socio");

  // Día 1: turno (L 500.00), CF-001 L 209.00, PZ-001 L 120.00, EX-001 L 25.00 anulada en caja, cierre de turno L 829.00.
  const turno = crypto.randomUUID();
  const cf001 = await productId(db, "CF-001");
  const pz001 = await productId(db, "PZ-001");
  const ex001 = await productId(db, "EX-001");
  const r = await push([
    openShiftEvent(next(), cajero, supCaja, turno, { "100": 3, "50": 4 }, HORA1),
    saleEvent(next(), cajero, turno, {
      receipt: 1,
      saleId: venta1,
      at: HORA1,
      lines: [{ productId: cf001, qty: 1, unitPrice: 209 }],
      payments: [{ method: "efectivo", amount: 209, cash_received: 300 }],
    }),
    saleEvent(next(), cajero, turno, {
      receipt: 2,
      at: HORA1,
      lines: [{ productId: pz001, qty: 1, unitPrice: 120 }],
      payments: [{ method: "efectivo", amount: 120, cash_received: 120 }],
    }),
    saleEvent(next(), cajero, turno, {
      receipt: 3,
      saleId: venta3,
      at: HORA1,
      lines: [{ productId: ex001, qty: 1, unitPrice: 25 }],
      payments: [{ method: "efectivo", amount: 25, cash_received: 25 }],
    }),
    posEvent(
      next(),
      "anulacion_solicitada",
      cajero,
      {
        void_id: crypto.randomUUID(),
        sale_id: venta3,
        reason: "Se marcó por error",
        approved_by: supCaja,
      },
      HORA1,
    ),
    posEvent(next(), "turno_cerrado", cajero, { shift_id: turno, closing_count: CONTEO1 }, HORA1),
  ]);
  expect(r.map((x) => x.estado)).toEqual(Array(6).fill("aplicado"));
});

describe("cierre del día (escenario en orden)", () => {
  it("el ingreso del dinero antes de contar → ORDEN_CIERRE", async () => {
    await comoSup("select public.day_close_start($1)", [DIA1]);
    const f = await dbFailure(
      comoSup("select public.day_close_deposit($1, 'entrega_socio', 829, 'Socio encargado')", [
        DIA1,
      ]),
    );
    expect(f.message.startsWith("ORDEN_CIERRE")).toBe(true);
  });

  it("conteo de efectivo, inventario e ingreso; luego un PIN distinto → PIN_INVALIDO", async () => {
    await comoSup("select public.day_close_cash_count($1, $2::jsonb)", [
      DIA1,
      JSON.stringify(CONTEO1),
    ]);
    await comoSup("select public.day_close_inventory_count($1, $2::jsonb)", [
      DIA1,
      JSON.stringify([{ item_code: "ALA", counted: 0 }]),
    ]);
    await comoSup("select public.day_close_deposit($1, 'entrega_socio', 829, 'Socio encargado')", [
      DIA1,
    ]);
    const f = await dbFailure(comoSup("select public.day_close_finalize($1, $2)", [DIA1, PIN_MAL]));
    expect(f.message.startsWith("PIN_INVALIDO")).toBe(true);
  });

  it("día 2 aislado: transferencia pendiente bloquea el ingreso; diferencia sin justificación bloquea el cierre", async () => {
    const turno2 = crypto.randomUUID();
    const pagoId = crypto.randomUUID();
    const pz001 = await productId(db, "PZ-001");
    const r = await push([
      openShiftEvent(next(), cajero, supCaja, turno2, { "100": 3, "50": 4 }, HORA2),
      saleEvent(next(), cajero, turno2, {
        receipt: 4,
        at: HORA2,
        lines: [{ productId: pz001, qty: 1, unitPrice: 120 }],
        payments: [
          {
            payment_id: pagoId,
            method: "transferencia",
            amount: 120,
            transfer_reference: "BAC-23001",
          },
        ],
      }),
      posEvent(
        next(),
        "turno_cerrado",
        cajero,
        { shift_id: turno2, closing_count: { "100": 3, "50": 4 } },
        HORA2,
      ),
    ]);
    expect(r.map((x) => x.estado)).toEqual(["aplicado", "aplicado", "aplicado"]);

    await comoSup("select public.day_close_start($1)", [DIA2]);
    await comoSup("select public.day_close_cash_count($1, $2::jsonb)", [
      DIA2,
      JSON.stringify({ "100": 3, "50": 4 }),
    ]);
    await comoSup("select public.day_close_inventory_count($1, $2::jsonb)", [
      DIA2,
      JSON.stringify([{ item_code: "ALA", counted: 0 }]),
    ]);
    const deposito = () =>
      comoSup("select public.day_close_deposit($1, 'entrega_socio', 500, 'Socio encargado')", [
        DIA2,
      ]);
    const f1 = await dbFailure(deposito());
    expect(f1.message.startsWith("TRANSFERENCIAS_PENDIENTES")).toBe(true);

    await comoSup("select public.confirm_transfer($1)", [pagoId]);
    // L 700.00 contado vs L 500.00 esperado (solo el fondo: la venta fue por transferencia) → L 200.00 > umbral L 50.
    await comoSup("select public.day_close_cash_count($1, $2::jsonb)", [
      DIA2,
      JSON.stringify({ "500": 1, "200": 1 }),
    ]);
    await deposito();
    const f2 = await dbFailure(
      comoSup("select public.day_close_finalize($1, $2)", [DIA2, PIN_PRUEBA.hash]),
    );
    expect(f2.message.startsWith("JUSTIFICACION_REQUERIDA")).toBe(true);
  });

  it("el día 1 cierra con reporte Z correcto y hash del Z", async () => {
    await comoSup("select public.day_close_finalize($1, $2)", [DIA1, PIN_PRUEBA.hash]);
    const r = await db.query<{
      status: string;
      total: string;
      anuladas: string;
      esperado: string;
      hash_ok: boolean;
    }>(
      `select status, z_report ->> 'ventas_total' as total,
              z_report -> 'anulaciones' ->> 'cantidad' as anuladas,
              z_report -> 'efectivo' ->> 'esperado' as esperado,
              z_hash = encode(sha256(convert_to(z_report::text, 'UTF8')), 'hex') as hash_ok
       from day_closes where business_date = $1`,
      [DIA1],
    );
    const z = r.rows[0];
    expect(z?.status).toBe("cerrado");
    expect(Number(z?.total)).toBe(329);
    expect(Number(z?.anuladas)).toBe(1);
    expect(Number(z?.esperado)).toBe(829);
    expect(z?.hash_ok).toBe(true);
  });

  it("un día cerrado no se modifica ni admite anulaciones", async () => {
    const f = await dbFailure(
      db.query("update day_closes set justification = 'x' where business_date = $1", [DIA1]),
    );
    expect(f.message.startsWith("DIA_CERRADO")).toBe(true);
    const r = await push([
      posEvent(
        next(),
        "anulacion_solicitada",
        cajero,
        {
          void_id: crypto.randomUUID(),
          sale_id: venta1,
          reason: "Intento tardío",
          approved_by: supCaja,
        },
        HORA2,
      ),
    ]);
    expect(r[0]?.estado).toBe("rechazado");
    expect(r[0]?.error?.startsWith("DIA_CERRADO")).toBe(true);
  });

  it("el socio ve el resumen del día 1: L 329, 2 recibos válidos y 3 ventas en la lista", async () => {
    const s = await asRole(db, "authenticated", socio.claims("aal2"), (tx) =>
      tx.query<{ j: { venta_total: number; recibos: number } }>(
        "select public.panel_summary($1, $2) as j",
        [DIA1, DIA1],
      ),
    );
    expect(Number(s.rows[0]?.j.venta_total)).toBe(329);
    expect(Number(s.rows[0]?.j.recibos)).toBe(2);
    const l = await asRole(db, "authenticated", socio.claims("aal2"), (tx) =>
      tx.query<{ j: unknown[] }>("select public.panel_list('ventas', $1, $2) as j", [DIA1, DIA1]),
    );
    expect(l.rows[0]?.j).toHaveLength(3);
  });
});
