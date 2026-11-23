// PIN del cajero: PBKDF2-SHA256, 256 bits, sal por persona. Vive en src/lib porque el panel lo usa para
// crear PIN (paso 16); recibe la tabla de intentos por parámetro para no importar src/pos/.
export type PinStaff = { pinSalt: string; pinHash: string; pinIterations: number };
export type PinAttempt = { staffId: string; failures: number; lockedUntil?: number };
export type PinLockout = { intentos: number; segundos: number };
export const PIN_LOCKOUT_DEFECTO: PinLockout = { intentos: 5, segundos: 30 };

// Almacén mínimo de intentos (la tabla Dexie pinAttempts lo cumple); sin acoplar src/lib a Dexie.
export type PinAttemptStore = {
  get(staffId: string): PromiseLike<PinAttempt | undefined>;
  put(attempt: PinAttempt): PromiseLike<unknown>;
  delete(staffId: string): PromiseLike<unknown>;
};

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashPin(pin: string, saltHex: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltHex), iterations },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

export function newSalt(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
}

export async function verifyPin(pin: string, staff: PinStaff): Promise<boolean> {
  return (await hashPin(pin, staff.pinSalt, staff.pinIterations)) === staff.pinHash;
}

export async function lockedUntil(
  attempts: PinAttemptStore,
  staffId: string,
  now = Date.now(),
): Promise<number | null> {
  const a = await attempts.get(staffId);
  return a?.lockedUntil && a.lockedUntil > now ? a.lockedUntil : null;
}

// Registra un fallo; devuelve true si con este fallo el staff queda bloqueado.
export async function registerFailure(
  attempts: PinAttemptStore,
  staffId: string,
  policy: PinLockout = PIN_LOCKOUT_DEFECTO,
  now = Date.now(),
): Promise<boolean> {
  const a = (await attempts.get(staffId)) ?? { staffId, failures: 0 };
  const failures = a.failures + 1;
  if (failures >= policy.intentos) {
    await attempts.put({ staffId, failures: 0, lockedUntil: now + policy.segundos * 1000 });
    return true;
  }
  await attempts.put({ staffId, failures, lockedUntil: a.lockedUntil });
  return false;
}

export async function clearFailures(attempts: PinAttemptStore, staffId: string): Promise<void> {
  await attempts.delete(staffId);
}
