import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useBackend } from "@/lib/backend";
import { buttonVariants, cn, formatLempiras } from "@/lib/utils";
import { cutSchema, primerError, purchaseSchema, recipeSchema } from "@/panel/forms";
import { usePanelUser } from "@/panel/PanelGuard";

type Stock = {
  code: string;
  name: string;
  kind: string;
  qty: number;
  min_stock: number;
  avg_cost: number;
};
type Producto = { code: string; name: string };
type LineaReceta = { product_code: string; item_code: string; qty: number };
const PIEZAS = ["ALA", "PIERNA", "MUSLO", "PECHUGA"] as const;
type Piezas = Record<(typeof PIEZAS)[number], number>;

function Mensaje({ error, ok }: { error: string | null; ok: string | null }) {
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

export function InventoryPage() {
  const backend = useBackend("panel");
  const { role } = usePanelUser();
  const esSupervisor = role === "supervisor";
  const qc = useQueryClient();
  const stock = useQuery({
    queryKey: ["lista", "stock"],
    queryFn: () => backend.rpc<Stock[]>("panel_list", { p_kind: "stock" }),
  });
  const productos = useQuery({
    queryKey: ["lista", "productos"],
    queryFn: () => backend.rpc<Producto[]>("panel_list", { p_kind: "productos" }),
    enabled: esSupervisor,
  });
  const recetas = useQuery({
    queryKey: ["lista", "recetas"],
    queryFn: () => backend.rpc<LineaReceta[]>("panel_list", { p_kind: "recetas" }),
    enabled: esSupervisor,
  });
  const rpc = useMutation({
    mutationFn: ({ fn, args }: { fn: string; args: Record<string, unknown> }) =>
      backend.rpc(fn, args),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["lista"] }),
  });

  // Compra
  const [compra, setCompra] = useState({
    itemCode: "POLLO-ENTERO",
    qty: "",
    totalCost: "",
    supplier: "",
    pounds: "",
  });
  const [foto, setFoto] = useState<File | null>(null);
  const [msgCompra, setMsgCompra] = useState<{ error: string | null; ok: string | null }>({
    error: null,
    ok: null,
  });

  async function registrarCompra(e: FormEvent) {
    e.preventDefault();
    const datos = {
      itemCode: compra.itemCode,
      qty: Number(compra.qty),
      totalCost: Number(compra.totalCost),
      supplier: compra.supplier,
      pounds: compra.pounds ? Number(compra.pounds) : undefined,
    };
    const error = primerError(purchaseSchema.safeParse(datos));
    if (error) {
      setMsgCompra({ error, ok: null });
      return;
    }
    try {
      const photoPath = foto
        ? await backend.uploadReceiptPhoto(`compras/${crypto.randomUUID()}.jpg`, foto)
        : null;
      await rpc.mutateAsync({
        fn: "register_purchase",
        args: {
          p_item_code: datos.itemCode,
          p_qty: datos.qty,
          p_total_cost: datos.totalCost,
          p_supplier: datos.supplier.trim(),
          p_pounds: datos.pounds ?? null,
          p_photo_path: photoPath,
        },
      });
      setMsgCompra({ error: null, ok: "Compra registrada" });
    } catch (err) {
      setMsgCompra({ error: err instanceof Error ? err.message : String(err), ok: null });
    }
  }

  // Corte
  const [pollos, setPollos] = useState("");
  const [piezas, setPiezas] = useState<Piezas>({ ALA: 0, PIERNA: 0, MUSLO: 0, PECHUGA: 0 });
  const [msgCorte, setMsgCorte] = useState<{ error: string | null; ok: string | null }>({
    error: null,
    ok: null,
  });

  function proponer(n: string) {
    setPollos(n);
    const k = Number(n) || 0;
    setPiezas({ ALA: 2 * k, PIERNA: 2 * k, MUSLO: 2 * k, PECHUGA: 2 * k });
  }

  async function registrarCorte(e: FormEvent) {
    e.preventDefault();
    const datos = { chickens: Number(pollos), pieces: piezas };
    const error = primerError(cutSchema.safeParse(datos));
    if (error) {
      setMsgCorte({ error, ok: null });
      return;
    }
    try {
      await rpc.mutateAsync({
        fn: "register_cut",
        args: { p_chickens: datos.chickens, p_pieces: piezas },
      });
      setMsgCorte({ error: null, ok: "Corte registrado" });
    } catch (err) {
      setMsgCorte({ error: err instanceof Error ? err.message : String(err), ok: null });
    }
  }

  // Recetas
  const [producto, setProducto] = useState("");
  const [lineas, setLineas] = useState<Array<{ itemCode: string; qty: string }>>([]);
  const [msgReceta, setMsgReceta] = useState<{ error: string | null; ok: string | null }>({
    error: null,
    ok: null,
  });

  function elegirProducto(code: string) {
    setProducto(code);
    setLineas(
      (recetas.data ?? [])
        .filter((l) => l.product_code === code)
        .map((l) => ({ itemCode: l.item_code, qty: String(l.qty) })),
    );
  }

  async function guardarReceta(e: FormEvent) {
    e.preventDefault();
    const validas = lineas
      .map((l) => ({ itemCode: l.itemCode, qty: Number(l.qty) }))
      .filter((l) => l.itemCode && l.qty > 0);
    const error = primerError(recipeSchema.safeParse({ productCode: producto, lines: validas }));
    if (error) {
      setMsgReceta({ error, ok: null });
      return;
    }
    try {
      await rpc.mutateAsync({
        fn: "upsert_recipe",
        args: {
          p_product_code: producto,
          p_lines: validas.map((l) => ({ item_code: l.itemCode, qty: l.qty })),
        },
      });
      setMsgReceta({ error: null, ok: "Receta guardada" });
    } catch (err) {
      setMsgReceta({ error: err instanceof Error ? err.message : String(err), ok: null });
    }
  }

  const items = stock.data ?? [];

  return (
    <main className="bg-background text-foreground min-h-screen space-y-6 p-4">
      <h1 className="text-primary text-2xl font-bold">Inventario</h1>

      <section aria-label="Existencias" className="space-y-2">
        <h2 className="text-xl font-bold">Existencias</h2>
        {stock.isPending && <p>Cargando…</p>}
        <table className="w-full max-w-3xl text-left">
          <thead>
            <tr>
              <th>Código</th>
              <th>Ítem</th>
              <th>Existencia</th>
              <th>Costo promedio</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr
                key={i.code}
                className={cn(Number(i.qty) < Number(i.min_stock) && "text-destructive font-bold")}
              >
                <td>{i.code}</td>
                <td>{i.name}</td>
                <td>{Number(i.qty)}</td>
                <td>{formatLempiras(Number(i.avg_cost))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {esSupervisor && (
        <>
          <section aria-label="Registrar compra" className="max-w-md space-y-2">
            <h2 className="text-xl font-bold">Registrar compra</h2>
            <form className="space-y-2" onSubmit={registrarCompra} noValidate>
              <label className="flex flex-col">
                Ítem
                <select
                  className="border-border rounded border p-2"
                  value={compra.itemCode}
                  onChange={(e) => setCompra({ ...compra, itemCode: e.target.value })}
                >
                  <option value="POLLO-ENTERO">POLLO-ENTERO · Pollo entero</option>
                  {items
                    .filter((i) => i.code !== "POLLO-ENTERO")
                    .map((i) => (
                      <option key={i.code} value={i.code}>
                        {i.code} · {i.name}
                      </option>
                    ))}
                </select>
              </label>
              {(
                [
                  ["qty", "Cantidad"],
                  ["totalCost", "Costo total (L)"],
                  ["supplier", "Proveedor"],
                  ["pounds", "Libras"],
                ] as const
              ).map(([k, etiqueta]) => (
                <label key={k} className="flex flex-col">
                  {etiqueta}
                  <input
                    inputMode={k === "supplier" ? "text" : "decimal"}
                    className="border-border rounded border p-2"
                    value={compra[k]}
                    onChange={(e) => setCompra({ ...compra, [k]: e.target.value })}
                  />
                </label>
              ))}
              <label className="flex flex-col">
                Foto del comprobante (opcional)
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setFoto(e.target.files?.[0] ?? null)}
                />
              </label>
              <button type="submit" className={buttonVariants()}>
                Registrar compra
              </button>
              <Mensaje {...msgCompra} />
            </form>
          </section>

          <section aria-label="Corte" className="max-w-md space-y-2">
            <h2 className="text-xl font-bold">Corte</h2>
            <form className="space-y-2" onSubmit={registrarCorte} noValidate>
              <label className="flex flex-col">
                Pollos a cortar
                <input
                  inputMode="numeric"
                  className="border-border rounded border p-2"
                  value={pollos}
                  onChange={(e) => proponer(e.target.value.replace(/\D/g, ""))}
                />
              </label>
              {PIEZAS.map((p) => (
                <label key={p} className="flex items-center gap-2">
                  <span className="w-24">{p}</span>
                  <input
                    aria-label={`Piezas ${p}`}
                    inputMode="numeric"
                    className="border-border w-24 rounded border p-2"
                    value={piezas[p]}
                    onChange={(e) =>
                      setPiezas({ ...piezas, [p]: Number(e.target.value.replace(/\D/g, "")) })
                    }
                  />
                </label>
              ))}
              <button type="submit" className={buttonVariants()}>
                Registrar corte
              </button>
              <Mensaje {...msgCorte} />
            </form>
          </section>

          <section aria-label="Recetas" className="max-w-md space-y-2">
            <h2 className="text-xl font-bold">Recetas</h2>
            <form className="space-y-2" onSubmit={guardarReceta} noValidate>
              <label className="flex flex-col">
                Producto
                <select
                  className="border-border rounded border p-2"
                  value={producto}
                  onChange={(e) => elegirProducto(e.target.value)}
                >
                  <option value="">— Elija —</option>
                  {(productos.data ?? []).map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {lineas.map((l, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    aria-label={`Ítem de la línea ${i + 1}`}
                    className="border-border w-36 rounded border p-2"
                    value={l.itemCode}
                    onChange={(e) =>
                      setLineas(
                        lineas.map((x, j) =>
                          j === i ? { ...x, itemCode: e.target.value.toUpperCase() } : x,
                        ),
                      )
                    }
                  />
                  <input
                    aria-label={`Cantidad de la línea ${i + 1}`}
                    inputMode="decimal"
                    className="border-border w-20 rounded border p-2"
                    value={l.qty}
                    onChange={(e) =>
                      setLineas(lineas.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))
                    }
                  />
                </div>
              ))}
              <div className="flex gap-2">
                <button
                  type="button"
                  className={buttonVariants({ variant: "ghost" })}
                  onClick={() => setLineas([...lineas, { itemCode: "", qty: "1" }])}
                >
                  Agregar línea
                </button>
                <button type="submit" className={buttonVariants()} disabled={!producto}>
                  Guardar receta
                </button>
              </div>
              <Mensaje {...msgReceta} />
            </form>
          </section>
        </>
      )}
    </main>
  );
}
