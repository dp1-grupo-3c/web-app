/**
 * Carga de archivos de datos (/api/datos). El servidor valida cada archivo
 * antes de guardarlo y lo usa desde la siguiente corrida; las que ya están en
 * curso no cambian.
 */

import * as api from "@/lib/backend/api";
import { ErrorServicio } from "@/lib/backend/api";
import type { ArchivoGuardado, InventarioDatos, SolicitudBloqueo, VistaRegistroBloqueo } from "@/lib/backend/types";
import { recargarParametros } from "@/lib/data/store";

type Result<T = undefined> = { ok: true; data: T } | { ok: false; message: string };

export type DataKind = "flota" | "ventas" | "bloqueos" | "mantenimiento";

const msg = (e: unknown) => (e instanceof ErrorServicio ? e.message : "No se pudo contactar con el servidor.");

export async function cargarInventario(): Promise<Result<InventarioDatos>> {
  try {
    return { ok: true, data: await api.obtenerDatos() };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** `mes` (AAAA-MM) solo aplica a ventas y bloqueos cuyo nombre de archivo no lo indica. */
export async function subirArchivo(kind: DataKind, archivo: File, mes?: string): Promise<Result<ArchivoGuardado>> {
  try {
    if (kind === "flota") {
      const data = await api.subirFlota(archivo);
      // Reemplazar flota.txt descarta las cantidades ajustadas: se vuelven a leer.
      await recargarParametros();
      return { ok: true, data };
    }
    return { ok: true, data: kind === "ventas" ? await api.subirVentas(archivo, mes) : kind === "bloqueos" ? await api.subirBloqueos(archivo, mes) : await api.subirMantenimiento(archivo) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/**
 * Tipo de un archivo de datos según su nombre, con los mismos nombres que acepta el
 * servidor (RepositorioDatos): ventas.AAAAMM.txt o ventasAAAAMM; bloqueo.AAMM.txt o
 * AAAAMM.bloqueadas; mant.preventivo.m1.m2; flota.txt o flota.csv. null si no se reconoce.
 */
export function tipoPorNombre(nombre: string): DataKind | null {
  const n = nombre.trim().toLowerCase();
  if (/^flota\.(txt|csv)$/.test(n)) return "flota";
  if (/^mant\.preventivo\./.test(n)) return "mantenimiento";
  if (/^ventas/.test(n)) return "ventas";
  if (/^bloqueo|\.bloqueadas$/.test(n)) return "bloqueos";
  return null;
}

/** Resultado de un archivo de una carga múltiple. */
export type ResultadoCarga = { archivo: string; kind: DataKind | null } & ({ ok: true; data: ArchivoGuardado } | { ok: false; message: string });

/**
 * Sube varios archivos, uno por petición (así cada uno respeta el límite de tamaño del
 * servidor) y en orden. El servidor crea o reemplaza el archivo de ese mes, de ese nombre
 * de mantenimiento o flota.txt, de modo que un nombre repetido reemplaza al anterior.
 * Con `kind` "auto" el tipo de cada archivo sale de su nombre. Un fallo no detiene a los
 * demás: cada archivo informa su resultado.
 */
export async function subirVarios(
  archivos: File[],
  kind: DataKind | "auto",
  mes: string | undefined,
  alAvanzar?: (hechos: number, total: number) => void,
): Promise<ResultadoCarga[]> {
  const resultados: ResultadoCarga[] = [];
  for (const [i, archivo] of archivos.entries()) {
    alAvanzar?.(i, archivos.length);
    const tipo = kind === "auto" ? tipoPorNombre(archivo.name) : kind;
    if (!tipo) {
      resultados.push({ archivo: archivo.name, kind: null, ok: false, message: "No se reconoce el tipo por el nombre: debe empezar por ventas, bloqueo, mant.preventivo o llamarse flota.txt." });
      continue;
    }
    // El mes solo se aplica a un archivo suelto: con varios, cada nombre indica el suyo.
    const r = await subirArchivo(tipo, archivo, archivos.length === 1 ? mes : undefined);
    resultados.push(r.ok ? { archivo: archivo.name, kind: tipo, ok: true, data: r.data } : { archivo: archivo.name, kind: tipo, ok: false, message: r.message });
  }
  alAvanzar?.(archivos.length, archivos.length);
  return resultados;
}

export async function verArchivo(ruta: string): Promise<Result<string>> {
  try {
    return { ok: true, data: await api.leerArchivo(ruta) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Cambiar o borrar la flota descarta las cantidades ajustadas: se vuelven a leer. */
const esFlota = (ruta: string) => /^flota\.(txt|csv)$/i.test(ruta);

export async function reemplazarArchivo(ruta: string, archivo: File): Promise<Result<ArchivoGuardado>> {
  try {
    const data = await api.reemplazarArchivo(ruta, archivo);
    if (esFlota(ruta)) await recargarParametros();
    return { ok: true, data };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function eliminarArchivo(ruta: string): Promise<Result> {
  try {
    await api.borrarArchivo(ruta);
    if (esFlota(ruta)) await recargarParametros();
    return { ok: true, data: undefined };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function registrarBloqueo(s: SolicitudBloqueo): Promise<Result<ArchivoGuardado[]>> {
  try {
    return { ok: true, data: await api.registrarBloqueo(s) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function listarBloqueos(mes: string): Promise<Result<VistaRegistroBloqueo[]>> {
  try {
    return { ok: true, data: await api.registrosBloqueo(mes) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

// Si otro usuario cambió la línea desde que se listó, el servidor responde 409 y no la toca.
export async function editarBloqueo(r: VistaRegistroBloqueo, s: SolicitudBloqueo): Promise<Result<ArchivoGuardado[]>> {
  try {
    return { ok: true, data: await api.reemplazarBloqueo(r, s) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function borrarBloqueo(r: VistaRegistroBloqueo): Promise<Result<ArchivoGuardado>> {
  try {
    return { ok: true, data: await api.quitarBloqueo(r) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Mensaje de éxito con los archivos a los que se agregó el bloqueo. */
export const resumenBloqueo = (archivos: ArchivoGuardado[], duranteOperacion = false) =>
  `Bloqueo guardado en ${archivos.map((a) => a.ruta).join(" y ")}. ${cuandoRige("bloqueos/", duranteOperacion)}`;

/** Mensaje de éxito con los registros que el servidor validó. */
export function resumenGuardado(r: ArchivoGuardado) {
  const registros = `${r.registros} ${r.registros === 1 ? "registro validado" : "registros validados"}`;
  return `${registros} en ${r.ruta}${r.reemplazado ? " (reemplazó al archivo anterior)" : ""}.`;
}

/**
 * Desde cuándo rige un archivo guardado. Con la operación diaria en curso, los
 * bloqueos y el mantenimiento se aplican de inmediato; la flota y las ventas,
 * desde la próxima operación (la operación registra sus pedidos a mano).
 */
export function cuandoRige(ruta: string, duranteOperacion: boolean) {
  if (!duranteOperacion) return "Rige desde la siguiente corrida.";
  return /^(bloqueos|mantenimiento)\//.test(ruta)
    ? "Ya rige en la operación en curso."
    : "Rige desde la próxima operación; la operación en curso no cambia.";
}

/** Vacío vale (el mes se deduce del nombre del archivo). */
export const mesValido = (mes: string) => !mes.trim() || /^\d{4}-(0[1-9]|1[0-2])$/.test(mes.trim());
