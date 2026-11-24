import type { Backend, BackendKind, CreateBackendImpl, Session } from "@/lib/backend";
import { hashPin } from "@/lib/pin";
import { BackendError, round2, toLocalHN } from "@/lib/utils";

// Backend SIMULADO para los flujos e2e. Solo entra al build con `vite build --mode e2e-mock` (alias de
// vite.config.ts); producción nunca lo referencia. Estado compartido entre la caja y el panel del mismo
// origen en localStorage["pc-mock-state"]. Sin red (navigator.onLine === false) toda rpc lanza RED.
const CLAVE = "pc-mock-state";
const ITERACIONES = 210_000;
const SAL_ANA = "11111111111111111111111111111111";
const SAL_CARLOS = "22222222222222222222222222222222";

type Venta = {
  id: string;
  receipt: string;
  total: number;
  status: "pagada" | "pago_pendiente" | "anulacion_pendiente" | "anulada";
  efectivo: number;
};
type Anulacion = {
  void_id: string;
  sale_id: string;
  receipt_code: string;
  total: number;
  reason: string;
  requested_by: string;
  status: "pendiente" | "aprobada" | "rechazada";
};
type Estado = {
  hashes: { ana: string; carlos: string };
  device: { id: string; label: string } | null;
  eventos: Record<string, "aplicado" | "rechazado">;
  ventas: Venta[];
  anulaciones: Anulacion[];
  fondo: number;
  turnoCerrado: boolean;
  lastSeen: string | null;
  cierre: {
    status: "en_progreso" | "cerrado";
    efectivo: boolean;
    inventario: boolean;
    ingreso: boolean;
    contado: number;
    ingresoMonto: number;
    recibe: string;
    z_report: Record<string, unknown> | null;
  } | null;
};

let preparado: Promise<void> | null = null;

function leer(): Estado {
  const raw = localStorage.getItem(CLAVE);
  if (!raw) throw new BackendError("SIN_SEMILLA", "SIN_SEMILLA: el simulado no se inicializó");
  return JSON.parse(raw) as Estado;
}

function guardar(e: Estado): void {
  localStorage.setItem(CLAVE, JSON.stringify(e));
}

function sembrar(): Promise<void> {
  preparado ??= (async () => {
    if (localStorage.getItem(CLAVE)) return;
    const [ana, carlos] = await Promise.all([
      hashPin("1111", SAL_ANA, ITERACIONES),
      hashPin("2222", SAL_CARLOS, ITERACIONES),
    ]);
    if (localStorage.getItem(CLAVE)) return;
    guardar({
      hashes: { ana, carlos },
      device: null,
      eventos: {},
      ventas: [],
      anulaciones: [],
      fondo: 0,
      turnoCerrado: false,
      lastSeen: null,
      cierre: null,
    });
  })();
  return preparado;
}

function sesionKey(kind: BackendKind): string {
  return `pc-mock-session-${kind}`;
}

function leerSesion(kind: BackendKind): Session | null {
  const raw = localStorage.getItem(sesionKey(kind));
  return raw ? (JSON.parse(raw) as Session) : null;
}

function guardarSesion(kind: BackendKind, s: Session | null): Session | null {
  if (s) localStorage.setItem(sesionKey(kind), JSON.stringify(s));
  else localStorage.removeItem(sesionKey(kind));
  return s;
}

function exigirRed(): void {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new BackendError("RED", "Failed to fetch");
  }
}

function contar(counts: unknown): number {
  return round2(
    Object.entries((counts ?? {}) as Record<string, number>).reduce(
      (t, [d, n]) => t + Number(d) * Number(n),
      0,
    ),
  );
}

const CATEGORIAS = [
  ["CF", "Combos familiares", 1],
  ["CP", "Combos personales", 2],
  ["PZ", "Pollo en piezas", 3],
  ["CI", "Combos infantiles", 4],
  ["EX", "Extras", 5],
  ["BE", "Bebidas", 6],
] as const;

const PRODUCTOS = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    code: "PZ-001",
    name: "4 piezas de pollo",
    category_code: "PZ",
    price: 120,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    code: "CF-001",
    name: "2 Muslos + 1 pierna + 1 ala + 1 papa + 1 refresco",
    category_code: "CF",
    price: 209,
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    code: "BE-008",
    name: "12 onzas",
    category_code: "BE",
    price: 13,
  },
];

