import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb, dbFailure } from "./harness";

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

describe("esquema base", () => {
  it.each([
    "locations",
    "categories",
    "products",
    "inventory_items",
    "recipes",
    "staff",
    "devices",
    "pairing_codes",
    "settings",
    "alerts",
    "audit_log",
  ])("la tabla public.%s existe", async (tabla) => {
    const r = await db.query<{ existe: boolean }>("select to_regclass($1) is not null as existe", [
      `public.${tabla}`,
    ]);
    expect(r.rows[0]?.existe).toBe(true);
  });

  it("toda tabla de public (excepto audit_log) tiene el trigger audit_row", async () => {
    const r = await db.query<{ relname: string }>(`
      select c.relname
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'audit_log'
        and not exists (
          select 1 from pg_catalog.pg_trigger t
          where t.tgrelid = c.oid and t.tgname = 'audit_row'
        )`);
    expect(r.rows).toEqual([]);
  });

  it("un código de producto no se borra", async () => {
    const f = await dbFailure(db.exec("delete from products where code = 'CF-001'"));
    expect(f.message.startsWith("CODIGO_INMUTABLE")).toBe(true);
  });

  it("un código de producto no cambia", async () => {
    const f = await dbFailure(db.exec("update products set code = 'CF-999' where code = 'CF-001'"));
    expect(f.message.startsWith("CODIGO_INMUTABLE")).toBe(true);
  });
});
