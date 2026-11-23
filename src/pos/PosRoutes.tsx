import { Route, Routes } from "react-router-dom";

function PosInicio() {
  return (
    <main className="bg-background text-foreground min-h-screen p-6">
      <h1 className="text-primary text-3xl font-bold">Caja</h1>
      <p className="text-muted-foreground mt-2">Caja lista para configurarse</p>
    </main>
  );
}

export function PosRoutes() {
  return (
    <Routes>
      <Route index element={<PosInicio />} />
    </Routes>
  );
}