const ANA = "00000000-0000-4000-8000-0000000000a1";
const CARLOS = "00000000-0000-4000-8000-0000000000c1";

type Evento = {
  client_seq: number;
  type: string;
  staff_id: string;
  client_created_at: string;
  payload: Record<string, unknown>;
};

function aplicar(e: Estado, ev: Evento): void {
  const p = ev.payload;
  if (ev.type === "turno_abierto") {
    e.fondo = contar(p.opening_float);
    e.turnoCerrado = false;
  } else if (ev.type === "turno_cerrado") {
    e.turnoCerrado = true;
  } else if (ev.type === "venta") {
    const pagos = (p.payments ?? []) as Array<{ method: string; amount: number }>;
    const total = Number(p.total);
    const transferencia = pagos.some((x) => x.method === "transferencia");
    e.ventas.push({
      id: String(p.sale_id),
      receipt: `R-${String(p.receipt_number).padStart(8, "0")}`,
      total,
      status: transferencia ? "pago_pendiente" : "pagada",
      efectivo: pagos
        .filter((x) => x.method === "efectivo")
        .reduce((t, x) => t + Number(x.amount), 0),
    });
  } else if (ev.type === "anulacion_solicitada") {
    const v = e.ventas.find((x) => x.id === p.sale_id);
    if (!v) throw new BackendError("VENTA_NO_ENCONTRADA", "VENTA_NO_ENCONTRADA: x");
    if (p.approved_by) {
      v.status = "anulada";
    } else {
      v.status = "anulacion_pendiente";
      e.anulaciones.push({
        void_id: String(p.void_id),
        sale_id: v.id,
        receipt_code: v.receipt,
        total: v.total,
        reason: String(p.reason),
        requested_by: ev.staff_id === ANA ? "Ana" : "Carlos",
        status: "pendiente",
      });
    }
  }
}

function esperado(e: Estado): number {
  return round2(
    e.fondo + e.ventas.filter((v) => v.status !== "anulada").reduce((t, v) => t + v.efectivo, 0),
  );
}

function resumen(e: Estado) {
  const ok = e.ventas.filter((v) => v.status !== "anulada");
  const total = round2(ok.reduce((t, v) => t + v.total, 0));
  const anuladas = e.ventas.filter((v) => v.status === "anulada");
  return {
    venta_total: total,
    recibos: ok.length,
    ticket_promedio: ok.length ? round2(total / ok.length) : 0,
    por_hora: [],
    por_categoria: [],
    por_forma_pago: { efectivo: round2(ok.reduce((t, v) => t + v.efectivo, 0)), transferencia: 0 },
    diferencias_caja: [],
    merma_piezas: [],
    anulaciones: {
      cantidad: anuladas.length,
      monto: round2(anuladas.reduce((t, v) => t + v.total, 0)),
    },
    reimpresiones: 0,
    aperturas_sin_venta: 0,
    cajas: e.device ? [{ id: e.device.id, label: e.device.label, last_seen_at: e.lastSeen }] : [],
  };
}

