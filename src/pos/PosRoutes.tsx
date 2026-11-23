import { Link, Route, Routes } from "react-router-dom";
import { HardwareTestPage } from "@/pos/print/HardwareTestPage";

function PosInicio() {
  return (
    <main className="bg-background text-foreground min-h-screen p-6">
      <h1 className="text-primary text-3xl font-bold">Caja</h1>
      <p className="text-muted-foreground mt-2">Caja lista para configurarse</p>
      <Link to="hardware" className="text-primary mt-4 inline-block font-bold underline">
        Prueba de impresora
      </Link>
    </main>
  );
}

export function PosRoutes() {
  return (
    <Routes>
      <Route index element={<PosInicio />} />
      <Route path="hardware" element={<HardwareTestPage />} />
    </Routes>
  );
}
