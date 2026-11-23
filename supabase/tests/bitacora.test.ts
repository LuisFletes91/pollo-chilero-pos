import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb, dbFailure } from "./harness";

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

type Cadena = { ok: boolean; first_bad_id: string | number | null };

async function cadena(): Promise<Cadena> {
  const r = await db.query<Cadena>("select ok, first_bad_id from app.audit_chain_check()");
  const fila = r.rows[0];
  if (!fila) throw new Error("audit_chain_check no devolvió filas");
  return fila;
}

describe("bitácora antifraude", () => {
  it("un cambio de precio deja exactamente 1 fila con antes y después", async () => {
    const antes = await db.query<{ max: number }>(
      "select coalesce(max(id), 0)::int as max from audit_log",
    );
    const desde = antes.rows[0]?.max ?? 0;
    await db.exec("update products set price = 210 where code = 'CF-001'");
    const r = await db.query<{ action: string; antes: string; despues: string }>(
      `select action, before ->> 'price' as antes, after ->> 'price' as despues
       from audit_log where id > $1`,
      [desde],
    );
    expect(r.rows).toEqual([{ action: "UPDATE", antes: "209.00", despues: "210.00" }]);
    expect((await cadena()).ok).toBe(true);
  });

  it("la bitácora no se puede modificar", async () => {
    const f = await dbFailure(db.exec("update audit_log set after = '{}'"));
    expect(f.message.startsWith("BITACORA_INMUTABLE")).toBe(true);
  });

  it("si alguien altera una fila con el trigger apagado, la cadena lo detecta", async () => {
    const r = await db.query<{ id: number }>("select max(id)::int as id from audit_log");
    const alterado = r.rows[0]?.id;
    expect(alterado).toBeGreaterThan(0);
    await db.exec("alter table public.audit_log disable trigger audit_log_inmutable");
    await db.query('update audit_log set after = \'{"price": "1.00"}\' where id = $1', [alterado]);
    await db.exec("alter table public.audit_log enable trigger audit_log_inmutable");
    const c = await cadena();
    expect(c.ok).toBe(false);
    expect(Number(c.first_bad_id)).toBe(alterado);
  });
});
