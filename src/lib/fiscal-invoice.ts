import { formatLempiras, round2 } from "@/lib/utils";

// Plantilla de FACTURA SAR (Acuerdo 481-2017, art. 10). PREPARADA Y APAGADA: ninguna pantalla la usa
// mientras fiscal_config.activo = false. Se activa cuando el negocio obtenga autorización de autoimpresor.
export type FiscalInvoice = {
  emisor: {
    nombreComercial: string;
    razonSocial: string;
    rtn: string;
    direccion: string;
    telefono: string;
    correo: string;
  };
  cai: string;
  rangoInicial: string; // NNN-NNN-NN-NNNNNNNN
  rangoFinal: string;
  fechaLimite: string; // AAAA-MM-DD
  numero: string; // NNN-NNN-NN-NNNNNNNN
  fecha: string; // AAAA-MM-DD HH:MM
  cliente?: { nombre?: string; rtn?: string; identidad?: string };
  lineas: Array<{ qty: number; name: string; unitPrice: number; isvRate: 0 | 0.15 | 0.18 }>;
};

const COLUMNAS = 48;
const LINEA = "-".repeat(COLUMNAS);
const NUMERO_FISCAL = /^\d{3}-\d{3}-\d{2}-\d{8}$/;

function centrar(t: string): string {
  const s = t.slice(0, COLUMNAS);
  return " ".repeat(Math.floor((COLUMNAS - s.length) / 2)) + s;
}

function dos(izq: string, der: string): string {
  const espacio = COLUMNAS - der.length - 1;
  const i = izq.length > espacio ? izq.slice(0, espacio) : izq;
  return i + " ".repeat(COLUMNAS - i.length - der.length) + der;
}

const UNIDADES = [
  "",
  "UNO",
  "DOS",
  "TRES",
  "CUATRO",
  "CINCO",
  "SEIS",
  "SIETE",
  "OCHO",
  "NUEVE",
  "DIEZ",
  "ONCE",
  "DOCE",
  "TRECE",
  "CATORCE",
  "QUINCE",
  "DIECISÉIS",
  "DIECISIETE",
  "DIECIOCHO",
  "DIECINUEVE",
  "VEINTE",
  "VEINTIUNO",
  "VEINTIDÓS",
  "VEINTITRÉS",
  "VEINTICUATRO",
  "VEINTICINCO",
  "VEINTISÉIS",
  "VEINTISIETE",
  "VEINTIOCHO",
  "VEINTINUEVE",
];
const DECENAS = [
  "",
  "",
  "",
  "TREINTA",
  "CUARENTA",
  "CINCUENTA",
  "SESENTA",
  "SETENTA",
  "OCHENTA",
  "NOVENTA",
];
const CENTENAS = [
  "",
  "CIENTO",
  "DOSCIENTOS",
  "TRESCIENTOS",
  "CUATROCIENTOS",
  "QUINIENTOS",
  "SEISCIENTOS",
  "SETECIENTOS",
  "OCHOCIENTOS",
  "NOVECIENTOS",
];

function menorQueMil(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  const c = Math.floor(n / 100);
  const r = n % 100;
  const partes: string[] = [];
  if (c > 0) partes.push(CENTENAS[c] ?? "");
  if (r > 0 && r < 30) partes.push(UNIDADES[r] ?? "");
  else if (r >= 30) {
    const d = Math.floor(r / 10);
    const u = r % 10;
    partes.push(u ? `${DECENAS[d]} Y ${UNIDADES[u]}` : (DECENAS[d] ?? ""));
  }
  return partes.join(" ");
}

function entero(n: number): string {
  if (n === 0) return "CERO";
  const millones = Math.floor(n / 1_000_000);
  const miles = Math.floor((n % 1_000_000) / 1000);
  const resto = n % 1000;
  const partes: string[] = [];
  if (millones > 0) partes.push(millones === 1 ? "UN MILLÓN" : `${menorQueMil(millones)} MILLONES`);
  if (miles > 0) partes.push(miles === 1 ? "MIL" : `${menorQueMil(miles)} MIL`);
  if (resto > 0) partes.push(menorQueMil(resto));
  return partes.join(" ").replace(/UNO MIL/g, "UN MIL");
}

// 1150 → "MIL CIENTO CINCUENTA LEMPIRAS CON 00/100"
export function amountInWords(n: number): string {
  const total = round2(n);
  const lempiras = Math.floor(total);
  const centavos = Math.round((total - lempiras) * 100);
  return `${entero(lempiras)} LEMPIRAS CON ${String(centavos).padStart(2, "0")}/100`;
}

export function buildInvoiceLines(f: FiscalInvoice): string[] {
  for (const n of [f.numero, f.rangoInicial, f.rangoFinal]) {
    if (!NUMERO_FISCAL.test(n)) throw new Error(`NUMERO_FISCAL_INVALIDO: ${n}`);
  }
  let total = 0;
  const base = { 0.15: 0, 0.18: 0 } as Record<string, number>;
  let exento = 0;
  for (const l of f.lineas) {
    const t = round2(l.qty * l.unitPrice);
    total += t;
    if (l.isvRate === 0) exento += t;
    else base[String(l.isvRate)] = (base[String(l.isvRate)] ?? 0) + round2(t / (1 + l.isvRate));
  }
  total = round2(total);
  if (total > 10_000 && !f.cliente?.identidad?.trim()) {
    throw new Error(
      "IDENTIDAD_REQUERIDA: ventas mayores a L 10,000.00 requieren nombre e identidad del cliente",
    );
  }
  const g15 = round2(base["0.15"] ?? 0);
  const g18 = round2(base["0.18"] ?? 0);
  const isv15 = round2(g15 * 0.15);
  const isv18 = round2(g18 * 0.18);

  const cliente = f.cliente?.nombre?.trim() ? f.cliente.nombre.trim() : "CONSUMIDOR FINAL";
  const lineas = [
    centrar(f.emisor.nombreComercial),
    centrar(f.emisor.razonSocial),
    centrar(`RTN: ${f.emisor.rtn}`),
    centrar(f.emisor.direccion),
    centrar(`Tel.: ${f.emisor.telefono}  ${f.emisor.correo}`),
    centrar("FACTURA"),
    `No.: ${f.numero}`,
    `CAI: ${f.cai}`.slice(0, COLUMNAS),
    "Rango autorizado:",
    `${f.rangoInicial} al ${f.rangoFinal}`,
    `Fecha límite de emisión: ${f.fechaLimite}`,
    `Fecha: ${f.fecha}`,
    `Cliente: ${cliente}`.slice(0, COLUMNAS),
  ];
  if (f.cliente?.rtn) lineas.push(`RTN cliente: ${f.cliente.rtn}`);
  if (f.cliente?.identidad) lineas.push(`Identidad: ${f.cliente.identidad}`);
  lineas.push(LINEA);
  for (const l of f.lineas) {
    lineas.push(dos(`${l.qty} x ${l.name}`, formatLempiras(l.qty * l.unitPrice)));
  }
  lineas.push(
    LINEA,
    dos("GRAVADO 15%", formatLempiras(g15)),
    dos("ISV 15%", formatLempiras(isv15)),
    dos("GRAVADO 18%", formatLempiras(g18)),
    dos("ISV 18%", formatLempiras(isv18)),
    dos("EXENTO", formatLempiras(exento)),
    dos("TOTAL", formatLempiras(total)),
    amountInWords(total).slice(0, COLUMNAS),
    dos("ORIGINAL: CLIENTE", "COPIA: EMISOR"),
  );
  return lineas;
}
