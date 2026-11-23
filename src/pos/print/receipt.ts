import { formatLempiras, toLocalHN } from "@/lib/utils";
import type { SaleRow } from "@/pos/db";

// Plantilla del "RECIBO DE VENTA" interno (48 columnas, térmica de 80 mm). No es factura: la facturación
// SAR está preparada pero apagada hasta que el negocio la active.
export const COLUMNAS = 48;
const LINEA = "-".repeat(COLUMNAS);

function centrar(texto: string): string {
  const t = texto.slice(0, COLUMNAS);
  return " ".repeat(Math.floor((COLUMNAS - t.length) / 2)) + t;
}

// Izquierda + derecha alineada; si no cabe, recorta la izquierda.
function dos(izq: string, der: string): string {
  const espacio = COLUMNAS - der.length - 1;
  const i = izq.length > espacio ? izq.slice(0, espacio) : izq;
  return i + " ".repeat(COLUMNAS - i.length - der.length) + der;
}

export function buildReceiptLines(
  sale: SaleRow,
  opts: { copy: boolean; cashierName: string; deviceLabel: string },
): string[] {
  const { fecha, hora } = toLocalHN(sale.createdAt);
  const lineas: string[] = [];
  if (opts.copy) lineas.push(centrar("*** COPIA ***"));
  lineas.push(
    centrar("POLLO CHILERO"),
    centrar("Orgullo Catracho"),
    centrar("Aldea El Ocotal, Olanchito, Yoro"),
    centrar("RECIBO DE VENTA"),
    `No.: ${sale.receiptCode}`,
    dos(`Fecha: ${fecha}  ${hora}`, `Caja: ${opts.deviceLabel}`),
    `Cajero: ${opts.cashierName}`.slice(0, COLUMNAS),
    `Pedido: ${sale.orderType === "comer_aqui" ? "Comer aquí" : "Para llevar"}`,
    LINEA,
  );
  for (const l of sale.lines) {
    lineas.push(dos(`${l.qty} x ${l.name}`, formatLempiras(l.qty * l.unitPrice)));
  }
  lineas.push(
    LINEA,
    dos("TOTAL", formatLempiras(sale.total)),
    dos("ISV incluido (15%)", formatLempiras(sale.isv)),
  );
  for (const p of sale.payments) {
    if (p.method === "efectivo") {
      lineas.push(dos("Efectivo", formatLempiras(p.amount)));
      const recibido = p.cashReceived ?? p.amount;
      lineas.push(dos("Recibido", formatLempiras(recibido)));
      lineas.push(dos("Cambio", formatLempiras(recibido - p.amount)));
    } else {
      lineas.push(dos("Transferencia", formatLempiras(p.amount)));
      lineas.push(`Ref.: ${p.transferReference ?? ""}`.slice(0, COLUMNAS));
    }
  }
  lineas.push(
    LINEA,
    centrar("Este documento no es una factura"),
    centrar("¡Gracias por su compra!"),
  );
  if (opts.copy) lineas.push(centrar("*** COPIA ***"));
  return lineas;
}
