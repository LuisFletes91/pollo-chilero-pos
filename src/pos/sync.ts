import type { Backend } from "@/lib/backend";
import { toBackendError } from "@/lib/utils";
import { db, getMeta, type OutboxRow, setMeta } from "@/pos/db";
import { pullSnapshot } from "@/pos/device";

// Motor de sincronización: envía la cola en orden de clientSeq, lotes de 25, un solo vuelo a la vez.
// El servidor es idempotente por (device_id, client_seq): reenviar nunca duplica.
export const LOTE = 25;
export type EstadoSync = "sincronizado" | "sincronizando" | "sin_conexion" | "error";
export type SyncState = {
  estado: EstadoSync;
  pendientes: number;
  rechazados: number;
  ultimaSincronizacion?: string;
  ultimoError?: string;
  proximoIntentoSegundos?: number;
};

type Resultado = {
  client_seq: number;
  estado: "aplicado" | "duplicado" | "rechazado";
  error?: string;
};

export function retryDelaySeconds(attempts: number): number {
  return Math.min(2 ** Math.max(1, attempts), 300);
}

async function contar(): Promise<{ pendientes: number; rechazados: number }> {
  const [pendientes, rechazados] = await Promise.all([
    db.outbox.where("status").anyOf("pendiente", "enviando").count(),
    db.outbox.where("status").equals("rechazado").count(),
  ]);
  return { pendientes, rechazados };
}

async function guardarEstado(parcial: Partial<SyncState>): Promise<SyncState> {
  const previo = (await getMeta<SyncState>("syncState")) ?? {
    estado: "sincronizado",
    pendientes: 0,
    rechazados: 0,
  };
  const c = await contar();
  const nuevo: SyncState = { ...previo, ...c, ...parcial };
  await setMeta("syncState", nuevo);
  return nuevo;
}

function sobre(e: OutboxRow) {
  return {
    client_seq: e.clientSeq,
    event_id: e.eventId,
    type: e.type,
    staff_id: e.staffId,
    client_created_at: e.clientCreatedAt,
    payload: e.payload,
  };
}

let enVuelo: Promise<SyncState> | null = null;

export function syncOnce(backend: Backend): Promise<SyncState> {
  enVuelo ??= ejecutar(backend).finally(() => {
    enVuelo = null;
  });
  return enVuelo;
}

async function ejecutar(backend: Backend): Promise<SyncState> {
  for (;;) {
    const lote = await db.outbox.where("status").equals("pendiente").sortBy("clientSeq");
    const enviar = lote.slice(0, LOTE);
    if (enviar.length === 0) break;
    await guardarEstado({ estado: "sincronizando" });
    await db.outbox.bulkUpdate(
      enviar.map((e) => ({ key: e.clientSeq, changes: { status: "enviando" as const } })),
    );
    let resultados: Resultado[];
    try {
      const r = await backend.rpc<{ resultados: Resultado[] }>("pos_push_events", {
        p_events: enviar.map(sobre),
      });
      resultados = r.resultados;
    } catch (e) {
      const err = toBackendError(e);
      await db.outbox.bulkUpdate(
        enviar.map((ev) => ({
          key: ev.clientSeq,
          changes: {
            status: "pendiente" as const,
            attempts: ev.attempts + 1,
            lastError: err.message,
          },
        })),
      );
      const intentos = Math.max(...enviar.map((ev) => ev.attempts + 1));
      return guardarEstado({
        estado: err.code === "RED" ? "sin_conexion" : "error",
        ultimoError: err.message,
        proximoIntentoSegundos: retryDelaySeconds(intentos),
      });
    }
    const ahora = new Date().toISOString();
    await db.outbox.bulkUpdate(
      resultados.map((r) => ({
        key: r.client_seq,
        changes:
          r.estado === "rechazado"
            ? { status: "rechazado" as const, lastError: r.error ?? "rechazado", ackedAt: ahora }
            : { status: r.estado, ackedAt: ahora },
      })),
    );
    // Un evento enviado sin resultado (no debería ocurrir) vuelve a pendiente.
    const vistos = new Set(resultados.map((r) => r.client_seq));
    const sinRespuesta = enviar.filter((e) => !vistos.has(e.clientSeq));
    if (sinRespuesta.length > 0) {
      await db.outbox.bulkUpdate(
        sinRespuesta.map((e) => ({ key: e.clientSeq, changes: { status: "pendiente" as const } })),
      );
      break;
    }
  }
  const c = await contar();
  const ultimoRechazo = c.rechazados
    ? (await db.outbox.where("status").equals("rechazado").last())?.lastError
    : undefined;
  return guardarEstado({
    estado: c.rechazados > 0 ? "error" : "sincronizado",
    ultimaSincronizacion: new Date().toISOString(),
    ultimoError: ultimoRechazo,
    proximoIntentoSegundos: undefined,
  });
}

// Arranca la sincronización: cada 15 s, al volver la red, tras cada encolado (notifySync) y con
// reintento exponencial (2, 4, 8 … 300 s) si no hay conexión. Pide la instantánea cada 5 min.
let notificar: (() => void) | null = null;

export function notifySync(): void {
  notificar?.();
}

export function startSync(backend: Backend): () => void {
  let detenido = false;
  let reintento: ReturnType<typeof setTimeout> | null = null;

  const correr = async () => {
    if (detenido) return;
    if (reintento) {
      clearTimeout(reintento);
      reintento = null;
    }
    const s = await syncOnce(backend);
    if (!detenido && s.proximoIntentoSegundos) {
      reintento = setTimeout(() => void correr(), s.proximoIntentoSegundos * 1000);
    }
  };

  notificar = () => void correr();
  const intervalo = setInterval(() => void correr(), 15_000);
  const instantanea = setInterval(() => void pullSnapshot(backend).catch(() => undefined), 300_000);
  const enLinea = () => void correr();
  globalThis.addEventListener?.("online", enLinea);
  void correr();

  return () => {
    detenido = true;
    notificar = null;
    clearInterval(intervalo);
    clearInterval(instantanea);
    if (reintento) clearTimeout(reintento);
    globalThis.removeEventListener?.("online", enLinea);
  };
}
