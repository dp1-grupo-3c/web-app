/**
 * Código de cliente libre para la operación diaria (por ejemplo "c9999"): el
 * pedido se registra sin un cliente de /api/clientes. El backend solo exige que
 * nombre, teléfono y dirección no estén vacíos, así que se completan aquí.
 */

import type { Coord } from "@/lib/types";

export const CLIENT_CODE_MAX_LENGTH = 20;

/** Cómo se indica el cliente del pedido. */
export type ClientMode = "registrado" | "codigo";
export const DEFAULT_CLIENT_MODE: ClientMode = "registrado";

/** Teléfono de relleno: el cliente por código no tiene uno registrado. */
export const FREE_CLIENT_PHONE = "—";

/** Mensaje de error o null si el código es admisible: letras, números y guion. */
export function clientCodeError(raw: string): string | null {
  const code = raw.trim();
  if (!code) return "Completa este campo para continuar.";
  if (code.length > CLIENT_CODE_MAX_LENGTH) return `Usa como máximo ${CLIENT_CODE_MAX_LENGTH} caracteres.`;
  return /^[A-Za-z0-9-]+$/.test(code) ? null : "Usa solo letras, números y guion, por ejemplo c9999.";
}

/** Dirección que se envía cuando el operador la deja vacía. */
export const nodeAddress = ({ x, y }: Coord) => `Nodo (${x}, ${y})`;

/** Datos del cliente que pide el backend, armados a partir del código libre. */
export function freeClientFields(code: string, address: string, destination: Coord) {
  const clientCode = code.trim();
  return {
    clientCode,
    clientName: clientCode,
    clientPhone: FREE_CLIENT_PHONE,
    address: address.trim() || nodeAddress(destination),
  };
}

const STORAGE_KEY = "kindbox.pedidos.modoCliente";

/** La opción elegida se recuerda por navegador; sin almacenamiento, vale la predeterminada. */
export function readClientMode(): ClientMode {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "codigo" ? "codigo" : DEFAULT_CLIENT_MODE;
  } catch {
    return DEFAULT_CLIENT_MODE;
  }
}

export function saveClientMode(mode: ClientMode) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    // sin almacenamiento: solo dura la sesión de la página
  }
}
