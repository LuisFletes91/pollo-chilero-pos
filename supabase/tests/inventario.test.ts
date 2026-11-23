import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  cashier,
  device,
  type DeviceFixture,
  openShiftEvent,
  panelUser,
  type PanelUser,
  posEvent,
  type PosEvent,
  productId,
  saleEvent,
  supervisorStaff,
} from "./fixtures";
import { asRole, createTestDb, dbFailure } from "./harness";

type Resultado = { client_seq: number; estado: string; error?: string };

// Escenario secuencial: las pruebas de este archivo comparten la BD y corren en orden.
let db: PGlite;
let caja: DeviceFixture;
let cajero: string;
let supCaja: string;
let supPanel: PanelUser;
let turno: string;
const PIEZAS = ["ALA", "PIERNA", "MUSLO", "PECHUGA"] as const;

beforeAll(async () => {
  db = await createTestDb();
  caja = await device(db);
  cajero = await cashier(db, "Cajera Inventario");
  supCaja = await supervisorStaff(db, "Supervisor Caja");
  supPanel = await panelUser(db, "supervisor");
  turno = crypto.randomUUID();
  const r = await push([openShiftEvent(1, cajero, supCaja, turno)]);
  expect(r[0]?.estado).toBe("aplicado");
});

async function push(eventos: PosEvent[]): Promise<Resultado[]> {
  const r = await asRole(db, "authenticated", caja.claims, (tx) =>
    tx.query<{ j: { resultados: Resultado[] } }>("select public.pos_push_events($1::jsonb) as j", [
      JSON.stringify(eventos),
    ]),
  );
  return r.rows[0]?.j.resultados ?? [];
}

function comoSupervisor<T>(sql: string, params: unknown[] = []) {
  return asRole(db, "authenticated", supPanel.claims("aal2"), (tx) => tx.query<T>(sql, params));
}

async function stock(code: string): Promise<number> {
  const r = await db.query<{ qty: string }>(
    "select qty::text as qty from inventory_stock where code = $1",
    [code],
  );
  return Number(r.rows[0]?.qty);
}

async function movimientos(kind: string, refId?: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    `select count(*)::int as n from inventory_movements
     where kind = $1 and ($2::text is null or ref_id = $2)`,
    [kind, refId ?? null],
  );
  return r.rows[0]?.n ?? -1;
}

