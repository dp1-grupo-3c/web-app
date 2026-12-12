"use client";

import { CircleAlert, Play, Send } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/choice";
import { Alert } from "@/components/ui/feedback";
import { SidePanel } from "@/components/workspace/SidePanel";
import { validateBreakdownDurations } from "@/lib/sim-settings";
import type { BreakdownDurations } from "@/lib/types";
import { BreakdownDurationsEditor } from "./config/BreakdownDurationsEditor";
import { OccupancyBandsEditor, type OccupancyBands } from "./config/OccupancyBandsEditor";
import { WorldEditor } from "./config/WorldEditor";
import { FleetEditor, hasFleetErrors, type FleetDraft, type FleetErrors } from "./FleetPanel";
import { invalidBands } from "./TrafficLight";

export type OpsConfigTab = "flota" | "semaforo" | "averias" | "mapa";
const TABS: { value: OpsConfigTab; label: string }[] = [
  { value: "flota", label: "Flota" },
  { value: "semaforo", label: "Semáforo" },
  { value: "averias", label: "Averías" },
  { value: "mapa", label: "Mapa" },
];

/** Resultado del último envío al servidor de una sección, para mostrarlo junto a ella. */
export type ApplyNotice = { ok: boolean; text: string } | null;

type Props = {
  /** La operación está en curso: cada sección dice si rige en vivo o desde la próxima operación. */
  running: boolean;
  /** Aún no se sabe si hay una operación en curso. */
  loading: boolean;
  tab: OpsConfigTab;
  onTab: (t: OpsConfigTab) => void;
  fleet: FleetDraft;
  onFleet: (d: FleetDraft) => void;
  fleetErrors: FleetErrors;
  /** Operación en curso: envía las velocidades, que rigen desde la siguiente planificación. */
  onApplySpeeds?: () => void;
  /** Operación en curso: guarda la cantidad de vehículos para la próxima operación. */
  onSaveQuantities?: () => void;
  bands: OccupancyBands;
  onBands: (b: OccupancyBands) => void;
  /** Operación en curso: envía el semáforo al servidor. */
  onApplyBands?: () => void;
  /** El servidor ya usa el semáforo que se ve en pantalla. */
  bandsOnServer: boolean;
  bandsNotice: ApplyNotice;
  breakdowns: BreakdownDurations;
  onBreakdowns: (d: BreakdownDurations) => void;
  /** Operación en curso: envía las duraciones, que rigen para las averías siguientes. */
  onApplyBreakdowns?: () => void;
  breakdownsNotice: ApplyNotice;
  starting: boolean;
  onStart: () => void;
  onClose: () => void;
  width: number;
};

/** Qué pasa con cada sección si se cambia con la operación en curso. */
const LIVE_NOTE: Record<OpsConfigTab, string> = {
  flota: "La velocidad se aplica en vivo. La cantidad de vehículos se guarda para la próxima operación: la actual conserva su flota.",
  semaforo: "Los colores cambian al momento en esta pantalla. Pulsa “Aplicar en la operación” para que el servidor use los mismos umbrales.",
  averias: "Las duraciones se aplican a las averías que se registren desde ahora; las ya registradas conservan su hora de reincorporación.",
  mapa: "El mapa y los almacenes se guardan para la próxima operación: la actual sigue con los actuales.",
};

/**
 * Configuración de la operación diaria, con las mismas pestañas que la
 * simulación (sin fecha: la operación arranca en la hora actual del servidor).
 * Con la operación en curso todo sigue editable: velocidad, semáforo y averías
 * rigen en vivo; cantidad de vehículos, mapa y almacenes, desde la próxima.
 */
export function OpsConfigPanel(p: Props) {
  const { running, loading, tab, onTab, starting, onClose, width } = p;
  const readOnly = running || loading;
  const [tried, setTried] = useState(false);
  const breakdownErrors = !!validateBreakdownDurations(p.breakdowns);
  const invalid = (attempted: boolean): Record<OpsConfigTab, boolean> => ({
    flota: !readOnly && attempted && hasFleetErrors(p.fleetErrors),
    semaforo: invalidBands(p.bands),
    averias: breakdownErrors,
    mapa: false,
  });
  const bad = invalid(tried);

  const tryStart = () => {
    setTried(true);
    const first = TABS.find((t) => invalid(true)[t.value]);
    if (first) return onTab(first.value);
    p.onStart();
  };

  return (
    <SidePanel
      title="Operación diaria"
      subtitle={running ? "Operación en curso: los cambios se aplican según cada sección." : "Configura e inicia la operación."}
      onClose={onClose}
      width={width}
      footer={!readOnly && (
        <Button block onClick={tryStart} loading={starting} loadingText="Iniciando operación…" icon={<Play className="size-[18px]" aria-hidden />}>
          Iniciar operación
        </Button>
      )}
    >
      {running && <Alert tone="info">{LIVE_NOTE[tab]}</Alert>}
      <SegmentedControl
        label="Secciones de la configuración"
        value={tab}
        onChange={onTab}
        options={TABS.map((t) => ({
          value: t.value,
          label: <>{t.label}{bad[t.value] && <CircleAlert className="size-3.5 text-critic" role="img" aria-label="(revisar)" />}</>,
        }))}
      />

      {tab === "mapa" && <WorldEditor locked={loading} part="mapa" />}

      {tab === "flota" && (
        <FleetEditor draft={p.fleet} onChange={p.onFleet} errors={p.fleetErrors} readOnly={readOnly} onApplySpeeds={p.onApplySpeeds} onSaveQuantities={p.onSaveQuantities} />
      )}

      {tab === "semaforo" && (
        <>
          <OccupancyBandsEditor value={p.bands} onChange={p.onBands} />
          {running && p.onApplyBands && (
            <>
              <Button variant="outline" size="sm" className="justify-self-start" icon={<Send className="size-4" aria-hidden />} onClick={p.onApplyBands} disabled={invalidBands(p.bands) || p.bandsOnServer}>
                Aplicar en la operación
              </Button>
              {p.bandsNotice && !p.bandsNotice.ok
                ? <Alert tone="crit" className="text-[13px]">No se aplicó el semáforo: {p.bandsNotice.text}</Alert>
                : p.bandsOnServer
                  ? <Alert tone="ok" className="text-[13px]">El servidor usa este semáforo para los almacenes, la holgura de los pedidos y la ocupación global.</Alert>
                  : <Alert tone="warn" className="text-[13px]">Cambios sin aplicar en el servidor: los colores de esta pantalla ya los usan, pero los reportes del servidor no.</Alert>}
            </>
          )}
        </>
      )}

      {tab === "averias" && (
        <>
          <p className="text-xs leading-snug text-n500">Cuánto tiempo queda fuera de servicio un vehículo según el tipo de avería. {running ? "" : "Se aplican al iniciar la operación."}</p>
          <BreakdownDurationsEditor value={p.breakdowns} onChange={p.onBreakdowns} readOnly={loading} />
          {running && p.onApplyBreakdowns && (
            <Button variant="outline" size="sm" className="justify-self-start" icon={<Send className="size-4" aria-hidden />} onClick={p.onApplyBreakdowns} disabled={breakdownErrors}>
              Aplicar a las próximas averías
            </Button>
          )}
          {p.breakdownsNotice && <Alert tone={p.breakdownsNotice.ok ? "ok" : "crit"} className="text-[13px]">{p.breakdownsNotice.text}</Alert>}
        </>
      )}
    </SidePanel>
  );
}
