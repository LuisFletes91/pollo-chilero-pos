import { Route, Routes } from "react-router-dom";

function PanelInicio() {
  return (
    <main className="bg-background text-foreground min-h-screen p-6">
      <h1 className="text-primary text-3xl font-bold">Panel de socios</h1>
      <p className="text-muted-foreground mt-2">Panel listo para configurarse</p>
    </main>
  );
}

export function PanelRoutes() {
  return (
    <Routes>
      <Route index element={<PanelInicio />} />
    </Routes>
  );
}
