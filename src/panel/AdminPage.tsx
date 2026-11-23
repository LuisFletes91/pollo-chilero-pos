import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useBackend } from "@/lib/backend";
import { hashPin, newSalt } from "@/lib/pin";
import { buttonVariants, formatLempiras, toLocalHN } from "@/lib/utils";
import { primerError, productSchema, staffSchema } from "@/panel/forms";

type Staff = {
  id: string;
  display_name: string;
  role: string;
  active: boolean;
  has_pin: boolean;
  has_panel: boolean;
};
type Caja = { id: string; label: string; active: boolean; last_seen_at: string | null };
type Producto = {
  code: string;
  name: string;
  price: number;
  active: boolean;
  category_code: string;
};
const ITERACIONES = 210_000;

function useOperacion() {
  const backend = useBackend("panel");
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ fn, args }: { fn: string; args?: Record<string, unknown> }) =>
      backend.rpc<unknown>(fn, args),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["lista"] }),
  });
}

function Aviso({ error, ok }: { error: string | null; ok: string | null }) {
  return (
    <>
      {error && (
        <p role="alert" className="text-destructive font-bold">
          {error}
        </p>
      )}
      {ok && <p role="status">{ok}</p>}
    </>
  );
}

function PersonalSection() {
  const backend = useBackend("panel");
  const op = useOperacion();
  const personal = useQuery({
    queryKey: ["lista", "staff"],
    queryFn: () => backend.rpc<Staff[]>("panel_list", { p_kind: "staff" }),
  });
  const [nombre, setNombre] = useState("");
  const [rol, setRol] = useState<"cajero" | "supervisor" | "socio">("cajero");
  const [pin, setPin] = useState("");
  const [vincular, setVincular] = useState({ staffId: "", email: "" });
  const [msg, setMsg] = useState<{ error: string | null; ok: string | null }>({
    error: null,
    ok: null,
  });

  async function crear(e: FormEvent) {
    e.preventDefault();
    const r = staffSchema.safeParse({ displayName: nombre, role: rol, pin: pin || undefined });
    const error = primerError(r);
    if (error) {
      setMsg({ error, ok: null });
      return;
    }
    // El PIN nunca viaja: se envía sal + hash PBKDF2 calculados aquí.
    let salt: string | null = null;
    let hash: string | null = null;
    if (pin) {
      salt = newSalt();
      hash = await hashPin(pin, salt, ITERACIONES);
    }
    try {
      await op.mutateAsync({
        fn: "upsert_staff",
        args: {
          p_id: null,
          p_display_name: nombre.trim(),
          p_role: rol,
          p_active: true,
          p_pin_salt: salt,
          p_pin_hash: hash,
          p_pin_iterations: ITERACIONES,
        },
      });
      setNombre("");
      setPin("");
      setMsg({ error: null, ok: "Personal guardado" });
    } catch (err) {
      setMsg({ error: err instanceof Error ? err.message : String(err), ok: null });
    }
  }

  return (
    <section aria-label="Personal" className="max-w-xl space-y-2">
      <h2 className="text-xl font-bold">Personal</h2>
      <ul>
        {(personal.data ?? []).map((s) => (
          <li key={s.id}>
            {s.display_name} · {s.role} {s.active ? "" : "(inactivo)"}{" "}
            {s.has_pin ? "· con PIN" : ""} {s.has_panel ? "· con panel" : ""}
          </li>
        ))}
      </ul>
      <form className="space-y-2" onSubmit={crear} noValidate>
        <label className="flex flex-col">
          Nombre
          <input
            className="border-border rounded border p-2"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
          />
        </label>
        <label className="flex flex-col">
          Rol
          <select
            className="border-border rounded border p-2"
            value={rol}
            onChange={(e) => setRol(e.target.value as typeof rol)}
          >
            <option value="cajero">Cajero</option>
            <option value="supervisor">Supervisor</option>
            <option value="socio">Socio</option>
          </select>
        </label>
        <label className="flex flex-col">
          PIN de 4 dígitos
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={4}
            className="border-border rounded border p-2"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </label>
        <button type="submit" className={buttonVariants()}>
          Guardar personal
        </button>
      </form>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          op.mutate({
            fn: "link_staff_by_email",
            args: { p_staff_id: vincular.staffId, p_email: vincular.email.trim() },
          });
        }}
      >
        <label className="flex flex-col">
          Socio a vincular
          <select
            className="border-border rounded border p-2"
            value={vincular.staffId}
            onChange={(e) => setVincular({ ...vincular, staffId: e.target.value })}
          >
            <option value="">— Elija —</option>
            {(personal.data ?? [])
              .filter((s) => s.role !== "cajero")
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.display_name}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col">
          Correo invitado
          <input
            type="email"
            className="border-border rounded border p-2"
            value={vincular.email}
            onChange={(e) => setVincular({ ...vincular, email: e.target.value })}
          />
        </label>
        <button
          type="submit"
          className={buttonVariants({ variant: "secondary" })}
          disabled={!vincular.staffId}
        >
          Vincular por correo
        </button>
      </form>
      <Aviso {...msg} />
    </section>
  );
}

