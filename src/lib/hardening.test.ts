import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { amountInWords, buildInvoiceLines, type FiscalInvoice } from "@/lib/fiscal-invoice";

function factura(parcial: Partial<FiscalInvoice> = {}): FiscalInvoice {
  return {
    emisor: {
      nombreComercial: "POLLO CHILERO",
      razonSocial: "Pollo Chilero S. de R.L.",
      rtn: "08011999000001",
      direccion: "Aldea El Ocotal, Olanchito, Yoro",
      telefono: "2400-0000",
      correo: "ventas@pollochilero.hn",
    },
    cai: "ABC123-DEF456-789012-345678-901234-56",
    rangoInicial: "001-001-01-00000001",
    rangoFinal: "001-001-01-00005000",
    fechaLimite: "2027-12-31",
    numero: "001-001-01-00000001",
    fecha: "2027-01-15 10:00",
    lineas: [{ qty: 1, name: "Combo familiar", unitPrice: 1150, isvRate: 0.15 }],
    ...parcial,
  };
}

describe("factura SAR (preparada, apagada)", () => {
  it("contiene todos los campos del art. 10 y el total en letras", () => {
    const lineas = buildInvoiceLines(factura());
    const texto = lineas.join("\n");
    for (const esperado of [
      "RTN: 08011999000001",
      "CAI: ABC123",
      "001-001-01-00000001 al 001-001-01-00005000",
      "Fecha límite de emisión: 2027-12-31",
      "ORIGINAL: CLIENTE",
      "COPIA: EMISOR",
      "CONSUMIDOR FINAL",
      "MIL CIENTO CINCUENTA LEMPIRAS CON 00/100",
    ]) {
      expect(texto).toContain(esperado);
    }
    const numero = lineas.find((l) => l.startsWith("No.: "))?.slice(5) ?? "";
    expect(numero).toMatch(/^\d{3}-\d{3}-\d{2}-\d{8}$/);
    const gravado = lineas.find((l) => l.startsWith("GRAVADO 15%")) ?? "";
    const isv = lineas.find((l) => l.startsWith("ISV 15%")) ?? "";
    expect(gravado).toContain("L 1,000.00");
    expect(isv).toContain("L 150.00");
    for (const l of lineas) expect(l.length).toBeLessThanOrEqual(48);
  });

  it("más de L 10,000.00 sin identidad del cliente → IDENTIDAD_REQUERIDA", () => {
    expect(() =>
      buildInvoiceLines(
        factura({ lineas: [{ qty: 1, name: "Evento", unitPrice: 10_500, isvRate: 0.15 }] }),
      ),
    ).toThrow("IDENTIDAD_REQUERIDA");
    expect(() =>
      buildInvoiceLines(
        factura({
          lineas: [{ qty: 1, name: "Evento", unitPrice: 10_500, isvRate: 0.15 }],
          cliente: { nombre: "Juan Pérez", identidad: "0801-1990-00001" },
        }),
      ),
    ).not.toThrow();
  });

  it("monto en letras", () => {
    expect(amountInWords(1150)).toBe("MIL CIENTO CINCUENTA LEMPIRAS CON 00/100");
    expect(amountInWords(209.5)).toBe("DOSCIENTOS NUEVE LEMPIRAS CON 50/100");
    expect(amountInWords(21000)).toBe("VEINTIUN MIL LEMPIRAS CON 00/100");
  });
});

describe("cabeceras de seguridad", () => {
  it("public/_headers contiene las 6 cabeceras", () => {
    const h = readFileSync("public/_headers", "utf8");
    for (const c of [
      "Content-Security-Policy",
      "Strict-Transport-Security",
      "X-Frame-Options: DENY",
      "Referrer-Policy",
      "X-Content-Type-Options: nosniff",
      "Permissions-Policy",
    ]) {
      expect(h).toContain(c);
    }
  });
});