describe("inventario por receta (escenario en orden)", () => {
  const saleId = crypto.randomUUID();
  let loteVenta: PosEvent[];

  it("venta de 8 piezas descuenta 2 de cada pieza; la anulación las devuelve; el reenvío no duplica", async () => {
    const antes = Object.fromEntries(
      await Promise.all(PIEZAS.map(async (p) => [p, await stock(p)])),
    );
    const pz003 = await productId(db, "PZ-003");
    loteVenta = [
      saleEvent(2, cajero, turno, {
        receipt: 1,
        saleId,
        lines: [{ productId: pz003, qty: 1, unitPrice: 255 }],
        payments: [{ method: "efectivo", amount: 255, cash_received: 255 }],
      }),
    ];
    expect((await push(loteVenta))[0]?.estado).toBe("aplicado");
    const r = await db.query<{ code: string; qty: string }>(
      `select i.code, m.qty::text as qty from inventory_movements m
       join inventory_items i on i.id = m.item_id
       where m.kind = 'venta' and m.ref_id = $1 order by i.code`,
      [saleId],
    );
    expect(r.rows.map((x) => [x.code, Number(x.qty)])).toEqual([
      ["ALA", -2],
      ["MUSLO", -2],
      ["PECHUGA", -2],
      ["PIERNA", -2],
    ]);

    const a = await push([
      posEvent(3, "anulacion_solicitada", cajero, {
        void_id: crypto.randomUUID(),
        sale_id: saleId,
        reason: "Cliente canceló el pedido",
        approved_by: supCaja,
      }),
    ]);
    expect(a[0]?.estado).toBe("aplicado");
    for (const p of PIEZAS) {
      expect(await stock(p)).toBe(antes[p]);
    }
    expect(await movimientos("anulacion", saleId)).toBe(4);

    const ventasAntes = await movimientos("venta", saleId);
    expect((await push(loteVenta))[0]?.estado).toBe("duplicado");
    expect(await movimientos("venta", saleId)).toBe(ventasAntes);
  });

  it("compra de pollo por peso calcula costo por pollo y por libra", async () => {
    const r = await comoSupervisor<{ id: string }>(
      "select public.register_purchase('POLLO-ENTERO', 10, 2275, 'Avícola del Valle', 45.5) as id",
    );
    const compra = await db.query<{ cpu: string; cpl: string }>(
      "select cost_per_unit::text as cpu, cost_per_pound::text as cpl from purchases where id = $1",
      [r.rows[0]?.id],
    );
    expect(Number(compra.rows[0]?.cpu)).toBe(227.5);
    expect(Number(compra.rows[0]?.cpl)).toBe(50);
    expect(await stock("POLLO-ENTERO")).toBe(10);

    const f = await dbFailure(
      comoSupervisor(
        "select public.register_purchase('POLLO-ENTERO', 10, 2275, 'Avícola del Valle')",
      ),
    );
    expect(f.message.startsWith("LIBRAS_REQUERIDAS")).toBe(true);
  });

  it("cortar 2 pollos da 4 de cada pieza a 28.4375 cada una; cortar 999 falla sin movimientos", async () => {
    const r = await comoSupervisor<{ id: string }>("select public.register_cut(2) as id");
    const c = await db.query<{ cpp: string }>(
      "select cost_per_piece::text as cpp from cuts where id = $1",
      [r.rows[0]?.id],
    );
    expect(Number(c.rows[0]?.cpp)).toBe(28.4375);
    expect(await stock("POLLO-ENTERO")).toBe(8);
    for (const p of PIEZAS) {
      expect(await stock(p)).toBe(4);
    }

    const total = await db.query<{ n: number }>(
      "select count(*)::int as n from inventory_movements",
    );
    const f = await dbFailure(comoSupervisor("select public.register_cut(999)"));
    expect(f.message.startsWith("STOCK_INSUFICIENTE")).toBe(true);
    const despues = await db.query<{ n: number }>(
      "select count(*)::int as n from inventory_movements",
    );
    expect(despues.rows[0]?.n).toBe(total.rows[0]?.n);
  });

  it("cortar 1 pollo más deja ALA en 6; un conteo de 0 genera ajuste −6, merma valorizada y alerta", async () => {
    await comoSupervisor("select public.register_cut(1)");
    expect(await stock("POLLO-ENTERO")).toBe(7);
    expect(await stock("ALA")).toBe(6);

    const ala = await db.query<{ avg: string }>(
      "select avg_cost::text as avg from inventory_items where code = 'ALA'",
    );
    const avg = Number(ala.rows[0]?.avg);
    const alertasAntes = await db.query<{ n: number }>(
      "select count(*)::int as n from alerts where kind = 'merma'",
    );

    const r = await db.query<{ id: string }>(
      `select app.apply_inventory_count($1, app.local_date(now()),
         '[{"item_code":"ALA","counted":0}]'::jsonb) as id`,
      [supCaja],
    );
    const linea = await db.query<{ diff: string; waste: string }>(
      `select l.difference::text as diff, l.waste_value::text as waste
       from inventory_count_lines l join inventory_items i on i.id = l.item_id
       where l.count_id = $1 and i.code = 'ALA'`,
      [r.rows[0]?.id],
    );
    expect(Number(linea.rows[0]?.diff)).toBe(-6);
    expect(Number(linea.rows[0]?.waste)).toBeCloseTo(6 * avg, 2);
    expect(await stock("ALA")).toBe(0);
    expect(await movimientos("ajuste_conteo")).toBe(1);
    const alertas = await db.query<{ n: number }>(
      "select count(*)::int as n from alerts where kind = 'merma'",
    );
    expect(alertas.rows[0]?.n).toBe((alertasAntes.rows[0]?.n ?? 0) + 1);
  });

  it("los movimientos de inventario no se modifican ni se borran", async () => {
    for (const sql of [
      "update inventory_movements set qty = 1",
      "delete from inventory_movements",
    ]) {
      const f = await dbFailure(db.exec(sql));
      expect(f.message.startsWith("MOVIMIENTO_INMUTABLE")).toBe(true);
    }
  });

  it("consumo interno exige un aprobador distinto", async () => {
    const consumoId = crypto.randomUUID();
    const ok = await push([
      posEvent(4, "consumo_interno", cajero, {
        consumption_id: consumoId,
        item_code: "BE-008",
        qty: 1,
        reason: "Almuerzo del personal",
        approved_by: supCaja,
      }),
    ]);
    expect(ok[0]?.estado).toBe("aplicado");
    expect(await movimientos("consumo_interno", consumoId)).toBe(1);

    const mal = await push([
      posEvent(5, "consumo_interno", cajero, {
        consumption_id: crypto.randomUUID(),
        item_code: "BE-008",
        qty: 1,
        reason: "Almuerzo del personal",
        approved_by: cajero,
      }),
    ]);
    expect(mal[0]?.error?.startsWith("SEGREGACION")).toBe(true);
  });

  it("recetas vacías se rechazan y los productos nuevos reciben el siguiente código", async () => {
    const f = await dbFailure(comoSupervisor("select public.upsert_recipe('CP-004', '[]'::jsonb)"));
    expect(f.message.startsWith("RECETA_INVALIDA")).toBe(true);
    const r = await comoSupervisor<{ code: string }>(
      "select public.create_product('BE', 'Coca prueba', 20) as code",
    );
    expect(r.rows[0]?.code).toBe("BE-028");
  });
});