async function rpc(kind: BackendKind, fn: string, a: Record<string, unknown>): Promise<unknown> {
  exigirRed();
  await sembrar();
  const e = leer();
  const sesion = leerSesion(kind);
  const panel = () => {
    if (sesion?.aal !== "aal2" || sesion.isAnonymous) {
      throw new BackendError("NO_AUTORIZADO", "NO_AUTORIZADO: se requiere sesión de panel con MFA");
    }
  };
  let r: unknown = null;
  switch (fn) {
    case "pos_claim_device": {
      if (String(a.p_code ?? "").toUpperCase() !== "MOCK2345" || e.device) {
        throw new BackendError("CODIGO_INVALIDO", "CODIGO_INVALIDO: código inválido o vencido");
      }
      e.device = {
        id: "00000000-0000-4000-8000-0000000000d1",
        label: String(a.p_label ?? "Caja 1"),
      };
      r = { device_id: e.device.id, label: e.device.label };
      break;
    }
    case "pos_pull_snapshot": {
      if (!e.device) throw new BackendError("NO_AUTORIZADO", "NO_AUTORIZADO: caja no emparejada");
      e.lastSeen = new Date().toISOString();
      const device = { ...e.device, last_receipt_number: 0, last_client_seq: 0 };
      if (Number(a.p_since ?? 0) >= 1) {
        r = { version: 1, unchanged: true, device };
        break;
      }
      r = {
        version: 1,
        unchanged: false,
        device,
        categories: CATEGORIAS.map(([code, name, sort_order]) => ({ code, name, sort_order })),
        products: PRODUCTOS.map((p, i) => ({
          ...p,
          isv_rate: 0.15,
          active: true,
          sort_order: i + 1,
        })),
        staff: [
          {
            id: ANA,
            display_name: "Ana",
            role: "cajero",
            pin_salt: SAL_ANA,
            pin_hash: e.hashes.ana,
            pin_iterations: ITERACIONES,
          },
          {
            id: CARLOS,
            display_name: "Carlos",
            role: "supervisor",
            pin_salt: SAL_CARLOS,
            pin_hash: e.hashes.carlos,
            pin_iterations: ITERACIONES,
          },
        ],
        settings: {
          cash_diff_threshold: 50,
          pin_lockout: { intentos: 5, segundos: 30 },
          denominations: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1],
          printer: { modo: "navegador", baudios: 9600, columnas: 48 },
        },
      };
      break;
    }
    case "pos_push_events": {
      if (!e.device) throw new BackendError("NO_AUTORIZADO", "NO_AUTORIZADO: caja no emparejada");
      e.lastSeen = new Date().toISOString();
      const resultados = (a.p_events as Evento[]).map((ev) => {
        const clave = String(ev.client_seq);
        const previo = e.eventos[clave];
        if (previo)
          return { client_seq: ev.client_seq, estado: "duplicado", estado_original: previo };
        try {
          aplicar(e, ev);
          e.eventos[clave] = "aplicado";
          return { client_seq: ev.client_seq, estado: "aplicado" };
        } catch (err) {
          e.eventos[clave] = "rechazado";
          return { client_seq: ev.client_seq, estado: "rechazado", error: (err as Error).message };
        }
      });
      r = { resultados, recibido_en: new Date().toISOString() };
      break;
    }
    case "panel_whoami":
      panel();
      r = { staff_id: CARLOS, display_name: "Carlos", role: "supervisor" };
      break;
    case "my_pin_params":
      panel();
      r = { pin_salt: SAL_CARLOS, pin_iterations: ITERACIONES };
      break;
    case "panel_summary":
      panel();
      r = resumen(e);
      break;
    case "panel_list": {
      panel();
      const k = String(a.p_kind);
      if (k === "anulaciones_pendientes") r = e.anulaciones.filter((x) => x.status === "pendiente");
      else if (k === "cierre") {
        r = e.cierre
          ? {
              business_date: a.p_from,
              status: e.cierre.status,
              efectivo: e.cierre.efectivo,
              inventario: e.cierre.inventario,
              ingreso: e.cierre.ingreso,
              z_report: e.cierre.z_report,
            }
          : null;
      } else if (k === "stock") {
        r = [
          { code: "ALA", name: "Ala", kind: "pieza", qty: 0, min_stock: 0, avg_cost: 0 },
          { code: "BE-008", name: "12 onzas", kind: "bebida", qty: 0, min_stock: 0, avg_cost: 0 },
        ];
      } else r = [];
      break;
    }
    case "decide_void": {
      panel();
      const v = e.anulaciones.find((x) => x.void_id === a.p_void_id && x.status === "pendiente");
      if (!v)
        throw new BackendError("NO_PENDIENTE", "NO_PENDIENTE: la anulación no está pendiente");
      v.status = a.p_approve ? "aprobada" : "rechazada";
      const venta = e.ventas.find((x) => x.id === v.sale_id);
      if (venta) venta.status = a.p_approve ? "anulada" : "pagada";
      break;
    }
    case "confirm_transfer":
    case "reject_transfer":
    case "ack_alert":
      panel();
      break;
    case "day_close_start":
      panel();
      if (!e.turnoCerrado)
        throw new BackendError(
          "TURNOS_ABIERTOS",
          "TURNOS_ABIERTOS: cierre en caja todos los turnos",
        );
      e.cierre ??= {
        status: "en_progreso",
        efectivo: false,
        inventario: false,
        ingreso: false,
        contado: 0,
        ingresoMonto: 0,
        recibe: "",
        z_report: null,
      };
      break;
    case "day_close_cash_count":
      panel();
      if (!e.cierre)
        throw new BackendError("ORDEN_CIERRE", "ORDEN_CIERRE: primero inicie el cierre");
      e.cierre.efectivo = true;
      e.cierre.contado = contar(a.p_counts);
      break;
    case "day_close_inventory_count":
      panel();
      if (!e.cierre?.efectivo)
        throw new BackendError("ORDEN_CIERRE", "ORDEN_CIERRE: primero el conteo de efectivo");
      e.cierre.inventario = true;
      break;
    case "day_close_deposit":
      panel();
      if (!e.cierre?.inventario)
        throw new BackendError("ORDEN_CIERRE", "ORDEN_CIERRE: faltan los conteos");
      e.cierre.ingreso = true;
      e.cierre.ingresoMonto = Number(a.p_amount);
      e.cierre.recibe = String(a.p_receiver);
      break;
    case "day_close_finalize": {
      panel();
      if (!e.cierre?.ingreso)
        throw new BackendError(
          "ORDEN_CIERRE",
          "ORDEN_CIERRE: falta registrar el ingreso del dinero",
        );
      if (a.p_pin_hash !== e.hashes.carlos)
        throw new BackendError("PIN_INVALIDO", "PIN_INVALIDO: el PIN no coincide");
      const s = resumen(e);
      const esp = esperado(e);
      const diferencia = round2(e.cierre.contado - esp);
      if (Math.abs(diferencia) > 50 && String(a.p_justification ?? "").trim().length < 10) {
        throw new BackendError(
          "JUSTIFICACION_REQUERIDA",
          "JUSTIFICACION_REQUERIDA: diferencia supera el umbral",
        );
      }
      const recibos = e.ventas.map((v) => v.receipt);
      e.cierre.z_report = {
        fecha: String(a.p_date ?? toLocalHN(new Date().toISOString()).fecha),
        recibos: {
          primero: recibos[0] ?? null,
          ultimo: recibos[recibos.length - 1] ?? null,
          cantidad: recibos.length,
        },
        ventas_total: s.venta_total,
        ventas_por_forma_pago: { efectivo: s.por_forma_pago.efectivo, transferencia_confirmada: 0 },
        isv_incluido: { isv_15: round2(s.venta_total - s.venta_total / 1.15) },
        anulaciones: s.anulaciones,
        reimpresiones: 0,
        aperturas_sin_venta: 0,
        efectivo: {
          esperado: esp,
          contado: e.cierre.contado,
          diferencia,
          justificacion: a.p_justification ?? null,
        },
        merma: [],
        ingreso: { tipo: "entrega_socio", monto: e.cierre.ingresoMonto, recibe: e.cierre.recibe },
        firmado_por: "Carlos",
        firmado_en: new Date().toISOString(),
      };
      e.cierre.status = "cerrado";
      r = e.cierre.z_report;
      break;
    }
    default:
      throw new BackendError("NO_SIMULADO", `NO_SIMULADO: ${fn}`);
  }
  guardar(e);
  return r;
}

