import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import App from "@/App";

describe("App", () => {
  it.each([
    ["/", /POLLO CHILERO/],
    ["/pos", /Caja/],
    ["/panel", /Panel de socios/],
  ])("en %s muestra el encabezado de nivel 1 correcto", (ruta, nombre) => {
    render(
      <MemoryRouter initialEntries={[ruta]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: nombre })).toBeTruthy();
  });
});
