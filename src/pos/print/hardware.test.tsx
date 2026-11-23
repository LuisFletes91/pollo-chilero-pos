import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { buildTestTicket } from "@/pos/print/escpos";
import { HardwareTestPage } from "@/pos/print/HardwareTestPage";
import { isWebSerialSupported } from "@/pos/print/serial";

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("bytes ESC/POS", () => {
  it("el ticket de prueba inicializa (ESC @) y corta (GS V)", () => {
    const h = hex(buildTestTicket());
    expect(h).toContain("1b40");
    expect(h).toContain("1d56");
  });

  it("el ticket de prueba no envía pulso de gaveta (ESC p): la gaveta se abre a mano", () => {
    expect(hex(buildTestTicket())).not.toContain("1b70");
  });
});

describe("sin Web Serial", () => {
  it("isWebSerialSupported es false y el respaldo del navegador imprime una vez", () => {
    expect("serial" in navigator).toBe(false);
    expect(isWebSerialSupported()).toBe(false);
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const { container } = render(
      <MemoryRouter>
        <HardwareTestPage />
      </MemoryRouter>,
    );
    const respaldo = screen.getByRole("button", { name: "Imprimir con el navegador (respaldo)" });
    expect((respaldo as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(respaldo);
    expect(container.querySelector(".receipt-80mm")?.textContent).toContain("PRUEBA DE IMPRESORA");
    expect(print).toHaveBeenCalledTimes(1);
  });
});
