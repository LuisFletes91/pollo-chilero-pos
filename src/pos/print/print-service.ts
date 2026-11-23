import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { db, getMeta, type SaleRow } from "@/pos/db";
import { enqueueEvent } from "@/pos/outbox";
import { encodeLines } from "@/pos/print/escpos";
import { buildReceiptLines } from "@/pos/print/receipt";
import { ReceiptPrintView } from "@/pos/print/ReceiptPrintView";
import { getRememberedPort, isWebSerialSupported, writeBytes } from "@/pos/print/serial";

// Impresión del recibo. Modo "serial": bytes ESC/POS a la ITP250 por Web Serial. Si no hay soporte,
// no hay puerto o falla, cae al modo "navegador" (window.print con la vista de 80 mm).
// La gaveta NO tiene conexión con el sistema: nunca se envía pulso de apertura.
type PrinterSettings = { modo: "serial" | "navegador"; baudios: number; columnas: number };

let raiz: Root | null = null;

function imprimirConNavegador(lines: string[]): void {
  let contenedor = document.getElementById("recibo-impresion");
  if (!contenedor) {
    contenedor = document.createElement("div");
    contenedor.id = "recibo-impresion";
    document.body.appendChild(contenedor);
    raiz = createRoot(contenedor);
  }
  raiz ??= createRoot(contenedor);
  const r = raiz;
  flushSync(() => r.render(createElement(ReceiptPrintView, { lines })));
  window.print();
}

export async function receiptLinesFor(sale: SaleRow, copy: boolean): Promise<string[]> {
  const [cajero, caja] = await Promise.all([
    db.staff.get(sale.cashierId),
    getMeta<string>("deviceLabel"),
  ]);
  return buildReceiptLines(sale, {
    copy,
    cashierName: cajero?.displayName ?? "",
    deviceLabel: caja ?? "Caja",
  });
}

export async function printSale(
  sale: SaleRow,
  opts: { copy: boolean },
): Promise<"serial" | "navegador"> {
  const lines = await receiptLinesFor(sale, opts.copy);
  const ajustes = (await db.settings.get("printer"))?.value as PrinterSettings | undefined;
  if ((ajustes?.modo ?? "serial") === "serial" && isWebSerialSupported()) {
    try {
      const puerto = await getRememberedPort();
      if (puerto) {
        await writeBytes(puerto, encodeLines(lines, { cut: true }), ajustes?.baudios ?? 9600);
        return "serial";
      }
    } catch {
      // cae al navegador
    }
  }
  imprimirConNavegador(lines);
  return "navegador";
}

export async function reprintSale(sale: SaleRow, staffId: string): Promise<void> {
  await printSale(sale, { copy: true });
  await enqueueEvent("reimpresion", staffId, { reprint_id: crypto.randomUUID(), sale_id: sale.id });
}
