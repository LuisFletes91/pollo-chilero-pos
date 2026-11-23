import ReceiptPrinterEncoder from "@point-of-sale/receipt-printer-encoder";
import { toLocalHN } from "@/lib/utils";

// ESC/POS para la Nenotech ITP250 (80 mm, 48 columnas). La gaveta NO tiene conexión con el sistema y se
// abre a mano (decisión del usuario, 2026-11-23): nunca se envía pulso ESC p.
export function createEncoder(columns = 48): ReceiptPrinterEncoder {
  return new ReceiptPrinterEncoder({ language: "esc-pos", columns });
}

export function encodeLines(lines: string[], opts: { cut: boolean }): Uint8Array {
  let e = createEncoder().initialize().codepage("auto");
  for (const l of lines) {
    e = e.line(l);
  }
  if (opts.cut) {
    e = e.cut("partial");
  }
  return e.encode();
}

export function testTicketLines(now = new Date()): string[] {
  const { fecha, hora } = toLocalHN(now.toISOString());
  return [
    "POLLO CHILERO",
    "PRUEBA DE IMPRESORA",
    `${fecha} ${hora}`,
    "Ñandú áéíóú — L 1,234.50",
    "-".repeat(48),
  ];
}

export function buildTestTicket(now = new Date()): Uint8Array {
  return encodeLines(testTicketLines(now), { cut: true });
}
