import { cva } from "class-variance-authority";
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// "L 1,234.50" — separador de miles con coma y 2 decimales, sin Intl (igual en cualquier navegador/locale).
export function formatLempiras(n: number): string {
  const negativo = n < 0;
  const [entero = "0", decimales = "00"] = Math.abs(round2(n)).toFixed(2).split(".");
  const conMiles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negativo ? "-" : ""}L ${conMiles}.${decimales}`;
}

// Honduras: UTC-6 sin horario de verano (misma regla que app.local_ts en la BD).
export function toLocalHN(iso: string): { fecha: string; hora: string } {
  const d = new Date(new Date(iso).getTime() - 6 * 60 * 60 * 1000);
  const p = (x: number) => String(x).padStart(2, "0");
  return {
    fecha: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    hora: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
  };
}

export class BackendError extends Error {
  constructor(
    public readonly code: string, // prefijo antes de ":" del mensaje SQL, o "RED" sin conexión
    message: string,
  ) {
    super(message);
    this.name = "BackendError";
  }
}

// Normaliza un error de Supabase/red a BackendError. "CODIGO_INVALIDO: x" → code "CODIGO_INVALIDO".
export function toBackendError(error: unknown): BackendError {
  if (error instanceof BackendError) return error;
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message)
      : String(error);
  const esRed =
    error instanceof TypeError ||
    /failed to fetch|networkerror|network request failed|load failed/i.test(message);
  if (esRed) return new BackendError("RED", message);
  const m = /^([A-Z][A-Z0-9_]+):/.exec(message);
  return new BackendError(m?.[1] ?? "ERROR", message);
}

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg font-bold transition-colors disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:opacity-90",
        secondary: "bg-accent text-accent-foreground hover:opacity-90",
        danger: "bg-destructive text-white hover:opacity-90",
        ghost: "bg-transparent text-foreground hover:bg-surface",
      },
      size: {
        md: "h-10 px-4 text-base",
        lg: "h-14 px-6 text-lg",
        pos: "min-h-18 min-w-18 text-lg font-bold",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);
