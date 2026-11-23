import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useState } from "react";
import { buttonVariants, cn, formatLempiras, round2 } from "@/lib/utils";
import {
  addItem,
  type CartLine,
  cartTotals,
  cashChange,
  type OrderType,
  type PaymentInput,
  registerSale,
  setQty,
  validatePayments,
} from "@/pos/cart";
import { db, type ShiftRow, type StaffRow } from "@/pos/db";
import { NumPad } from "@/pos/NumPad";
import { printSale, reprintSale } from "@/pos/print/print-service";

type Metodo = "efectivo" | "transferencia" | "mixto";

function pagosDe(metodo: Metodo, total: number, monto: string, referencia: string): PaymentInput[] {
  const efectivo = Number(monto || "0");
  if (metodo === "efectivo") {
    return [{ method: "efectivo", amount: total, cashReceived: efectivo }];
  }
  if (metodo === "transferencia") {
    return [{ method: "transferencia", amount: total, transferReference: referencia }];
  }
  const resto = round2(total - efectivo);
  return [
    { method: "efectivo", amount: efectivo, cashReceived: efectivo },
    { method: "transferencia", amount: resto, transferReference: referencia },
  ];
}

export function SaleScreen({ cashier, shift }: { cashier: StaffRow; shift: ShiftRow }) {
  const categorias = useLiveQuery(() => db.categories.orderBy("sortOrder").toArray(), []);
  const [categoria, setCategoria] = useState<string | null>(null);
  const activa = categoria ?? categorias?.[0]?.code ?? null;
  const productos = useLiveQuery(
    async () =>
      activa
        ? (await db.products.where("categoryCode").equals(activa).toArray())
            .filter((p) => p.active)
            .sort((a, b) => a.sortOrder - b.sortOrder)
        : [],
    [activa],
  );
  const [carrito, setCarrito] = useState<CartLine[]>([]);
  const [tipo, setTipo] = useState<OrderType | null>(null);
  const [cobrando, setCobrando] = useState(false);
  const [metodo, setMetodo] = useState<Metodo>("efectivo");
  const [monto, setMonto] = useState("");
  const [referencia, setReferencia] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { total, isv } = useMemo(() => cartTotals(carrito), [carrito]);
  const pagos = pagosDe(metodo, total, monto, referencia);
  const invalido = validatePayments(total, pagos);
  const cambio = metodo === "efectivo" ? cashChange(total, Number(monto || "0")) : 0;

  async function confirmar() {
    if (!tipo || invalido) return;
    setError(null);
    try {
      const venta = await registerSale({
        cart: carrito,
        orderType: tipo,
        payments: pagos,
        cashier,
        shift,
      });
      setCarrito([]);
      setTipo(null);
      setCobrando(false);
      setMonto("");
      setReferencia("");
      setAviso(`Recibo ${venta.receiptCode} registrado`);
      // La venta ya quedó guardada; si la impresión falla, se puede reimprimir.
      await printSale(venta, { copy: false }).catch(() =>
        setAviso(`Recibo ${venta.receiptCode} registrado (no se pudo imprimir: use Reimprimir)`),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function reimprimirUltimo() {
    const ultima = await db.sales.orderBy("receiptNumber").last();
    if (!ultima) return;
    if (!window.confirm(`¿Reimprimir ${ultima.receiptCode} como COPIA?`)) return;
    await reprintSale(ultima, cashier.id);
    setAviso(`Copia de ${ultima.receiptCode} impresa`);
  }

  return (
    <main className="bg-background text-foreground flex min-h-screen gap-4 p-4">
      <h1 className="sr-only">Caja — Venta</h1>
      <section className="flex-1 space-y-4">
        <div role="tablist" aria-label="Categorías" className="flex flex-wrap gap-2">
          {(categorias ?? []).map((c) => (
            <button
              key={c.code}
              type="button"
              role="tab"
              aria-selected={c.code === activa}
              className={cn(
                "rounded-lg px-4 py-3",
                c.code === activa
                  ? "bg-accent text-accent-foreground text-xl font-bold"
                  : "bg-surface",
              )}
              onClick={() => setCategoria(c.code)}
            >
              {c.name}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
          {(productos ?? []).map((p) => (
            <button
              key={p.id}
              type="button"
              className="bg-primary text-primary-foreground flex min-h-18 min-w-18 flex-col items-center justify-center rounded-lg p-2 text-center font-bold"
              onClick={() => {
                setCarrito((c) => addItem(c, p));
                setAviso(null);
              }}
            >
              <span>{p.name}</span>
              <span>{formatLempiras(p.price)}</span>
            </button>
          ))}
        </div>
      </section>

      <aside aria-label="Carrito" className="bg-surface w-96 space-y-3 rounded-lg p-4">
        <ul className="space-y-2">
          {carrito.map((l) => (
            <li key={l.productId} className="flex items-center justify-between gap-2">
              <span className="flex-1">{l.name}</span>
              <button
                type="button"
                aria-label={`Quitar uno de ${l.name}`}
                className={buttonVariants({ variant: "ghost" })}
                onClick={() => setCarrito((c) => setQty(c, l.productId, l.qty - 1))}
              >
                −
              </button>
              <span aria-label={`Cantidad de ${l.name}`}>{l.qty}</span>
              <button
                type="button"
                aria-label={`Agregar uno de ${l.name}`}
                className={buttonVariants({ variant: "ghost" })}
                onClick={() => setCarrito((c) => setQty(c, l.productId, l.qty + 1))}
              >
                +
              </button>
            </li>
          ))}
        </ul>
        <p aria-label="Total" className="text-5xl font-bold">
          {formatLempiras(total)}
        </p>
        <p aria-label="ISV incluido" className="text-muted-foreground">
          ISV incluido: {formatLempiras(isv)}
        </p>
        <div role="radiogroup" aria-label="Tipo de pedido" className="flex gap-2">
          {(
            [
              ["comer_aqui", "Comer aquí"],
              ["para_llevar", "Para llevar"],
            ] as const
          ).map(([v, etiqueta]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={tipo === v}
              className={buttonVariants({
                variant: tipo === v ? "secondary" : "ghost",
                size: "lg",
              })}
              onClick={() => setTipo(v)}
            >
              {etiqueta}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={cn(buttonVariants({ size: "pos" }), "w-full")}
          disabled={carrito.length === 0 || !tipo}
          onClick={() => setCobrando(true)}
        >
          Cobrar
        </button>
        <button
          type="button"
          className={cn(buttonVariants({ variant: "ghost" }), "w-full")}
          onClick={() => void reimprimirUltimo()}
        >
          Reimprimir último
        </button>
        {aviso && (
          <p role="status" className="text-success font-bold">
            {aviso}
          </p>
        )}
      </aside>

      {cobrando && (
        <div
          role="dialog"
          aria-label="Cobro"
          className="fixed inset-0 flex items-center justify-center bg-black/40"
        >
          <div className="bg-surface w-[32rem] space-y-3 rounded-lg p-6">
            <p className="text-3xl font-bold">Total: {formatLempiras(total)}</p>
            <div className="flex gap-2">
              {(
                [
                  ["efectivo", "Efectivo"],
                  ["transferencia", "Transferencia"],
                  ["mixto", "Mixto"],
                ] as const
              ).map(([v, etiqueta]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={metodo === v}
                  className={buttonVariants({ variant: metodo === v ? "secondary" : "ghost" })}
                  onClick={() => {
                    setMetodo(v);
                    setMonto("");
                  }}
                >
                  {etiqueta}
                </button>
              ))}
            </div>
            {metodo !== "transferencia" && (
              <div className="space-y-2">
                <p>
                  {metodo === "efectivo" ? "Efectivo recibido" : "Monto en efectivo"}:{" "}
                  <strong aria-label="Monto ingresado">
                    {formatLempiras(Number(monto || "0"))}
                  </strong>
                </p>
                <NumPad value={monto} onChange={setMonto} exact={total} />
              </div>
            )}
            {metodo !== "efectivo" && (
              <label className="flex flex-col gap-1">
                Referencia de la transferencia
                <input
                  className="border-border rounded border p-2"
                  value={referencia}
                  onChange={(e) => setReferencia(e.target.value)}
                />
              </label>
            )}
            {metodo === "efectivo" && cambio >= 0 && monto !== "" && (
              <p aria-label="Cambio" className="text-4xl font-bold">
                Cambio: {formatLempiras(cambio)}
              </p>
            )}
            {invalido && monto !== "" && <p className="text-muted-foreground">{invalido}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                className={buttonVariants({ size: "lg" })}
                disabled={invalido !== null}
                onClick={() => void confirmar()}
              >
                Confirmar
              </button>
              <button
                type="button"
                className={buttonVariants({ variant: "ghost", size: "lg" })}
                onClick={() => setCobrando(false)}
              >
                Cancelar
              </button>
            </div>
            {error && (
              <p role="alert" className="text-destructive font-bold">
                {error}
              </p>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
