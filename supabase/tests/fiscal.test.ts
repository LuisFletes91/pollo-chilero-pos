import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cashier, device, openShiftEvent, productId, saleEvent, supervisorStaff } from "./fixtures";
import { asRole, createTestDb, dbFailure } from "./harness";

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

// Configura fiscal_config (superusuario). Las fechas usan el mismo reloj que la función: app.local_date(now()).
async function configurar(opts: { activo: boolean; diasLimite: number; rangoFinal?: number }) {
  await db.exec("alter table public.fiscal_config disable trigger audit_row");
  await db.exec("delete from public.fiscal_config");
  await db.exec("alter table public.fiscal_config enable trigger audit_row");
  await db.query(
    `insert into public.fiscal_config (rtn, razon_social, nombre_comercial, direccion, cai,
       establecimiento, punto_emision, tipo_doc, rango_inicial, rango_final, siguiente, fecha_limite, activo)
     values ('08011999000001', 'Prueba S. de R.L.', 'Pollo Chilero', 'Aldea El Ocotal', 'CAI-PRUEBA',
       '001', '001', '01', 1, $1, 1, app.local_date(now()) + $2::int, $3)`,
    [opts.rangoFinal ?? 2, opts.diasLimite, opts.activo],
  );
}

async function siguiente(): Promise<string> {
  const r = await db.query<{ n: string }>("select app.next_fiscal_number() as n");
  return r.rows[0]?.n ?? "";
}

describe("numeración SAR (preparada, apagada)", () => {
  beforeEach(async () => {
    await db.exec("delete from public.alerts where kind = 'rango_fiscal'").catch(() => undefined);
  });

  it("genera 16 dígitos correlativos y se bloquea al agotar el rango", async () => {
    await configurar({ activo: true, diasLimite: 60 });
    expect(await siguiente()).toBe("001-001-01-00000001");
    expect(await siguiente()).toBe("001-001-01-00000002");
    const f = await dbFailure(siguiente());
    expect(f.message.startsWith("RANGO_FISCAL_AGOTADO")).toBe(true);
  });

  it("fecha límite vencida → FECHA_LIMITE_VENCIDA", async () => {
    await configurar({ activo: true, diasLimite: -1 });
    const f = await dbFailure(siguiente());
    expect(f.message.startsWith("FECHA_LIMITE_VENCIDA")).toBe(true);
  });

  it("inactivo o sin configuración → FISCAL_INACTIVO", async () => {
    await configurar({ activo: false, diasLimite: 60 });
    expect((await dbFailure(siguiente())).message.startsWith("FISCAL_INACTIVO")).toBe(true);
    await db.exec("alter table public.fiscal_config disable trigger audit_row");
    await db.exec("delete from public.fiscal_config");
    await db.exec("alter table public.fiscal_config enable trigger audit_row");
    expect((await dbFailure(siguiente())).message.startsWith("FISCAL_INACTIVO")).toBe(true);
  });

  it("a 10 días de la fecha límite crea una alerta rango_fiscal", async () => {
    await configurar({ activo: true, diasLimite: 10 });
    await siguiente();
    const r = await db.query<{ n: number }>(
      "select count(*)::int as n from alerts where kind = 'rango_fiscal'",
    );
    expect(r.rows[0]?.n).toBe(1);
  });

  it("mientras SAR está apagado, una venta de la caja queda sin número fiscal", async () => {
    const caja = await device(db);
    const cajero = await cashier(db, "Cajero Fiscal");
    const sup = await supervisorStaff(db, "Supervisor Fiscal");
    const turno = crypto.randomUUID();
    const saleId = crypto.randomUUID();
    const pz001 = await productId(db, "PZ-001");
    const r = await asRole(db, "authenticated", caja.claims, (tx) =>
      tx.query<{ j: { resultados: Array<{ estado: string }> } }>(
        "select public.pos_push_events($1::jsonb) as j",
        [
          JSON.stringify([
            openShiftEvent(1, cajero, sup, turno),
            saleEvent(2, cajero, turno, {
              receipt: 1,
              saleId,
              lines: [{ productId: pz001, qty: 1, unitPrice: 120 }],
              payments: [{ method: "efectivo", amount: 120, cash_received: 120 }],
            }),
          ]),
        ],
      ),
    );
    expect(r.rows[0]?.j.resultados.map((x) => x.estado)).toEqual(["aplicado", "aplicado"]);
    const v = await db.query<{ fiscal_number: string | null }>(
      "select fiscal_number from sales where id = $1",
      [saleId],
    );
    expect(v.rows).toEqual([{ fiscal_number: null }]);
  });
});
