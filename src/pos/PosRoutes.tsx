import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { buttonVariants } from "@/lib/utils";
import { CashierLogin } from "@/pos/CashierLogin";
import { db, type StaffRow } from "@/pos/db";
import { PairingScreen } from "@/pos/PairingScreen";
import { HardwareTestPage } from "@/pos/print/HardwareTestPage";

function PosInicio() {
  // undefined mientras IndexedDB responde; null si la caja no está emparejada.
  const emparejada = useLiveQuery(async () => {
    const id = await db.meta.get("deviceId");
    return id ? true : null;
  });
  // El cajero activo vive en estado React: al recargar se vuelve a pedir PIN.
  const [cajero, setCajero] = useState<StaffRow | null>(null);

  if (emparejada === undefined) {
    return (
      <main className="bg-background text-foreground min-h-screen p-6">
        <h1 className="text-primary text-3xl font-bold">Caja</h1>
        <p className="text-muted-foreground mt-2">Cargando…</p>
      </main>
    );
  }
  if (emparejada === null) {
    return <PairingScreen />;
  }
  if (!cajero) {
    return <CashierLogin onLogin={setCajero} />;
  }
  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
      <h1 className="text-primary text-3xl font-bold">Caja</h1>
      <p className="text-xl">
        Atiende: <strong>{cajero.displayName}</strong>
      </p>
      <button
        type="button"
        className={buttonVariants({ variant: "secondary", size: "lg" })}
        onClick={() => setCajero(null)}
      >
        Cambiar cajero
      </button>
      <Link to="hardware" className="text-primary block font-bold underline">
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