function CajasSection() {
  const backend = useBackend("panel");
  const op = useOperacion();
  const cajas = useQuery({
    queryKey: ["lista", "dispositivos"],
    queryFn: () => backend.rpc<Caja[]>("panel_list", { p_kind: "dispositivos" }),
  });
  const [codigo, setCodigo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function generar() {
    setError(null);
    try {
      const r = (await op.mutateAsync({
        fn: "create_pairing_code",
        args: { p_label: "Caja 1" },
      })) as {
        code: string;
      };
      setCodigo(r.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section aria-label="Cajas" className="max-w-xl space-y-2">
      <h2 className="text-xl font-bold">Cajas</h2>
      <ul>
        {(cajas.data ?? []).map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            {c.label} · {c.active ? "activa" : "desactivada"} ·{" "}
            {c.last_seen_at
              ? `vista ${toLocalHN(c.last_seen_at).fecha} ${toLocalHN(c.last_seen_at).hora}`
              : "nunca vista"}
            {c.active && (
              <button
                type="button"
                className={buttonVariants({ variant: "danger" })}
                onClick={() =>
                  op.mutate({
                    fn: "set_device_active",
                    args: { p_device_id: c.id, p_active: false },
                  })
                }
              >
                Desactivar
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className={buttonVariants()} onClick={() => void generar()}>
        Generar código de emparejamiento
      </button>
      {codigo && (
        <p role="status" className="text-2xl font-bold">
          <span className="font-mono tracking-widest">{codigo}</span> · vence en 15 minutos
        </p>
      )}
      <Aviso error={error} ok={null} />
    </section>
  );
}

function ProductosSection() {
  const backend = useBackend("panel");
  const op = useOperacion();
  const productos = useQuery({
    queryKey: ["lista", "productos"],
    queryFn: () => backend.rpc<Producto[]>("panel_list", { p_kind: "productos" }),
  });
  const [nuevo, setNuevo] = useState({ categoryCode: "BE", name: "", price: "" });
  const [msg, setMsg] = useState<{ error: string | null; ok: string | null }>({
    error: null,
    ok: null,
  });

  async function crear(e: FormEvent) {
    e.preventDefault();
    const datos = {
      categoryCode: nuevo.categoryCode,
      name: nuevo.name,
      price: Number(nuevo.price),
    };
    const error = primerError(productSchema.safeParse(datos));
    if (error) {
      setMsg({ error, ok: null });
      return;
    }
    try {
      const code = await op.mutateAsync({
        fn: "create_product",
        args: {
          p_category_code: datos.categoryCode,
          p_name: datos.name.trim(),
          p_price: datos.price,
        },
      });
      setMsg({ error: null, ok: `Producto ${String(code)} creado` });
    } catch (err) {
      setMsg({ error: err instanceof Error ? err.message : String(err), ok: null });
    }
  }

  return (
    <section aria-label="Productos" className="max-w-xl space-y-2">
      <h2 className="text-xl font-bold">Productos</h2>
      <ul className="max-h-64 overflow-auto">
        {(productos.data ?? []).map((p) => (
          <li key={p.code} className="flex items-center gap-2">
            {p.code} · {p.name} · {formatLempiras(Number(p.price))} {p.active ? "" : "(inactivo)"}
            <button
              type="button"
              className={buttonVariants({ variant: "ghost" })}
              onClick={() =>
                op.mutate({
                  fn: "set_product",
                  args: {
                    p_code: p.code,
                    p_name: p.name,
                    p_price: Number(p.price),
                    p_active: !p.active,
                  },
                })
              }
            >
              {p.active ? "Desactivar" : "Activar"}
            </button>
          </li>
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" onSubmit={crear} noValidate>
        <label className="flex flex-col">
          Categoría
          <select
            className="border-border rounded border p-2"
            value={nuevo.categoryCode}
            onChange={(e) => setNuevo({ ...nuevo, categoryCode: e.target.value })}
          >
            {["CF", "CP", "PZ", "CI", "EX", "BE"].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col">
          Nombre del producto
          <input
            className="border-border rounded border p-2"
            value={nuevo.name}
            onChange={(e) => setNuevo({ ...nuevo, name: e.target.value })}
          />
        </label>
        <label className="flex flex-col">
          Precio (L)
          <input
            inputMode="decimal"
            className="border-border w-24 rounded border p-2"
            value={nuevo.price}
            onChange={(e) => setNuevo({ ...nuevo, price: e.target.value })}
          />
        </label>
        <button type="submit" className={buttonVariants()}>
          Crear producto
        </button>
      </form>
      <Aviso {...msg} />
    </section>
  );
}

function AjustesSection() {
  const op = useOperacion();
  const [umbral, setUmbral] = useState("50");
  const [merma, setMerma] = useState("2");
  const [abre, setAbre] = useState("09:00");
  const [cierra, setCierra] = useState("21:00");
  const [bitacora, setBitacora] = useState<string | null>(null);

  async function verificar() {
    const r = (await op.mutateAsync({ fn: "verify_audit_chain" })) as {
      ok: boolean;
      first_bad_id: number | null;
      checked: number;
    };
    setBitacora(
      r.ok
        ? `Bitácora íntegra: ${r.checked} registros`
        : `ALTERADA en el registro ${r.first_bad_id}`,
    );
  }

  return (
    <section aria-label="Ajustes" className="max-w-xl space-y-2">
      <h2 className="text-xl font-bold">Ajustes y control</h2>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          op.mutate({
            fn: "set_setting",
            args: { p_key: "cash_diff_threshold", p_value: Number(umbral) },
          });
          op.mutate({
            fn: "set_setting",
            args: { p_key: "waste_threshold_pieces", p_value: Number(merma) },
          });
          op.mutate({
            fn: "set_setting",
            args: { p_key: "business_hours", p_value: { abre, cierra } },
          });
        }}
      >
        <label className="flex flex-col">
          Umbral de diferencia de caja (L)
          <input
            inputMode="decimal"
            className="border-border w-24 rounded border p-2"
            value={umbral}
            onChange={(e) => setUmbral(e.target.value)}
          />
        </label>
        <label className="flex flex-col">
          Umbral de merma (piezas)
          <input
            inputMode="numeric"
            className="border-border w-24 rounded border p-2"
            value={merma}
            onChange={(e) => setMerma(e.target.value)}
          />
        </label>
        <label className="flex flex-col">
          Abre
          <input
            type="time"
            className="border-border rounded border p-2"
            value={abre}
            onChange={(e) => setAbre(e.target.value)}
          />
        </label>
        <label className="flex flex-col">
          Cierra
          <input
            type="time"
            className="border-border rounded border p-2"
            value={cierra}
            onChange={(e) => setCierra(e.target.value)}
          />
        </label>
        <button type="submit" className={buttonVariants()}>
          Guardar ajustes
        </button>
      </form>
      <button
        type="button"
        className={buttonVariants({ variant: "secondary" })}
        onClick={() => void verificar()}
      >
        Verificar bitácora
      </button>
      {bitacora && <p role="status">{bitacora}</p>}
    </section>
  );
}

export function AdminPage() {
  return (
    <main className="bg-background text-foreground min-h-screen space-y-6 p-4">
      <h1 className="text-primary text-2xl font-bold">Administración</h1>
      <PersonalSection />
      <CajasSection />
      <ProductosSection />
      <AjustesSection />
    </main>
  );
}
