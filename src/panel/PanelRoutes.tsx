import { QueryClientProvider } from "@tanstack/react-query";
import { NavLink, Route, Routes } from "react-router-dom";
import { queryClient } from "@/lib/backend";
import { cn } from "@/lib/utils";
import { AdminPage } from "@/panel/AdminPage";
import { DashboardPage } from "@/panel/DashboardPage";
import { InventoryPage } from "@/panel/InventoryPage";
import { PanelGuard, usePanelUser } from "@/panel/PanelGuard";

function Navegacion() {
  const { role } = usePanelUser();
  const enlace = ({ isActive }: { isActive: boolean }) =>
    cn(
      "rounded px-3 py-2 font-bold",
      isActive ? "bg-accent text-accent-foreground" : "text-primary-foreground",
    );
  return (
    <nav aria-label="Panel" className="bg-primary flex flex-wrap gap-2 px-4 py-2">
      <NavLink to="/panel" end className={enlace}>
        Tablero
      </NavLink>
      <NavLink to="/panel/inventario" className={enlace}>
        Inventario
      </NavLink>
      {role === "supervisor" && (
        <NavLink to="/panel/administracion" className={enlace}>
          Administración
        </NavLink>
      )}
    </nav>
  );
}

function SoloSupervisor({ children }: { children: React.ReactNode }) {
  const { role } = usePanelUser();
  if (role !== "supervisor") {
    return (
      <main className="p-6">
        <h1 className="text-primary text-2xl font-bold">Administración</h1>
        <p role="alert">Solo el supervisor puede administrar.</p>
      </main>
    );
  }
  return <>{children}</>;
}

export function PanelRoutes() {
  return (
    <QueryClientProvider client={queryClient}>
      <PanelGuard>
        <Navegacion />
        <Routes>
          <Route index element={<DashboardPage />} />
          <Route path="inventario" element={<InventoryPage />} />
          <Route
            path="administracion"
            element={
              <SoloSupervisor>
                <AdminPage />
              </SoloSupervisor>
            }
          />
        </Routes>
      </PanelGuard>
    </QueryClientProvider>
  );
}
