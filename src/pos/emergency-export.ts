import { toLocalHN } from "@/lib/utils";
import { db } from "@/pos/db";

// Respaldo de emergencia: si la PC falla o no hay internet por días, el supervisor descarga lo que la
// caja aún tiene localmente (cola, ventas, turnos y metadatos) para entregarlo y recuperarlo.
export async function buildEmergencyExport(): Promise<{
  exportado_en: string;
  meta: unknown[];
  outbox: unknown[];
  sales: unknown[];
  shifts: unknown[];
}> {
  const [meta, outbox, sales, shifts] = await Promise.all([
    db.meta.toArray(),
    db.outbox.toArray(),
    db.sales.toArray(),
    db.shifts.toArray(),
  ]);
  return { exportado_en: new Date().toISOString(), meta, outbox, sales, shifts };
}

export async function exportEmergency(): Promise<Blob> {
  const datos = await buildEmergencyExport();
  const blob = new Blob([JSON.stringify(datos, null, 2)], { type: "application/json" });
  if (typeof URL.createObjectURL === "function" && typeof document !== "undefined") {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `respaldo-caja-${toLocalHN(datos.exportado_en).fecha}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return blob;
}
