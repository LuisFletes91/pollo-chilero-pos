// Web Serial mínimo con tipos propios (sin depender de los tipos DOM de Web Serial).
// Chrome de escritorio ≥ 89, HTTPS, y un gesto del usuario para emparejar la primera vez.
export type SerialWriterLike = {
  write(chunk: Uint8Array): Promise<void>;
  releaseLock(): void;
};

export type SerialPortLike = {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readonly writable: { getWriter(): SerialWriterLike } | null;
};

type SerialLike = {
  requestPort(): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
};

function serial(): SerialLike | null {
  const nav = globalThis.navigator as (Navigator & { serial?: SerialLike }) | undefined;
  return nav?.serial ?? null;
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

export async function requestPrinterPort(): Promise<SerialPortLike> {
  const s = serial();
  if (!s) throw new Error("SIN_WEB_SERIAL: este navegador no soporta Web Serial");
  return s.requestPort();
}

export async function getRememberedPort(): Promise<SerialPortLike | null> {
  const s = serial();
  if (!s) return null;
  const ports = await s.getPorts();
  return ports[0] ?? null;
}

export async function writeBytes(
  port: SerialPortLike,
  bytes: Uint8Array,
  baudRate = 9600,
): Promise<void> {
  if (!port.writable) {
    await port.open({ baudRate });
  }
  const writable = port.writable;
  if (!writable) throw new Error("PUERTO_NO_ESCRIBIBLE: no se pudo abrir la impresora");
  const writer = writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}
