import { Pause, Play } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Meter } from "@/components/ui/feedback";
import { ACCELERATED_PLANNING_FLOOR_S, REACHABLE_SPEED_FRACTION, SIMULATION_SPEEDS } from "@/config/simulacion";
import { cn } from "@/lib/cn";
import { SIMULATION_DAYS_5D, SIMULATION_TITLE } from "@/lib/constants";
import { formatClock, formatElapsed, formatNumber, formatTime, formatWeekdayDate, parseISODate } from "@/lib/format";
import type { SimulationClock, SimulationMode } from "@/lib/types";
import { HudBar, HudSection, Kpi } from "./Hud";

/** Velocidad de la simulación en curso (ver useSimulationPace). */
/**
 * `realSpeed`: velocidad lograda en veces K (la base de los botones x1…x20).
 * `clockSpeed`: la misma, en veces el reloj de pared (minutos simulados por minuto real).
 */
export type SimPace = {
  supported: boolean;
  multiplier: number | null;
  paused: boolean;
  realSpeed: number | null;
  clockSpeed?: number | null;
  /** Multiplicador más alto que el servidor puede sostener; null si no lo informa. */
  maxMultiplier?: number | null;
};
export type PaceChange = { multiplier?: number | null; paused?: boolean };

type SimHudProps = {
  mode: SimulationMode;
  /** Instante de arranque ("2026-09-02T10:30" o solo la fecha), hasta que llegue la primera foto. */
  start: string;
  clock: SimulationClock | null;
  ended: boolean;
  /** Desfase del mapa respecto del servidor por el buffer de reproducción, en segundos. */
  lagSeconds?: number;
  pace?: SimPace;
  onPace?: (change: PaceChange) => Promise<void>;
  onCancel: () => void;
};

/** Barra de la simulación: fecha simulada, progreso, velocidad, KPIs y cancelar. */
export function SimHud({ mode, start, clock, ended, lagSeconds = 0, pace, onPace, onCancel }: SimHudProps) {
  const elapsed = clock?.elapsedMinutes ?? 0;
  const now = clock ? new Date(clock.simTime) : start.includes("T") ? new Date(start) : parseISODate(start);
  const day = Math.floor(elapsed / 1440) + 1;
  return (
    <HudBar dimmed={ended} collapsible>
      <HudSection>
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-n500">{SIMULATION_TITLE[mode]}</span>
          <b className="text-[17px] leading-tight whitespace-nowrap text-white tabular-nums">{formatWeekdayDate(now)} · {formatTime(now)}</b>
          {!ended && lagSeconds > 0 && !pace?.paused && (
            <span
              className="cursor-help text-[11px] leading-tight whitespace-nowrap text-n500"
              title="Para que el movimiento sea fluido, el mapa y la hora se muestran unos segundos por detrás del servidor. Las averías se aplican sobre el estado actual del servidor, que va por delante: tenlo en cuenta al calcular."
            >
              Vista ~{lagSeconds} s por detrás del servidor
            </span>
          )}
        </div>
        {mode === "5d" ? (
          <div className="flex w-[140px] flex-col gap-1.5">
            <div className="flex items-baseline justify-between text-xs text-n400">
              <span>Progreso</span>
              <b className="text-[13px] text-white">Día {Math.min(SIMULATION_DAYS_5D, day)} de {SIMULATION_DAYS_5D}</b>
            </div>
            <Meter value={elapsed / (SIMULATION_DAYS_5D * 1440)} color="var(--color-pink)" label="Progreso de la simulación" className="h-1.5" />
          </div>
        ) : (
          <Kpi label="Progreso" value={`Día ${day}`} />
        )}
      </HudSection>
      {pace?.supported && onPace && !ended && (
        <HudSection>
          <SpeedControl pace={pace} onPace={onPace} />
        </HudSection>
      )}
      <HudSection>
        <Kpi label="Transcurrido" value={clock ? formatElapsed(elapsed) : "—"} />
        <Kpi label="Tiempo real" value={clock ? formatClock(clock.realSeconds) : "—"} />
        <Kpi label="Entregados" value={clock ? formatNumber(clock.delivered) : "—"} />
      </HudSection>
      <HudSection>
        <Button variant="danger" size="sm" onClick={onCancel} disabled={ended}>{ended ? "Finalizada" : "Cancelar"}</Button>
      </HudSection>
    </HudBar>
  );
}

