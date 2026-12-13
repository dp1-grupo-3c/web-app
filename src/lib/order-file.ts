/**
 * Lectura de archivos de pedidos para la operación diaria.
 *
 * Formato: el mismo de las ventas históricas, una línea por pedido:
 *   ##d##h##m:x,y,cliente,cantidad,plazo     por ejemplo 01d10h30m:01,49,c9999,70,4
 * La marca de tiempo es opcional (x,y,cliente,cantidad,plazo) y se ignora: la
 * operación registra cada pedido con la hora del servidor. El plazo va en horas
 * y debe ser uno de los del catálogo (4, 8, 12, 18 o 36). Las líneas vacías y las
 * que empiezan con # se omiten.
 */

import { GRID, PRIORITIES } from "@/lib/constants";
import type { PriorityCode } from "@/lib/types";

export type FileOrder = {
  /** Número de línea en el archivo, desde 1. */
  line: number;
  x: number;
  y: number;
  clientCode: string;
  packages: number;
  priority: PriorityCode;
  hours: number;
};

export type FileOrderError = { line: number; text: string; message: string };

export type ParsedOrderFile = { orders: FileOrder[]; errors: FileOrderError[] };

/** Tamaño máximo del archivo; un archivo de pedidos de un turno es pequeño. */
export const ORDER_FILE_MAX_BYTES = 256 * 1024;
/** Tope de pedidos por archivo, por debajo de la cola de 4096 comandos del backend. */
export const ORDER_FILE_MAX_ORDERS = 1000;

const TIMESTAMP = /^\d{1,2}d\d{1,2}h\d{1,2}m:/i;
const INTEGER = /^\d+$/;
const CLIENT = /^[A-Za-z0-9_-]{1,20}$/;

/** Prioridad que corresponde a un plazo en horas, o null si no está en el catálogo. */
export function priorityForHours(hours: number): PriorityCode | null {
  return PRIORITIES.find((p) => p.hours === hours)?.code ?? null;
}

/** Analiza una línea ya recortada. Devuelve el pedido o el mensaje de error. */
function parseLine(text: string, line: number, maxPackages: number): FileOrder | string {
  const body = text.replace(TIMESTAMP, "");
  const fields = body.split(",").map((f) => f.trim());
  if (fields.length !== 5) return `Se esperan 5 campos (x,y,cliente,cantidad,plazo) y hay ${fields.length}.`;
  const [xs, ys, clientCode, qs, hs] = fields;
  if (!INTEGER.test(xs) || !INTEGER.test(ys)) return "Las coordenadas deben ser enteros.";
  const x = Number(xs), y = Number(ys);
  if (x > GRID.width || y > GRID.height) return `El destino (${x}, ${y}) está fuera del mapa (X de 0 a ${GRID.width}, Y de 0 a ${GRID.height}).`;
  if (!CLIENT.test(clientCode)) return "El código de cliente usa letras, números, guion o guion bajo (hasta 20).";
  if (!INTEGER.test(qs) || Number(qs) < 1 || Number(qs) > maxPackages) return `La cantidad debe ser un entero de 1 a ${maxPackages}.`;
  if (!INTEGER.test(hs)) return "El plazo debe ser un número entero de horas.";
  const hours = Number(hs);
  const priority = priorityForHours(hours);
  if (!priority) return `El plazo ${hours} h no está en el catálogo (${PRIORITIES.map((p) => p.hours).sort((a, b) => a - b).join(", ")} h).`;
  return { line, x, y, clientCode, packages: Number(qs), priority, hours };
}

export function parseOrderFile(content: string, maxPackages: number): ParsedOrderFile {
  const orders: FileOrder[] = [];
  const errors: FileOrderError[] = [];
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    const text = raw.trim();
    if (!text || text.startsWith("#")) return;
    const r = parseLine(text, i + 1, maxPackages);
    if (typeof r === "string") errors.push({ line: i + 1, text, message: r });
    else orders.push(r);
  });
  if (orders.length > ORDER_FILE_MAX_ORDERS) {
    errors.push({ line: 0, text: "", message: `El archivo tiene ${orders.length} pedidos; el máximo por carga es ${ORDER_FILE_MAX_ORDERS}.` });
  }
  return { orders, errors };
}
