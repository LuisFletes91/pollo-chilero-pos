import { useLiveQuery } from "dexie-react-hooks";
import { cn, toLocalHN } from "@/lib/utils";
import { db } from "@/pos/db";
import type { EstadoSync, SyncState } from "@/pos/sync";

const TEXTO: Record<EstadoSync, string> = {
  sincronizado: "Sincronizado",
  sincronizando: "Sincronizando…",
  sin_conexion: "Sin conexión",
  error: "Error",
};
const COLOR: Record<EstadoSync, string> = {
  sincronizado: "bg-success text-white",
  sincronizando: "bg-accent text-accent-foreground",
  sin_conexion: "bg-warning text-white",
  error: "bg-destructive text-white",
};

export function SyncIndicator({ onRetry }: { onRetry: () => void }) {
  const datos = useLiveQuery(async () => {
    const s = (await db.meta.get("syncState"))?.value as SyncState | undefined;
    const persistido = (await db.meta.get("storagePersisted"))?.value;
    return { s, persistido };
  }, []);
  const s: SyncState = datos?.s ?? { estado: "sincronizado", pendientes: 0, rechazados: 0 };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        role="status"
        aria-live="polite"
        className={cn("rounded px-3 py-1 font-bold", COLOR[s.estado])}
      >
        {TEXTO[s.estado]} · {s.pendientes} pendientes
        {s.rechazados > 0 && ` · ${s.rechazados} rechazados`}
        {s.ultimaSincronizacion &&
          ` · Última sincronización ${toLocalHN(s.ultimaSincronizacion).hora}`}
      </span>
      {s.estado === "error" && s.ultimoError && <span className="text-sm">{s.ultimoError}</span>}
      <button type="button" className="underline" onClick={onRetry}>
        Reintentar ahora
      </button>
      {datos?.persistido === false && (
        <span className="text-sm font-bold">
          El navegador puede borrar datos: no limpie el historial
        </span>
      )}
    </div>
  );
}
