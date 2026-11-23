import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useBackend } from "@/lib/backend";
import { downloadCsv, toCsv } from "@/lib/csv";
import { buttonVariants, toLocalHN } from "@/lib/utils";
import { type ZReport, ZReportView } from "@/panel/ZReportView";

type Cierre = { fecha: string; estado: string; z: ZReport | null; z_hash: string | null };

const EXPORTES: Array<{
  kind: string;
  titulo: string;
  columnas: Array<{ key: string; header: string }>;
}> = [
  {
    kind: "ventas",
    titulo: "Ventas",
    columnas: [
      { key: "recibo", header: "Recibo" },
      { key: "fecha", header: "Fecha" },
      { key: "hora", header: "Hora" },
      { key: "cajero", header: "Cajero" },
      { key: "tipo_pedido", header: "Tipo de pedido" },
      { key: "total", header: "Total" },
      { key: "isv", header: "ISV" },
      { key: "estado", header: "Estado" },
    ],
  },
  {
    kind: "movimientos",
    titulo: "Movimientos de inventario",
    columnas: [
      { key: "fecha", header: "Fecha" },
      { key: "item", header: "Ítem" },
      { key: "tipo", header: "Tipo" },
      { key: "cantidad", header: "Cantidad" },
      { key: "costo_unitario", header: "Costo unitario" },
      { key: "referencia", header: "Referencia" },
      { key: "usuario", header: "Usuario" },
    ],
  },
  {
    kind: "cierres",
    titulo: "Cierres",
    columnas: [
      { key: "fecha", header: "Fecha" },
      { key: "estado", header: "Estado" },
      { key: "z_hash", header: "Hash del Z" },
    ],
  },
];

// Reportes para socios y supervisor: cierres con su Z (solo lectura) y exportes CSV para el contador.
export function ReportsPage() {
  const backend = useBackend("panel");
  const hoy = toLocalHN(new Date().toISOString()).fecha;
  const [desde, setDesde] = useState(
    toLocalHN(new Date(Date.now() - 6 * 86_400_000).toISOString()).fecha,
  );
  const [hasta, setHasta] = useState(hoy);
  const cierres = useQuery({
    queryKey: ["lista", "cierres", desde, hasta],
    queryFn: () =>
      backend.rpc<Cierre[]>("panel_list", { p_kind: "cierres", p_from: desde, p_to: hasta }),
  });

  async function exportar(kind: string, columnas: Array<{ key: string; header: string }>) {
    const filas = await backend.rpc<Array<Record<string, unknown>>>("panel_list", {
      p_kind: kind,
      p_from: desde,
      p_to: hasta,
    });
    downloadCsv(`${kind}-${desde}-a-${hasta}`, toCsv(filas, columnas));
  }

  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-4">
      <h1 className="text-primary text-2xl font-bold">Reportes</h1>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col">
          Desde
          <input
            type="date"
            className="border-border rounded border p-2"
            value={desde}
            onChange={(e) => setDesde(e.target.value)}
          />
        </label>
        <label className="flex flex-col">
          Hasta
          <input
            type="date"
            className="border-border rounded border p-2"
            value={hasta}
            onChange={(e) => setHasta(e.target.value)}
          />
        </label>
        {EXPORTES.map((x) => (
          <button
            key={x.kind}
            type="button"
            className={buttonVariants({ variant: "secondary" })}
            onClick={() => void exportar(x.kind, x.columnas)}
          >
            Exportar {x.titulo} (CSV)
          </button>
        ))}
      </div>
      {cierres.data?.length === 0 && <p>Sin cierres en el rango.</p>}
      <div className="space-y-4">
        {(cierres.data ?? [])
          .filter((c) => c.z)
          .map((c) => (
            <ZReportView key={c.fecha} z={c.z as ZReport} zHash={c.z_hash} />
          ))}
      </div>
    </main>
  );
}