export const createBackendImpl: CreateBackendImpl = (kind: BackendKind): Backend => ({
  rpc: <T>(fn: string, args?: Record<string, unknown>) => rpc(kind, fn, args ?? {}) as Promise<T>,
  async getSession() {
    return leerSesion(kind);
  },
  async signInAnonymously() {
    exigirRed();
    return guardarSesion(kind, { userId: "anon-caja", aal: "aal1", isAnonymous: true }) as Session;
  },
  async signInWithPassword(email, password) {
    exigirRed();
    if (email !== "supervisor@prueba.hn" || password !== "prueba1234") {
      throw new BackendError("CREDENCIALES", "CREDENCIALES: correo o contraseña incorrectos");
    }
    return guardarSesion(kind, { userId: "carlos", aal: "aal1", isAnonymous: false }) as Session;
  },
  async signOut() {
    guardarSesion(kind, null);
  },
  async listTotpFactors() {
    return [{ id: "totp-1", status: "verified" as const }];
  },
  async enrollTotp() {
    return {
      factorId: "totp-1",
      qrCodeSvg: "<svg xmlns='http://www.w3.org/2000/svg'/>",
      secret: "MOCK",
    };
  },
  async verifyTotp(_factorId, code) {
    if (code !== "000000")
      throw new BackendError("TOTP_INVALIDO", "TOTP_INVALIDO: código incorrecto");
    return guardarSesion(kind, { userId: "carlos", aal: "aal2", isAnonymous: false }) as Session;
  },
  async uploadReceiptPhoto(path) {
    return path;
  },
});
