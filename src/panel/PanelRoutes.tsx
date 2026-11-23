import { QueryClientProvider } from "@tanstack/react-query";
import { NavLink, Route, Routes } from "react-router-dom";
import { queryClient } from "@/lib/backend";
import { cn } from "@/lib/utils";
import { DashboardPage } from "@/panel/DashboardPage";
import { PanelGuard } from "@/panel/PanelGuard";

function Navegacion() {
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
    </nav>
  );
}

export function PanelRoutes() {
  return (
    <QueryClientProvider client={queryClient}>
      <PanelGuard>
        <Navegacion />
        <Routes>
          <Route index element={<DashboardPage />} />
        </Routes>
      </PanelGuard>
    </QueryClientProvider>
  );
}
