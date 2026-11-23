import { useLiveQuery } from "dexie-react-hooks";
import { Link, Route, Routes } from "react-router-dom";
import { db } from "@/pos/db";
import { PairingScreen } from "@/pos/PairingScreen";
import { HardwareTestPage } from "@/pos/print/HardwareTestPage";

function PosInicio() {
  // undefined mientras IndexedDB responde; null si la caja no está emparejada.
  const estado = useLiveQuery(async () => {
    const id = await db.meta.get("deviceId");
    if (!id) return null;
    const label = await db.meta.get("deviceLabel");
    return { label: String(label?.value ?? "") };
  });

  if (estado === undefined) {
    return (
      <main className="bg-background text-foreground min-h-screen p-6">
        <h1 className="text-primary text-3xl font-bold">Caja</h1>
        <p className="text-muted-foreground mt-2">Cargando…</p>
      </main>
    );
  }
  if (estado === null) {
    return <PairingScreen />;
  }
  return (
    <main className="bg-background text-foreground min-h-screen p-6">
      <h1 className="text-primary text-3xl font-bold">Caja</h1>
      <p className="mt-2">Caja emparejada: {estado.label}</p>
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
