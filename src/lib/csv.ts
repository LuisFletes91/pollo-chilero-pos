// CSV para el contador: UTF-8 con BOM (Excel lo abre con tildes correctas), coma, CRLF y comillas
// dobles según RFC 4180.
export type CsvColumn<T> = { key: keyof T & string; header: string };

function celda(v: unknown): string {
  const s =
    v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv<T extends Record<string, unknown>>(
  rows: T[],
  columns: CsvColumn<T>[],
): string {
  const lineas = [columns.map((c) => celda(c.header)).join(",")];
  for (const r of rows) {
    lineas.push(columns.map((c) => celda(r[c.key])).join(","));
  }
  return String.fromCharCode(0xfeff) + lineas.join("\r\n") + "\r\n";
}

export function downloadCsv(nombre: string, texto: string): void {
  const blob = new Blob([texto], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre.endsWith(".csv") ? nombre : `${nombre}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
