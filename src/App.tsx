import { Link, Navigate, Route, Routes } from "react-router-dom";
import { PosRoutes } from "@/pos/PosRoutes";
import { PanelRoutes } from "@/panel/PanelRoutes";

function Inicio() {
  return (
    <main className="bg-background text-foreground flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <h1 className="text-primary text-4xl font-bold">POLLO CHILERO</h1>
      <p className="text-muted-foreground text-lg font-bold">Orgullo Catracho</p>
      <nav className="flex flex-wrap justify-center gap-4">
        <Link
          to="/pos"
          className="bg-primary text-primary-foreground rounded-lg px-10 py-6 text-2xl font-bold"
        >
          Caja
        </Link>
        <Link
          to="/panel"
          className="bg-primary text-primary-foreground rounded-lg px-10 py-6 text-2xl font-bold"
        >
          Panel de socios
        </Link>
      </nav>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Inicio />} />
      <Route path="/pos/*" element={<PosRoutes />} />
      <Route path="/panel/*" element={<PanelRoutes />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
