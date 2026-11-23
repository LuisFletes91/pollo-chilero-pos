import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "./harness";

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

async function receta(codigo: string): Promise<Record<string, number>> {
  const r = await db.query<{ item: string; qty: string }>(
    `select i.code as item, r.qty::text as qty
     from recipes r
     join products p on p.id = r.product_id
     join inventory_items i on i.id = r.item_id
     where p.code = $1`,
    [codigo],
  );
  return Object.fromEntries(r.rows.map((x) => [x.item, Number(x.qty)]));
}

describe("catálogo inicial", () => {
  it("tiene 59 productos activos", async () => {
    const r = await db.query<{ n: number }>("select count(*)::int as n from products where active");
    expect(r.rows[0]?.n).toBe(59);
  });

  it("todos los códigos cumplen el formato CAT-NNN", async () => {
    const r = await db.query<{ code: string }>(
      "select code from products where code !~ '^(CF|CP|PZ|CI|EX|BE)-[0-9]{3}$'",
    );
    expect(r.rows).toEqual([]);
  });

  it("legacy_code es único y no nulo", async () => {
    const r = await db.query<{ total: number; distintos: number; nulos: number }>(
      `select count(*)::int as total, count(distinct legacy_code)::int as distintos,
              count(*) filter (where legacy_code is null)::int as nulos
       from products`,
    );
    expect(r.rows[0]).toEqual({ total: 59, distintos: 59, nulos: 0 });
  });

  it.each([
    ["PZ-001", [1, 1, 1, 1]],
    ["PZ-002", [2, 2, 1, 1]],
    ["PZ-003", [2, 2, 2, 2]],
    ["PZ-004", [3, 3, 3, 3]],
    ["PZ-005", [6, 6, 6, 6]],
  ] as const)("%s descuenta ALA, PIERNA, MUSLO, PECHUGA = %j", async (codigo, esperado) => {
    const r = await receta(codigo);
    expect([r.ALA, r.PIERNA, r.MUSLO, r.PECHUGA]).toEqual(esperado);
    expect(Object.keys(r).sort()).toEqual(["ALA", "MUSLO", "PECHUGA", "PIERNA"]);
  });

  it("cada bebida BE-NNN tiene receta 1:1 con su ítem BE-NNN", async () => {
    const r = await db.query<{ code: string; items: string[]; qtys: string[] }>(
      `select p.code, array_agg(i.code) as items, array_agg(r.qty::text) as qtys
       from products p
       join recipes r on r.product_id = p.id
       join inventory_items i on i.id = r.item_id
       where p.code like 'BE-%'
       group by p.code
       order by p.code`,
    );
    expect(r.rows).toHaveLength(27);
    for (const fila of r.rows) {
      expect(fila.items).toEqual([fila.code]);
      expect(fila.qtys.map(Number)).toEqual([1]);
    }
  });

  it("CF-001 descuenta MUSLO 2, PIERNA 1, ALA 1, PAPA-PERS 1, BE-008 1", async () => {
    expect(await receta("CF-001")).toEqual({
      MUSLO: 2,
      PIERNA: 1,
      ALA: 1,
      "PAPA-PERS": 1,
      "BE-008": 1,
    });
  });

  it("todo producto tiene al menos una línea de receta", async () => {
    const r = await db.query<{ code: string }>(
      `select p.code from products p
       where not exists (select 1 from recipes r where r.product_id = p.id)`,
    );
    expect(r.rows).toEqual([]);
  });

  it("paridad con el Excel: suma de precios 6667.00", async () => {
    const r = await db.query<{ total: string }>("select sum(price)::text as total from products");
    expect(r.rows[0]?.total).toBe("6667.00");
  });

  it.each([
    ["CF-001", "209.00", "P001"],
    ["BE-027", "20.00", "P0059"],
  ])("%s cuesta %s con legacy_code %s", async (codigo, precio, legacy) => {
    const r = await db.query<{ price: string; legacy_code: string }>(
      "select price::text as price, legacy_code from products where code = $1",
      [codigo],
    );
    expect(r.rows[0]).toEqual({ price: precio, legacy_code: legacy });
  });
});
