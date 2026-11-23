import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Backend, BackendKind, CreateBackendImpl, Session } from "@/lib/backend";
import { env } from "@/lib/env";
import { BackendError, toBackendError } from "@/lib/utils";

// Implementación Supabase del contrato Backend. Dos clientes separados por storageKey: la sesión de la
// caja y la del panel nunca se pisan en la misma PC. Crear el cliente no hace llamadas de red.
async function sesionActual(client: SupabaseClient): Promise<Session | null> {
  const { data, error } = await client.auth.getSession();
  if (error) throw toBackendError(error);
  const user = data.session?.user;
  if (!user) return null;
  const aal = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal.error) throw toBackendError(aal.error);
  return {
    userId: user.id,
    aal: aal.data.currentLevel === "aal2" ? "aal2" : "aal1",
    isAnonymous: user.is_anonymous === true,
  };
}

async function exigirSesion(client: SupabaseClient): Promise<Session> {
  const s = await sesionActual(client);
  if (!s) throw new BackendError("SIN_SESION", "SIN_SESION: no hay sesión activa");
  return s;
}

export const createBackendImpl: CreateBackendImpl = (kind: BackendKind): Backend => {
  const client = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storageKey: kind === "pos" ? "pc-pos-auth" : "pc-panel-auth",
    },
  });

  return {
    async rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
      try {
        const { data, error } = await client.rpc(fn, args ?? {});
        if (error) throw toBackendError(error);
        return data as T;
      } catch (e) {
        throw toBackendError(e);
      }
    },
    getSession: () => sesionActual(client),
    async signInAnonymously() {
      const { error } = await client.auth.signInAnonymously();
      if (error) throw toBackendError(error);
      return exigirSesion(client);
    },
    async signInWithPassword(email, password) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw toBackendError(error);
      return exigirSesion(client);
    },
    async signOut() {
      const { error } = await client.auth.signOut();
      if (error) throw toBackendError(error);
    },
    async listTotpFactors() {
      const { data, error } = await client.auth.mfa.listFactors();
      if (error) throw toBackendError(error);
      return data.totp.map((f) => ({
        id: f.id,
        status: f.status === "verified" ? ("verified" as const) : ("unverified" as const),
      }));
    },
    async enrollTotp() {
      const { data, error } = await client.auth.mfa.enroll({ factorType: "totp" });
      if (error) throw toBackendError(error);
      return { factorId: data.id, qrCodeSvg: data.totp.qr_code, secret: data.totp.secret };
    },
    async verifyTotp(factorId, code) {
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
      if (error) throw toBackendError(error);
      return exigirSesion(client);
    },
    async uploadReceiptPhoto(path, file) {
      const { data, error } = await client.storage.from("comprobantes").upload(path, file, {
        upsert: false,
      });
      if (error) throw toBackendError(error);
      return data.path;
    },
  };
};
