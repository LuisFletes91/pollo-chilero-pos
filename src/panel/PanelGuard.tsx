import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext } from "react";
import { useBackend } from "@/lib/backend";
import { buttonVariants, toBackendError } from "@/lib/utils";
import { LoginScreen, MfaScreen } from "@/panel/AuthScreens";

export type PanelUser = { staffId: string; displayName: string; role: "socio" | "supervisor" };

const PanelUserContext = createContext<PanelUser | null>(null);

export function usePanelUser(): PanelUser {
  const u = useContext(PanelUserContext);
  if (!u) throw new Error("usePanelUser fuera de PanelGuard");
  return u;
}

function Cargando() {
  return (
    <main className="bg-background text-foreground min-h-screen p-6">
      <h1 className="text-primary text-3xl font-bold">Panel de socios</h1>
      <p className="text-muted-foreground mt-2">Cargando…</p>
    </main>
  );
}

// Sin sesión → login; sesión aal1 → verificación TOTP; aal2 → panel_whoami y el contenido.
export function PanelGuard({ children }: { children: ReactNode }) {
  const backend = useBackend("panel");
  const qc = useQueryClient();
  const sesion = useQuery({ queryKey: ["session"], queryFn: () => backend.getSession() });
  const aal2 = sesion.data?.aal === "aal2" && !sesion.data.isAnonymous;
  const quien = useQuery({
    queryKey: ["whoami"],
    queryFn: () =>
      backend.rpc<{ staff_id: string; display_name: string; role: "socio" | "supervisor" }>(
        "panel_whoami",
      ),
    enabled: aal2,
    retry: false,
  });

  const refrescar = () => void qc.invalidateQueries();

  if (sesion.isPending) return <Cargando />;
  if (!sesion.data || sesion.data.isAnonymous) return <LoginScreen onSignedIn={refrescar} />;
  if (!aal2) return <MfaScreen onVerified={refrescar} />;
  if (quien.isPending) return <Cargando />;
  if (quien.isError) {
    const err = toBackendError(quien.error);
    return (
      <main className="bg-background text-foreground min-h-screen space-y-3 p-6">
        <h1 className="text-primary text-3xl font-bold">Panel de socios</h1>
        <p role="alert" className="text-destructive font-bold">
          {err.code === "NO_AUTORIZADO" ? "Su usuario no tiene acceso al panel" : err.message}
        </p>
        <button
          type="button"
          className={buttonVariants()}
          onClick={() =>
            void backend
              .signOut()
              .then(() => qc.clear())
              .then(refrescar)
          }
        >
          Cerrar sesión
        </button>
      </main>
    );
  }
  const u = quien.data;
  return (
    <PanelUserContext.Provider
      value={{ staffId: u.staff_id, displayName: u.display_name, role: u.role }}
    >
      {children}
    </PanelUserContext.Provider>
  );
}
