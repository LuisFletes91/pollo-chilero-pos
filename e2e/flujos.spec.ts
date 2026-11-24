import { type BrowserContext, expect, type Page, test } from "@playwright/test";

// Flujos críticos contra el build e2e-mock (backend simulado en el navegador, estado en localStorage).
// Un solo contexto compartido: cada prueba parte del estado que dejó la anterior.
test.describe.serial("flujos críticos", () => {
  let context: BrowserContext;
  let caja: Page;
  let panel: Page;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ baseURL: "http://127.0.0.1:4174" });
    // La impresión real no aplica en pruebas: window.print no abre diálogo.
    await context.addInitScript(() => {
      window.print = () => {};
    });
    caja = await context.newPage();
  });

  test.afterAll(async () => {
    await context.close();
  });

  async function teclearPin(page: Page, pin: string) {
    for (const d of pin) {
      await page.getByRole("button", { name: d, exact: true }).click();
    }
  }

  test("(a) venta sin conexión y luego sincronización", async () => {
    await caja.goto("/pos");
    await expect(caja.getByRole("heading", { name: "Caja — Emparejar esta caja" })).toBeVisible();
    await caja.getByLabel("Código de emparejamiento").fill("MOCK2345");
    await caja.getByRole("button", { name: "Emparejar" }).click();

    await expect(caja.getByRole("heading", { name: "Caja — ¿Quién atiende?" })).toBeVisible();
    await caja.getByRole("button", { name: "Ana" }).click();
    await teclearPin(caja, "1111");

    await expect(caja.getByRole("heading", { name: "Caja — Abrir turno" })).toBeVisible();
    for (let i = 0; i < 3; i++) await caja.getByRole("button", { name: "Más L 100.00" }).click();
    for (let i = 0; i < 4; i++) await caja.getByRole("button", { name: "Más L 50.00" }).click();
    await caja.getByLabel("Supervisor que aprueba").selectOption({ label: "Carlos" });
    await caja.getByLabel("PIN del supervisor").fill("2222");
    await caja.getByRole("button", { name: "Abrir turno" }).click();

    const estado = caja.getByRole("status").filter({ hasText: "pendientes" });
    // Antes de cortar la red, el evento de apertura de turno debe estar aplicado en el servidor simulado.
    await caja.waitForFunction(
      () => JSON.parse(localStorage.getItem("pc-mock-state") ?? "{}").eventos?.["1"] === "aplicado",
      undefined,
      { timeout: 20_000 },
    );
    await expect(estado).toContainText("Sincronizado · 0 pendientes", { timeout: 20_000 });

    await context.setOffline(true);
    await caja.getByRole("tab", { name: "Pollo en piezas" }).click();
    await caja.getByRole("button", { name: /4 piezas de pollo/ }).click();
    await caja.getByRole("radio", { name: "Comer aquí" }).click();
    await caja.getByRole("button", { name: "Cobrar" }).click();
    await caja.getByRole("button", { name: "Exacto" }).click();
    await caja.getByRole("button", { name: "Confirmar" }).click();
    await expect(caja.getByText("Recibo R-00000001 registrado")).toBeVisible();
    await expect(estado).toContainText("Sin conexión · 1 pendientes", { timeout: 20_000 });

    await context.setOffline(false);
    await caja.getByRole("button", { name: "Reintentar ahora" }).click();
    await expect(estado).toContainText("Sincronizado · 0 pendientes", { timeout: 20_000 });
  });

  test("(b) anulación en caja y aprobación en el panel", async () => {
    await caja.getByRole("button", { name: "Acciones de supervisor" }).click();
    await caja.getByRole("button", { name: "Solicitar anulación" }).click();
    await caja.getByLabel("Motivo de la anulación").fill("Cliente canceló el pedido");
    await caja.getByRole("button", { name: "Confirmar anulación" }).click();
    await expect(caja.getByText("Anulación pendiente de aprobación")).toBeVisible();
    await caja.getByRole("button", { name: "← Volver" }).click();
    await expect(caja.getByRole("status").filter({ hasText: "pendientes" })).toContainText(
      "Sincronizado · 0 pendientes",
      { timeout: 20_000 },
    );

    panel = await context.newPage();
    await panel.goto("/panel");
    await panel.getByLabel("Correo").fill("supervisor@prueba.hn");
    await panel.getByLabel("Contraseña").fill("prueba1234");
    await panel.getByRole("button", { name: "Entrar" }).click();
    await panel.getByLabel("Código de 6 dígitos").fill("000000");
    await panel.getByRole("button", { name: "Verificar" }).click();

    const pendientes = panel.getByRole("region", { name: "Anulaciones pendientes" });
    await expect(pendientes).toContainText("R-00000001");
    await pendientes.getByRole("button", { name: "Aprobar" }).click();
    await expect(panel.getByText("Anulación aprobada: la venta quedó anulada")).toBeVisible();
    await expect(panel.getByRole("region", { name: "Control" })).toContainText("Anulaciones: 1");
  });

  test("(c) cierre ciego del día y reporte Z", async () => {
    await caja.getByRole("button", { name: "Cerrar turno" }).click();
    await expect(caja.getByText(/Esperado/)).toHaveCount(0);
    for (let i = 0; i < 5; i++) await caja.getByRole("button", { name: "Más L 100.00" }).click();
    await caja.getByRole("button", { name: "Enviar conteo" }).click();
    // El esperado aparece solo después de enviar (cierre ciego). La cifra oficial es la del Z en el servidor.
    await expect(caja.getByText(/^Esperado: L /)).toBeVisible();
    await caja.getByRole("button", { name: "Terminar" }).click();
    await caja.waitForFunction(
      () => JSON.parse(localStorage.getItem("pc-mock-state") ?? "{}").turnoCerrado === true,
      undefined,
      { timeout: 20_000 },
    );

    await panel.getByRole("link", { name: "Cierre del día" }).click();
    await panel.getByRole("button", { name: "Iniciar cierre" }).click();
    const siguiente = panel.getByRole("button", { name: "Siguiente" });

    await expect(panel.getByRole("region", { name: "Efectivo" })).toBeVisible();
    await expect(panel.getByText(/esperado/i)).toHaveCount(0);
    await panel.getByLabel("Cantidad de L 500.00").fill("1");
    await panel.getByRole("button", { name: "Guardar conteo de efectivo" }).click();
    await expect(siguiente).toBeEnabled();
    await siguiente.click();

    await panel.getByLabel("Conteo de ALA").fill("0");
    await panel.getByRole("button", { name: "Guardar conteo de inventario" }).click();
    await expect(siguiente).toBeEnabled();
    await siguiente.click();

    await expect(panel.getByText("Sin transferencias pendientes del día.")).toBeVisible();
    await expect(siguiente).toBeEnabled();
    await siguiente.click();

    await panel.getByLabel("Monto entregado (L)").fill("500");
    await panel.getByLabel("Quién recibe").fill("Carlos");
    await panel.getByRole("button", { name: "Guardar ingreso" }).click();
    await expect(siguiente).toBeEnabled();
    await siguiente.click();

    await panel.getByLabel("PIN del supervisor").fill("2222");
    await panel.getByRole("button", { name: "Firmar y cerrar el día" }).click();
    await expect(panel.getByRole("heading", { name: /Reporte Z/ })).toBeVisible();
    await expect(panel.getByText("Esperado: L 500.00")).toBeVisible();
    await expect(panel.getByRole("button", { name: /Editar/ })).toHaveCount(0);
  });
});
