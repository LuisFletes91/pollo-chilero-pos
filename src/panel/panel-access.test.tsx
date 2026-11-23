import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import type { Backend, Session } from "@/lib/backend";
import { queryClient, resetBackendForTests } from "@/lib/backend";

const fake = {
  rpc: vi.fn(),
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  listTotpFactors: vi.fn(),
  enrollTotp: vi.fn(),
  verifyTotp: vi.fn(),
  uploadReceiptPhoto: vi.fn(),
} satisfies Record<keyof Backend, ReturnType<typeof vi.fn>>;

vi.mock("@/lib/backend-impl", () => ({ createBackendImpl: () => fake }));

const RESUMEN = {
  venta_total: 329,
  recibos: 2,
  ticket_promedio: 164.5,
  por_hora: [{ hora: 10, monto: 329 }],
  por_categoria: [{ categoria: "Combos familiares", monto: 209 }],
  por_forma_pago: { efectivo: 329, transferencia: 0 },
  diferencias_caja: [],
  merma_piezas: [],
  anulaciones: { cantidad: 1, monto: 25 },
  reimpresiones: 0,
  aperturas_sin_venta: 0,
  cajas: [{ id: "d-1", label: "Caja 1", last_seen_at: "2026-11-22T16:00:00.000Z" }],
};

function preparar(session: Session | null, role: "socio" | "supervisor" = "socio") {
  fake.getSession.mockResolvedValue(session);
  fake.rpc.mockImplementation(async (fn: string, args?: Record<string, unknown>) => {
    if (fn === "panel_whoami") return { staff_id: "s-1", display_name: "Socio Uno", role };
    if (fn === "panel_summary") return RESUMEN;
    if (fn === "panel_list") {
      if (args?.p_kind === "alertas")
        return [
          {
            id: 7,
            kind: "anulacion",
            severity: "media",
            message: "Anulación de R-00000003",
            created_at: "",
          },
        ];
      if (args?.p_kind === "transferencias_pendientes")
        return [
          { payment_id: "pay-1", receipt_code: "R-00000004", amount: 120, reference: "BAC-1" },
        ];
      if (args?.p_kind === "anulaciones_pendientes")
        return [
          {
            void_id: "void-1",
            receipt_code: "R-00000005",
            total: 25,
            reason: "Error",
            requested_by: "Ana",
          },
        ];
    }
    return null;
  });
}

function panel() {
  render(
    <MemoryRouter initialEntries={["/panel"]}>
      <App />
    </MemoryRouter>,
  );
}

const AAL2: Session = { userId: "u-1", aal: "aal2", isAnonymous: false };

beforeEach(() => {
  resetBackendForTests();
  queryClient.clear();
  vi.resetAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("acceso al panel", () => {
  it("sin sesión muestra Iniciar sesión y ningún monto", async () => {
    preparar(null);
    panel();
    expect(await screen.findByText("Iniciar sesión")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Panel de socios" })).toBeTruthy();
    expect(screen.queryByText(/L \d/)).toBeNull();
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("aal1 sin factores muestra el QR y el campo de 6 dígitos, sin tablero", async () => {
    preparar({ userId: "u-1", aal: "aal1", isAnonymous: false });
    fake.listTotpFactors.mockResolvedValue([]);
    fake.enrollTotp.mockResolvedValue({ factorId: "f-1", qrCodeSvg: "<svg/>", secret: "ABC" });
    panel();
    expect(await screen.findByAltText("Código QR para el autenticador")).toBeTruthy();
    const campo = screen.getByLabelText("Código de 6 dígitos") as HTMLInputElement;
    expect(campo.maxLength).toBe(6);
    expect(campo.getAttribute("autocomplete")).toBe("one-time-code");
    expect(fake.rpc).not.toHaveBeenCalledWith("panel_summary", expect.anything());
  });

  it("socio aal2 ve el tablero sin botones de decisión", async () => {
    preparar(AAL2, "socio");
    panel();
    expect(await screen.findByText("L 329.00")).toBeTruthy();
    expect(screen.getByLabelText("Recibos").textContent).toContain("2");
    expect(screen.getByLabelText("Ticket promedio").textContent).toContain("L 164.50");
    expect(await screen.findByText("Anulación de R-00000003")).toBeTruthy();
    expect(await screen.findByText(/R-00000004/)).toBeTruthy();
    for (const nombre of ["Confirmar", "Rechazar", "Aprobar", "Reconocer"]) {
      expect(screen.queryByRole("button", { name: nombre })).toBeNull();
    }
  });

  it("supervisor aal2 decide con botones que llaman las RPC con los ids", async () => {
    preparar(AAL2, "supervisor");
    vi.spyOn(window, "prompt").mockReturnValue("No llegó a la cuenta");
    panel();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar" }));
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith("confirm_transfer", { p_payment_id: "pay-1" }),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Rechazar" })[0] as HTMLElement);
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith("reject_transfer", {
        p_payment_id: "pay-1",
        p_reason: "No llegó a la cuenta",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Aprobar" }));
    await waitFor(() =>
      expect(fake.rpc).toHaveBeenCalledWith("decide_void", {
        p_void_id: "void-1",
        p_approve: true,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Reconocer" }));
    await waitFor(() => expect(fake.rpc).toHaveBeenCalledWith("ack_alert", { p_alert_id: 7 }));
  });

  it("vuelve a consultar panel_summary a los 60 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    preparar(AAL2, "socio");
    panel();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const llamadas = () => fake.rpc.mock.calls.filter((c) => c[0] === "panel_summary").length;
    expect(llamadas()).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(llamadas()).toBe(2);
  });
});
