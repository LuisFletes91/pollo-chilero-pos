import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { useBackend } from "@/lib/backend";
import { buttonVariants } from "@/lib/utils";
import { CashierLogin } from "@/pos/CashierLogin";
import { db, type StaffRow } from "@/pos/db";
import { exportEmergency } from "@/pos/emergency-export";
import { notifySync, startSync } from "@/pos/sync";
import { SyncIndicator } from "@/pos/SyncIndicator";
import { PairingScreen } from "@/pos/PairingScreen";
import { SaleScreen } from "@/pos/SaleScreen";
import { HardwareTestPage } from "@/pos/print/HardwareTestPage";
import { currentShift } from "@/pos/shift";
import { CloseShiftScreen, OpenShiftScreen } from "@/pos/ShiftScreens";
import { SupervisorActions } from "@/pos/SupervisorActions";

type Vista = "inicio" | "cerrar" | "acciones";

function PosInicio() {
  // undefined mientras IndexedDB responde; null si la caja no está emparejada.
  const emparejada = useLiveQuery(async () => {
    const id = await db.meta.get("deviceId");
    return id ? true : null;
  });
  const turno = useLiveQuery(async () => (await currentShift()) ?? null);
  // El cajero activo vive en estado React: al recargar se vuelve a pedir PIN.
  const [cajero, setCajero] = useState<StaffRow | null>(null);
  const [vista, setVista] = useState<Vista>("inicio");
  const [cierreTurnoId, setCierreTurnoId] = useState<string | null>(null);
  const backend = useBackend("pos");
  const pendientes = useLiveQuery(() => db.outbox.where("status").equals("pendiente").count(), []);

  // La sincronización arranca en cuanto la caja está emparejada y se detiene al salir de /pos.
  useEffect(() => {
    if (!emparejada) return;
    return startSync(backend);
  }, [emparejada, backend]);

  // Cada evento nuevo en la cola dispara un intento inmediato.
  useEffect(() => {
    if (pendientes) notifySync();
  }, [pendientes]);

  if (emparejada === undefined || turno === undefined) {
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
  // El cierre se muestra hasta "Terminar", aunque el turno ya quedó cerrado en Dexie: si no, el cajero
  // nunca vería el resultado de su conteo ciego (esperado, contado y diferencia).
  if (cierreTurnoId) {
    return (
      <CloseShiftScreen
        cashier={cajero}
        shiftId={cierreTurnoId}
        onClosed={() => {
          setCierreTurnoId(null);
          setVista("inicio");
        }}
      />
    );
  }
  if (!turno) {
    return <OpenShiftScreen cashier={cajero} onOpened={() => setVista("inicio")} />;
  }
  if (vista === "acciones") {
    return (
      <div>
        <button
          type="button"
          className={buttonVariants({ variant: "ghost" })}
          onClick={() => setVista("inicio")}
        >
          ← Volver
        </button>
        <SupervisorActions actor={cajero} shift={turno} />
      </div>
    );
  }
  return (
    <div className="bg-background min-h-screen">
      <header className="bg-primary text-primary-foreground flex flex-wrap items-center gap-3 px-4 py-2">
        <span className="text-lg font-bold">POLLO CHILERO</span>
        <span className="flex-1">
          Atiende: <strong>{cajero.displayName}</strong>
        </span>
        <button
          type="button"
          className={buttonVariants({ variant: "secondary" })}
          onClick={() => setCierreTurnoId(turno.id)}
        >
          Cerrar turno
        </button>
        <button
          type="button"
          className={buttonVariants({ variant: "secondary" })}
          onClick={() => setVista("acciones")}
        >
          Acciones de supervisor
        </button>
        <button
          type="button"
          className={buttonVariants({ variant: "secondary" })}
          onClick={() => setCajero(null)}
        >
          Cambiar cajero
        </button>
        <Link to="hardware" className="underline">
          Impresora
        </Link>
        <button type="button" className="underline" onClick={() => void exportEmergency()}>
          Exportar respaldo de emergencia
        </button>
        <div className="basis-full">
          <SyncIndicator onRetry={notifySync} />
        </div>
      </header>
      <SaleScreen cashier={cajero} shift={turno} />
    </div>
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
