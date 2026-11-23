// Vista de respaldo del recibo para window.print(): solo se ve al imprimir (ver @media print en index.css).
export function ReceiptPrintView({ lines }: { lines: string[] }) {
  return <pre className="receipt-80mm">{lines.join("\n")}</pre>;
}
