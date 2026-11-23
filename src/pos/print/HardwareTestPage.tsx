import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { buttonVariants, cn } from "@/lib/utils";
import { buildTestTicket, testTicketLines } from "@/pos/print/escpos";
import {
  getRememberedPort,
  isWebSerialSupported,
  requestPrinterPort,
  type SerialPortLike,
  writeBytes,
} from "@/pos/print/serial";

const BAUDIOS = [9600, 19200, 38400, 115200] as const;

export function HardwareTestPage() {
  const soportado = isWebSerialSupported();
  const [puerto, setPuerto] = useState<SerialPortLike | null>(null);
  const [baudios, setBaudios] = useState<number>(9600);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [respaldo, setRespaldo] = useState<string | null>(null);

  useEffect(() => {
    if (!soportado) return;
    getRememberedPort().then(setPuerto, () => setPuerto(null));
  }, [soportado]);

  useEffect(() => {
    if (respaldo !== null) {
      window.print();
    }
  }, [respaldo]);

  async function emparejar() {
    setError(null);
    try {
      setPuerto(await requestPrinterPort());
      setAviso("Impresora emparejada");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function imprimirPrueba() {
    if (!puerto) return;
    setError(null);
    try {
      await writeBytes(puerto, buildTestTicket(), baudios);
      setAviso("Ticket de prueba enviado");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
      <h1 className="text-primary text-3xl font-bold">Caja — Prueba de impresora</h1>
      <p>
        Web Serial: <strong>{soportado ? "disponible" : "no disponible en este navegador"}</strong>
        {" · "}La gaveta se abre a mano (no tiene conexión con el sistema).
      </p>
      <label className="flex items-center gap-2">
        Velocidad (baudios)
        <select
          className="border-border rounded border p-2"
          value={baudios}
          onChange={(e) => setBaudios(Number(e.target.value))}
        >
          {BAUDIOS.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={buttonVariants({ size: "lg" })}
          disabled={!soportado}
          onClick={() => void emparejar()}
        >
          Emparejar impresora (Web Serial)
        </button>
        <button
          type="button"
          className={buttonVariants({ size: "lg" })}
          disabled={!soportado || !puerto}
          onClick={() => void imprimirPrueba()}
        >
          Imprimir ticket de prueba
        </button>
        <button
          type="button"
          className={buttonVariants({ variant: "secondary", size: "lg" })}
          onClick={() => setRespaldo(testTicketLines().join("\n"))}
        >
          Imprimir con el navegador (respaldo)
        </button>
      </div>
      {aviso && <p role="status">{aviso}</p>}
      {error && (
        <p role="alert" className="text-destructive font-bold">
          {error}
        </p>
      )}
      {respaldo !== null && <pre className="receipt-80mm">{respaldo}</pre>}
      <Link to="/pos" className={cn(buttonVariants({ variant: "ghost" }))}>
        Volver a la caja
      </Link>
    </main>
  );
}
