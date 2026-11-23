import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { anonUser, cashier, device, panelUser, PIN_PRUEBA } from "./fixtures";
import { asRole, createTestDb, dbFailure } from "./harness";

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

type Snapshot = {
  version: number;
  unchanged: boolean;
  products?: unknown[];
  categories?: unknown[];
  settings?: Record<string, unknown>;
  staff?: Array<{ id: string; pin_hash: string | null }>;
};

describe("propiedades de seguridad (se re-ejecutan en cada paso)", () => {
  it("toda tabla de public tiene RLS activado", async () => {
    const r = await db.query<{ relname: string }>(`
      select c.relname from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(r.rows).toEqual([]);
  });

  it("anon no tiene SELECT/INSERT/UPDATE/DELETE en ninguna tabla o vista de public", async () => {
    const r = await db.query<{ relname: string; priv: string }>(`
      select c.relname, p.priv from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as p(priv)
      where n.nspname = 'public' and c.relkind in ('r', 'v')
        and has_table_privilege('anon', c.oid, p.priv)`);
    expect(r.rows).toEqual([]);
  });

  it("authenticated no tiene INSERT/UPDATE/DELETE en ninguna tabla de public", async () => {
    const r = await db.query<{ relname: string; priv: string }>(`
      select c.relname, p.priv from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['INSERT', 'UPDATE', 'DELETE']) as p(priv)
      where n.nspname = 'public' and c.relkind = 'r'
        and has_table_privilege('authenticated', c.oid, p.priv)`);
    expect(r.rows).toEqual([]);
  });

  it("anon no puede ejecutar ninguna función de public", async () => {
    const r = await db.query<{ proname: string }>(`
      select p.proname from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')`);
    expect(r.rows).toEqual([]);
  });

  it("en app, authenticated solo ejecuta is_panel_reader e is_panel_supervisor", async () => {
    const r = await db.query<{ proname: string }>(`
      select p.proname from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      order by p.proname`);
    expect(r.rows.map((x) => x.proname)).toEqual(["is_panel_reader", "is_panel_supervisor"]);
  });
});

describe("escritura directa bloqueada", () => {
  it.each([
    "insert into products (code, legacy_code, name, category_code, price) values ('CF-900', 'X1', 'x', 'CF', 1)",
    "update staff set display_name = 'x'",
    "delete from audit_log",
  ])("authenticated: %s → 42501", async (sql) => {
    const socio = await panelUser(db, "socio");
    const f = await dbFailure(
      asRole(db, "authenticated", socio.claims("aal2"), (tx) => tx.exec(sql)),
    );
    expect(f.code).toBe("42501");
  });
});

describe("lectura del panel exige MFA", () => {
  it("socio aal1 ve 0 productos y con aal2 ve 59", async () => {
    const socio = await panelUser(db, "socio");
    const contar = (aal: "aal1" | "aal2") =>
      asRole(db, "authenticated", socio.claims(aal), (tx) =>
        tx.query<{ n: number }>("select count(*)::int as n from products"),
      );
    expect((await contar("aal1")).rows[0]?.n).toBe(0);
    expect((await contar("aal2")).rows[0]?.n).toBe(59);
  });

  it("panel_whoami con aal1 → MFA_REQUERIDO", async () => {
    const socio = await panelUser(db, "socio");
    const f = await dbFailure(
      asRole(db, "authenticated", socio.claims("aal1"), (tx) =>
        tx.query("select public.panel_whoami()"),
      ),
    );
    expect(f.message.startsWith("MFA_REQUERIDO")).toBe(true);
  });
});

describe("emparejamiento de la caja", () => {
  it("el supervisor crea un código y una sola sesión anónima lo reclama", async () => {
    const sup = await panelUser(db, "supervisor");
    const r = await asRole(db, "authenticated", sup.claims("aal2"), (tx) =>
      tx.query<{ j: { code: string; expires_at: string } }>(
        "select public.create_pairing_code('Caja 1') as j",
      ),
    );
    const code = r.rows[0]?.j.code ?? "";
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(r.rows[0]?.j.expires_at).toBeTruthy();

    const caja = await anonUser(db);
    await asRole(db, "authenticated", caja.claims, (tx) =>
      tx.query("select public.pos_claim_device($1)", [code]),
    );
    const d = await db.query<{ n: number }>(
      "select count(*)::int as n from devices where auth_user_id = $1 and active",
      [caja.uid],
    );
    expect(d.rows[0]?.n).toBe(1);

    const otra = await anonUser(db);
    const f = await dbFailure(
      asRole(db, "authenticated", otra.claims, (tx) =>
        tx.query("select public.pos_claim_device($1)", [code]),
      ),
    );
    expect(f.message.startsWith("CODIGO_INVALIDO")).toBe(true);
  });
});

describe("instantánea de la caja", () => {
  it("el dispositivo recibe catálogo, ajustes y PIN; luego unchanged; el panel no puede", async () => {
    const cajeroId = await cashier(db, "Cajero Uno", PIN_PRUEBA);
    const caja = await device(db);
    const pull = (since: number) =>
      asRole(db, "authenticated", caja.claims, (tx) =>
        tx.query<{ j: Snapshot }>("select public.pos_pull_snapshot($1) as j", [since]),
      );
    const s = (await pull(0)).rows[0]?.j;
    expect(s?.unchanged).toBe(false);
    expect(s?.products).toHaveLength(59);
    expect(s?.categories).toHaveLength(6);
    expect(Number(s?.settings?.cash_diff_threshold)).toBe(50);
    expect(s?.staff?.find((x) => x.id === cajeroId)?.pin_hash).toBe(PIN_PRUEBA.hash);

    const s2 = (await pull(Number(s?.version))).rows[0]?.j;
    expect(s2?.unchanged).toBe(true);

    const socio = await panelUser(db, "socio");
    const f = await dbFailure(
      asRole(db, "authenticated", socio.claims("aal2"), (tx) =>
        tx.query("select public.pos_pull_snapshot(0)"),
      ),
    );
    expect(f.message.startsWith("NO_AUTORIZADO")).toBe(true);
  });
});

describe("solo el supervisor administra", () => {
  it.each([
    "select public.create_pairing_code('Caja 2')",
    "select public.upsert_staff(null, 'Nuevo', 'cajero', true)",
  ])("socio aal2: %s → NO_AUTORIZADO", async (sql) => {
    const socio = await panelUser(db, "socio");
    const f = await dbFailure(
      asRole(db, "authenticated", socio.claims("aal2"), (tx) => tx.query(sql)),
    );
    expect(f.message.startsWith("NO_AUTORIZADO")).toBe(true);
  });
});
