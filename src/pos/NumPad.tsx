import { buttonVariants } from "@/lib/utils";

// Teclado numérico en pantalla para montos. "Exacto" pone el total pendiente.
const TECLAS = ["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "←"] as const;

export function NumPad({
  value,
  onChange,
  exact,
}: {
  value: string;
  onChange: (v: string) => void;
  exact?: number;
}) {
  function pulsar(t: string) {
    if (t === "←") {
      onChange(value.slice(0, -1));
      return;
    }
    if (t === "." && value.includes(".")) return;
    const nuevo = value + t;
    if (!/^\d{0,6}(\.\d{0,2})?$/.test(nuevo)) return;
    onChange(nuevo);
  }

  return (
    <div className="grid max-w-xs grid-cols-3 gap-2">
      {TECLAS.map((t) => (
        <button
          key={t}
          type="button"
          aria-label={t === "←" ? "Borrar" : t === "." ? "Punto" : t}
          className={buttonVariants({ variant: "ghost", size: "pos" })}
          onClick={() => pulsar(t)}
        >
          {t}
        </button>
      ))}
      {exact !== undefined && (
        <button
          type="button"
          className={`${buttonVariants({ variant: "secondary", size: "pos" })} col-span-3`}
          onClick={() => onChange(exact.toFixed(2))}
        >
          Exacto
        </button>
      )}
    </div>
  );
}
