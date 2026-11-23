import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { getBackend, resetBackendForTests } from "@/lib/backend";
import { parseEnv } from "@/lib/env";
import { BackendError, formatLempiras, toBackendError, toLocalHN } from "@/lib/utils";

beforeEach(() => {
  resetBackendForTests();
});

describe("parseEnv", () => {
  it.each(["", "no-es-url"])("con VITE_SUPABASE_URL = %j lanza un error que la nombra", (url) => {
    expect(() =>
      parseEnv({ VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: "clave" }),
    ).toThrow(/VITE_SUPABASE_URL/);
  });
});

describe("backends", () => {
  it("crea los backends pos y panel con .env.test sin llamar fetch", () => {
    const espia = vi.spyOn(globalThis, "fetch");
    const pos = getBackend("pos");
    const panel = getBackend("panel");
    expect(pos).toBeTruthy();
    expect(panel).toBeTruthy();
    expect(pos).not.toBe(panel);
    expect(getBackend("pos")).toBe(pos);
    expect(espia).not.toHaveBeenCalled();
  });

  it("normaliza 'CODIGO_INVALIDO: x' a BackendError con code CODIGO_INVALIDO", () => {
    const e = toBackendError({ message: "CODIGO_INVALIDO: x" });
    expect(e).toBeInstanceOf(BackendError);
    expect(e.code).toBe("CODIGO_INVALIDO");
    expect(toBackendError(new TypeError("Failed to fetch")).code).toBe("RED");
  });
});

describe("utilidades", () => {
  it("formatLempiras usa coma de miles y 2 decimales", () => {
    expect(formatLempiras(1234.5)).toBe("L 1,234.50");
    expect(formatLempiras(0)).toBe("L 0.00");
  });

  it("toLocalHN resta 6 horas a UTC", () => {
    expect(toLocalHN("2026-11-22T16:00:00.000Z")).toEqual({ fecha: "2026-11-22", hora: "10:00" });
  });
});

describe("App sigue montando", () => {
  it.each([
    ["/pos", /Caja/],
    ["/panel", /Panel de socios/],
  ])("en %s muestra su encabezado", (ruta, nombre) => {
    render(
      <MemoryRouter initialEntries={[ruta]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: nombre })).toBeTruthy();
  });
});
