import { z } from "zod";

// Única lectura de import.meta.env en todo el proyecto. Las dos variables son públicas por diseño
// (la seguridad la dan RLS y las RPC); ninguna clave secreta llega al navegador.
const esquema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

export type Env = z.infer<typeof esquema>;

export function parseEnv(raw: Record<string, unknown>): Env {
  const r = esquema.safeParse(raw);
  if (!r.success) {
    const nombre = r.error.issues[0]?.path[0];
    throw new Error(`Variable de entorno inválida: ${String(nombre ?? "desconocida")}`);
  }
  return r.data;
}

export const env: Env = parseEnv(import.meta.env);
