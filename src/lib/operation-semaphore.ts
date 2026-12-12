/**
 * Semáforo de la operación diaria en el formato del servidor.
 *
 * La pantalla edita el llenado de almacenes en % (más stock = verde) y muestra
 * la ocupación global de la flota con un semáforo fijo. El servidor guarda el
 * semáforo de almacenes en paquetes sobre su escala de referencia (1000) y el
 * de la flota en %; con estos umbrales colorea almacenes, la holgura de los
 * pedidos y la ocupación global. La ocupación por tipo de vehículo no tiene
 * equivalente en el servidor: solo colorea la pantalla.
 */

import { FLEET_OCCUPANCY_BANDS } from "@/config/simulacion";
import { TRAFFIC_LIGHT_MAX } from "@/lib/constants";
import type { PercentBands } from "@/lib/types";

export type SemaforoOperacion = { ambar: number; verde: number; ocupacionAmbar: number; ocupacionRojo: number };

type UmbralesServidor = {
  umbralSemaforoAmbar: number;
  umbralSemaforoVerde: number;
  umbralOcupacionAmbar?: number;
  umbralOcupacionRojo?: number;
};

export function semaforoOperacion(warehouseFill: PercentBands): SemaforoOperacion {
  return {
    ambar: Math.round((warehouseFill.low * TRAFFIC_LIGHT_MAX) / 100),
    verde: Math.round((warehouseFill.high * TRAFFIC_LIGHT_MAX) / 100),
    ocupacionAmbar: FLEET_OCCUPANCY_BANDS.low,
    ocupacionRojo: FLEET_OCCUPANCY_BANDS.high,
  };
}

/** El servidor ya usa los umbrales que corresponden a estos rangos. */
export function semaforoAplicado(p: UmbralesServidor | null | undefined, warehouseFill: PercentBands): boolean {
  if (!p) return false;
  const s = semaforoOperacion(warehouseFill);
  return p.umbralSemaforoAmbar === s.ambar && p.umbralSemaforoVerde === s.verde
    && (p.umbralOcupacionAmbar ?? s.ocupacionAmbar) === s.ocupacionAmbar
    && (p.umbralOcupacionRojo ?? s.ocupacionRojo) === s.ocupacionRojo;
}