const speedLabel = (m: number) => `x${m}`;

/** Cuánto tiempo simulado pasa en un minuto real, p. ej. "4 h" o "45 min". */
function perRealMinute(simMinutes: number) {
  return simMinutes >= 60
    ? `${(simMinutes / 60).toLocaleString("es-PE", { maximumFractionDigits: 1 })} h`
    : `${Math.round(simMinutes)} min`;
}

/** Texto de la velocidad lograda, respecto del reloj de pared. */
function achievedLabel(pace: SimPace) {
  if (pace.paused) return "En pausa";
  const clock = pace.clockSpeed;
  if (clock == null) return "Ritmo: midiendo…";
  return `Ritmo: x${Math.round(clock).toLocaleString("es-PE")} del reloj · 1 min = ${perRealMinute(clock)}`;
}

/**
 * "Velocidad de la simulación" (no la de los vehículos, en km/h): x1, x2 y x3,
 * solo las que la corrida puede sostener, y pausa. Rige para todas las sesiones.
 * La velocidad real puede quedar algo por debajo de la elegida, porque cada
 * planificación conserva un tiempo mínimo.
 */
function SpeedControl({ pace, onPace }: { pace: SimPace; onPace: (change: PaceChange) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const send = async (change: PaceChange) => {
    setBusy(true);
    try { await onPace(change); } finally { setBusy(false); }
  };
  // Solo las velocidades que la corrida puede sostener, y siempre la vigente si es una de ellas.
  const max = pace.maxMultiplier;
  const options: number[] = SIMULATION_SPEEDS.filter(
    (m) => m === 1 || m === pace.multiplier || max == null || m * REACHABLE_SPEED_FRACTION <= max,
  );
  const real = pace.realSpeed;
  // Solo se avisa con una velocidad elegida mayor que x2 y la real claramente por debajo: a x1 y x2
  // la real queda un poco bajo lo elegido por el tiempo de cada planificación, y en Máx. no hay meta.
  const limited = real != null && pace.multiplier != null && pace.multiplier > 2 && real < pace.multiplier * 0.75;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs whitespace-nowrap text-n500">Velocidad de la simulación</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void send({ paused: !pace.paused })}
          disabled={busy}
          aria-label={pace.paused ? "Reanudar la simulación" : "Pausar la simulación"}
          title={pace.paused ? "Reanudar" : "Pausar"}
          className={cn("grid size-8 shrink-0 place-items-center rounded-lg border transition-colors disabled:opacity-50",
            pace.paused ? "border-pink bg-pink text-night hover:bg-pink-hover" : "border-line-strong text-white hover:border-pink hover:text-pink")}
        >
          {pace.paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
        </button>
        <div role="group" aria-label="Velocidad de la simulación" className="flex gap-0.5 rounded-lg border border-line bg-night p-0.5">
          {options.map((m) => {
            const on = m === pace.multiplier;
            return (
              <button
                key={speedLabel(m)}
                type="button"
                aria-pressed={on}
                disabled={busy}
                onClick={() => !on && void send({ multiplier: m })}
                title={`${m} veces la velocidad base`}
                className={cn("h-7 rounded-md px-2 text-[13px] font-semibold whitespace-nowrap tabular-nums transition-colors disabled:cursor-wait",
                  on ? "bg-field text-white shadow-[0_1px_2px_rgb(0_0_0/0.3)]" : "text-n400 hover:text-white")}
              >
                {speedLabel(m)}
              </button>
            );
          })}
        </div>
      </div>
      <span
        className={cn("cursor-help text-[11px] leading-tight whitespace-nowrap", pace.paused ? "font-semibold text-pink" : "text-n500")}
        title={
          (real != null && !pace.paused
            ? `Aceleración medida respecto del reloj: cada minuto real avanza ${perRealMinute(pace.clockSpeed ?? 0)} simuladas` +
              ` (${real.toLocaleString("es-PE", { maximumFractionDigits: 2 })} veces la base x1). `
            : "") +
          (limited ? `Cada planificación conserva al menos ${ACCELERATED_PLANNING_FLOOR_S} s para no provocar un colapso, así que la simulación no puede ir más rápido.` : "")
          || undefined
        }
        aria-live="polite"
      >
        {achievedLabel(pace)}{limited && !pace.paused ? " · limitada por el planificador" : ""}
      </span>
    </div>
  );
}
