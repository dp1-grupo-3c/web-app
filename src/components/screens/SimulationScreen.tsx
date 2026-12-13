"use client";

import { Activity, CircleAlert, CircleHelp, Database, Layers, Package, Settings, Truck, Warehouse } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SimHud, type PaceChange } from "@/components/hud/SimHud";
import { GridMap } from "@/components/map/GridMap";
import { PendingChangeChip } from "@/components/map/PendingChangeChip";
import { ALL_LAYERS } from "@/components/map/layers";
import { BreakdownsPanel } from "@/components/panels/BreakdownsPanel";
import { DataPanel } from "@/components/panels/DataPanel";
import { fleetDraftErrors, parseFleetDraft, sameFleet, toFleetDraft, type FleetDraft } from "@/components/panels/FleetPanel";
import { HelpPanel } from "@/components/panels/HelpPanel";
import { LegendPanel } from "@/components/panels/LegendPanel";
import { MetricsPanel } from "@/components/panels/MetricsPanel";
import { OccupancyMetrics } from "@/components/panels/OccupancyMetrics";
import { EMPTY_DRAFT, type OrdersHighlight } from "@/components/panels/OrdersPanel";
import { SimOrdersPanel } from "@/components/panels/SimOrdersPanel";
import { SectionsPanel } from "@/components/panels/SectionsPanel";
import { SimConfigPanel, type ConfigTab } from "@/components/panels/SimConfigPanel";
import { VehiclesPanel } from "@/components/panels/VehiclesPanel";
import { WarehousesPanel } from "@/components/panels/WarehousesPanel";
import { BufferingDialog } from "@/components/simulation/BufferingDialog";
import { ConfirmCancelDialog } from "@/components/simulation/ConfirmCancelDialog";
import { OtherRunNotice, RUN_TITLE } from "@/components/simulation/OtherRunNotice";
import { SimOnboarding } from "@/components/simulation/SimOnboarding";
import { SimulationSummaryModal } from "@/components/simulation/SimulationSummaryModal";
import { useToast } from "@/components/ui/Toast";
import { PanelPinContext, usePinnedPreference } from "@/components/workspace/PanelPin";
import { DESKTOP_QUERY, useMediaQuery } from "@/components/workspace/useMediaQuery";
import { SideRail, type RailItem } from "@/components/workspace/SideRail";
import { usePanelParam } from "@/components/workspace/usePanelParam";
import { Workspace } from "@/components/workspace/Workspace";
import { DEFAULT_TRAFFIC_LIGHT, PANEL_WIDTH } from "@/lib/constants";
import { esFinal } from "@/lib/backend/estado";
import { DEFAULT_START_TIME, FLEET_DEFAULTS } from "@/config/simulacion";
import { cancelSimulation, forgetSimulation, saveFleet, setSimulationPace, startSimulation } from "@/lib/data/actions";
import { cargarMundo } from "@/lib/data/mundo";
import { TIPO_POR_MODO } from "@/lib/data/adapters";
import { useActiveRun, useBreakdowns, useBufferVariant, useFleetSettings, useMapSnapshot, useMetrics, useOrdersWithDestinations, usePlayback, useRunSettings, useSavedTrafficLight, useServerBreakdowns, useSimulationFeed, useSimulationPace, useVehiclePlates } from "@/lib/data/hooks";
import { toISODate } from "@/lib/format";
import { defaultSimSettings } from "@/lib/sim-settings";
import type { DataScope, EntityRef, FleetSettings, MapFilter, SimulationMode, SimulationOutcome } from "@/lib/types";
import { WAITING_MESSAGE, highlightFor } from "./shared";
import { usePinnedOrder } from "./usePinnedOrder";

const PANELS = ["menu", "config", "flota", "vehiculos", "almacenes", "metricas", "pedidos", "averias", "datos", "ayuda", "leyenda"] as const;
type Panel = (typeof PANELS)[number];
const DESCRIPTIONS: Partial<Record<Panel, string>> = {
  config: "Fecha y hora de inicio, flota, semáforos y averías.",
  vehiculos: "Ocupación, carga y avance de cada vehículo.",
  almacenes: "Stock, ocupación, ubicación y capacidad de cada almacén.",
  metricas: "Indicadores acumulados de la simulación.",
  pedidos: "Pedidos activos y su destino en el mapa.",
  averias: "Registra averías y revisa las recientes.",
  datos: "Archivos de flota, bloqueos y mantenimiento.",
  ayuda: "Guía rápida de la pantalla.",
  leyenda: "Íconos del mapa y capas visibles.",
};
const SCOPES: Record<SimulationMode, DataScope> = { "5d": { kind: "sim", mode: "5d" }, colapso: { kind: "sim", mode: "colapso" } };
const noop = () => {};

type Phase = "idle" | "running" | "ended";

export function SimulationScreen({ mode }: { mode: SimulationMode }) {
  const scope = SCOPES[mode];
  const toast = useToast();
  const [panel, setPanel] = usePanelParam(PANELS);
  const [pinnedPreference, setPinned] = usePinnedPreference();
  // Fijar el panel solo tiene sentido en escritorio: en teléfono y tablet flota sobre el mapa.
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const pinned = pinnedPreference && desktop;
  const snapshot = useMapSnapshot(scope);
  const { orders, destinations: knownDestinations } = useOrdersWithDestinations(scope);
  const metrics = useMetrics(scope);
  const breakdowns = useBreakdowns(scope);
  const plates = useVehiclePlates(scope);
  const feed = useSimulationFeed(mode);
  const active = useActiveRun();
  const savedTrafficLight = useSavedTrafficLight();
  const fleet = useFleetSettings();
  const bufferVariant = useBufferVariant();
  const play = usePlayback(mode);
  const pace = useSimulationPace(mode);
  const changePace = async (change: PaceChange) => {
    const res = await setSimulationPace(change);
    if (!res.ok) toast.error(`No se cambió la velocidad de la simulación: ${res.message}`);
  };

  const [cancelledId, setCancelledId] = useState<string | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(() => toISODate(new Date()));
  // El servidor aún pide umbrales en paquetes; se envían los de fábrica y la interfaz solo usa %.
  const trafficLight = DEFAULT_TRAFFIC_LIGHT;
  const [starting, setStarting] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [selected, setSelected] = useState<EntityRef | null>(null);
  const [layers, setLayers] = useState(ALL_LAYERS);
  // Lo que dibuja el mapa mientras los chips de color de Vehículos o Almacenes están activos.
  const [mapFilter, setMapFilter] = useState<MapFilter>({});
  const filterMapVehicles = (ids: ReadonlySet<string> | null) => setMapFilter((f) => ({ ...f, vehicles: ids }));
  const filterMapWarehouses = (ids: ReadonlySet<string> | null) => setMapFilter((f) => ({ ...f, warehouses: ids }));
  const [orderId, setOrderId] = useState<string | null>(null);
  const [configTab, setConfigTab] = useState<ConfigTab>("general");
  const [settings, setSettings] = useState(defaultSimSettings);
  // Respaldo estable (no un objeto nuevo en cada render) para las corridas sin configuración conocida.
  const [fallbackSettings] = useState(defaultSimSettings);
  // Borrador de la flota: cada simulación nueva parte de la flota por defecto
  // (config/simulacion.ts), no de lo que dejó la corrida anterior en el servidor.
  const [fleetDraft, setFleetDraft] = useState(() => ({ draft: toFleetDraft(FLEET_DEFAULTS) }));
  // Velocidades editadas durante la corrida: se envían al servidor y rigen desde la siguiente planificación.
  const [liveFleet, setLiveFleet] = useState<FleetDraft | null>(null);
  // Las averías arrancan con lo vigente en el servidor; un cambio allí reemplaza el borrador.
  const serverBreakdowns = useServerBreakdowns();
  const breakdownsKey = JSON.stringify(serverBreakdowns);
  const [seenBreakdowns, setSeenBreakdowns] = useState("null");
  if (serverBreakdowns && breakdownsKey !== seenBreakdowns) {
    setSeenBreakdowns(breakdownsKey);
    setSettings((s) => ({ ...s, breakdownDurations: serverBreakdowns }));
  }

  // La flota ahora es una pestaña de la configuración: ?panel=flota sigue funcionando.
  if (panel === "flota" && configTab !== "flota") setConfigTab("flota");
  useEffect(() => { if (panel === "flota") setPanel("config"); }, [panel, setPanel]);

  // El backend ejecuta una sola corrida a la vez: la fase sale de esa corrida,
  // no de si se inició desde esta pantalla, para retomarla al recargar,
  // al volver a la pantalla o cuando la inició otra sesión.
  const own = active.corrida?.tipo === TIPO_POR_MODO[mode] ? active.corrida : null;
  const other = active.running && active.corrida && !own ? active.corrida : null;
  const syncing = !!active.id && !active.corrida; // id conocido por /salud, detalle aún en camino
  const cancelledByUser = !!own && cancelledId === own.id;
  // La simulación termina por el servidor (éxito, colapso o error) o porque el usuario la cancela.
  const ended = !!own && (esFinal(own.estado) || feed.outcome != null || cancelledByUser);
  const outcome: SimulationOutcome | null = feed.outcome ?? (cancelledByUser ? "cancelada" : null);
  const effectivePhase: Phase = !own ? "idle" : ended ? "ended" : "running";
  const runStartDate = own?.primerDia ?? startDate;
  const runTrafficLight = own ? savedTrafficLight : trafficLight;
  // Durante la corrida se muestran los valores con los que el usuario la comenzó.
  const runSettings = useRunSettings(own?.id);
  const shownSettings = own ? runSettings?.settings ?? fallbackSettings : settings;
  const shownFleet = own ? liveFleet ?? toFleetDraft(runSettings?.fleet ?? fleet.value) : fleetDraft.draft;
  const applySpeeds = async () => {
    const next = parseFleetDraft(shownFleet);
    const kinds = Object.keys(fleet.value) as (keyof FleetSettings)[];
    const res = await saveFleet(Object.fromEntries(kinds.map((k) => [k, { ...fleet.value[k], speed: next[k].speed }])) as FleetSettings, fleet.value);
    if (res.ok) toast.success("Velocidades guardadas: rigen desde la siguiente planificación.");
    else toast.error(res.message);
  };

  const width = panel === "config" ? PANEL_WIDTH.wide : PANEL_WIDTH.default;
  const close = () => setPanel(null);

  const start = async () => {
    setStarting(true);
    // La flota se aplica justo antes de comenzar; si el servidor la rechaza, no se inicia.
    const chosenFleet = parseFleetDraft(fleetDraft.draft);
    if (!sameFleet(chosenFleet, fleet.value)) {
      const saved = await saveFleet(chosenFleet, fleet.value);
      if (!saved.ok) {
        setStarting(false);
        setConfigTab("flota");
        return toast.error(saved.message);
      }
    }
    const chosen = { ...settings, startTime: settings.startTime.trim() || DEFAULT_START_TIME };
    const res = await startSimulation({ mode, startDate, trafficLight, settings: chosen, fleet: chosenFleet });
    setStarting(false);
    if (!res.ok) return toast.error(res.message);
    // Un mapa guardado durante una operación diaria rige desde esta corrida.
    void cargarMundo();
    setPanel(null);
  };
  const confirmCancel = async () => {
    if (!confirming) return;
    const stoppingOther = confirming === other?.id;
    setCancelling(true);
    const res = await cancelSimulation(confirming);
    setCancelling(false);
    setConfirming(null);
    if (!res.ok) return toast.error(res.message);
    if (stoppingOther) return toast.success("Se detuvo la corrida anterior. Ya puedes configurar esta simulación.");
    setCancelledId(confirming);
    setPanel(null);
  };
  const newSimulation = () => {
    forgetSimulation();
    setFleetDraft({ draft: toFleetDraft(FLEET_DEFAULTS) });
    setLiveFleet(null);
    setCancelledId(null);
    setDismissedId(null);
    setPanel("config");
  };

  const idle = effectivePhase === "idle";
  const items: RailItem<Panel>[] = idle
    ? [{ id: "config", label: "Configurar", Icon: Settings }, { id: "almacenes", label: "Almacenes", Icon: Warehouse }, { id: "datos", label: "Datos", Icon: Database }]
    : [
        { id: "config", label: "Configurar", Icon: Settings },
        { id: "vehiculos", label: "Vehículos", Icon: Truck },
        { id: "almacenes", label: "Almacenes", Icon: Warehouse },
        { id: "metricas", label: "Métricas", Icon: Activity },
        { id: "pedidos", label: "Pedidos", Icon: Package },
        { id: "averias", label: "Averías", Icon: CircleAlert, badge: breakdowns.filter((b) => b.status === "activa").length },
        { id: "datos", label: "Datos", Icon: Database },
      ];
  const bottom: RailItem<Panel>[] = [
    { id: "ayuda", label: "Ayuda", Icon: CircleHelp },
    { id: "leyenda", label: "Leyenda", Icon: Layers },
  ];
  // Durante la configuración solo se ofrecen los paneles disponibles.
  const requested = panel === "flota" ? "config" : idle && panel && !["menu", "config", "almacenes", "datos", "ayuda", "leyenda"].includes(panel) ? null : panel;
  // Fijado, el panel no se cierra: sin una sección elegida muestra el menú de secciones.
  const shown = requested ?? (pinned ? "menu" : null);
  const section = shown === "menu" ? null : shown;
  const pin = {
    pinned,
    onTogglePin: () => setPinned(!pinned),
    onBack: shown === "menu" ? undefined : () => setPanel("menu"),
  };

  // Con el listado de almacenes abierto, el almacén elegido se resalta en el mapa.
  const selectedWarehouse = selected?.type === "warehouse" ? selected.id : null;
  // Con el listado de pedidos abierto: el pedido elegido resalta los vehículos
  // que lo entregan, y el vehículo elegido en el mapa resalta sus pedidos.
  const selectedVehicle = selected?.type === "vehicle" ? selected.id : null;
  // Vehículo fijado en el panel de vehículos; se descarta al cambiar de corrida.
  const [vehiclePin, setVehiclePin] = useState<{ run: string | null; id: string } | null>(null);
  const pinnedVehicle = vehiclePin && vehiclePin.run === (own?.id ?? null) ? vehiclePin.id : null;
  // Pedido fijado en el panel de pedidos: se sigue en el mapa aunque el panel esté cerrado.
  const orderPin = usePinnedOrder(own?.id ?? null, orders, snapshot.vehicles);
  const orderCarriers = useMemo(() => {
    if (shown !== "pedidos" || !orderId) return null;
    return new Set(snapshot.vehicles.filter((v) => v.orders.some((o) => o.orderId === orderId)).map((v) => v.id));
  }, [shown, orderId, snapshot.vehicles]);
  const ordersHighlight = useMemo((): OrdersHighlight | null => {
    if (shown !== "pedidos" || !selectedVehicle) return null;
    const v = snapshot.vehicles.find((x) => x.id === selectedVehicle);
    return v ? { vehicle: v.plate, ids: new Set(v.orders.map((o) => o.orderId)) } : null;
  }, [shown, selectedVehicle, snapshot.vehicles]);
  const emphasis = useMemo(
    () => (shown === "almacenes" && selectedWarehouse ? { warehouses: new Set([selectedWarehouse]), ...(pinnedVehicle ? { vehicles: new Set([pinnedVehicle]) } : {}) }
      : orderCarriers?.size || pinnedVehicle ? { vehicles: new Set([...(orderCarriers ?? []), ...(pinnedVehicle ? [pinnedVehicle] : [])]) }
      : undefined),
    [shown, selectedWarehouse, orderCarriers, pinnedVehicle],
  );

  const panelNode =
    shown === "menu" ? <SectionsPanel items={[...items, ...bottom]} descriptions={DESCRIPTIONS} onPick={setPanel} onClose={close} width={width} />
    : shown === "config" ? (
      <SimConfigPanel
        mode={mode}
        readOnly={!idle || !!other || syncing}
        worldLocked={effectivePhase === "running" || !!other || syncing}
        tab={configTab}
        onTab={setConfigTab}
        startDate={runStartDate}
        onStartDate={setStartDate}
        settings={shownSettings}
        onSettings={setSettings}
        fleet={shownFleet}
        onFleet={(draft) => (own ? setLiveFleet(draft) : setFleetDraft((f) => ({ ...f, draft })))}
        onApplySpeeds={effectivePhase === "running" ? applySpeeds : undefined}
        fleetErrors={fleetDraftErrors(shownFleet)}
        starting={starting}
        onStart={start}
        onClose={close}
        width={width}
      />
    )
    : shown === "vehiculos" ? (
      <VehiclesPanel scope={scope} settings={shownSettings} selectedId={selected?.type === "vehicle" ? selected.id : null} onSelect={(id) => setSelected(id ? { type: "vehicle", id } : null)} pinnedId={pinnedVehicle} onPinChange={(id) => setVehiclePin(id ? { run: own?.id ?? null, id } : null)} onClose={close} width={width} onMapFilter={filterMapVehicles} planSource={own ? { kind: "simulacion", id: own.id } : null} />
    )
    : shown === "almacenes" ? (
      <WarehousesPanel scope={scope} settings={shownSettings} selectedId={selectedWarehouse} onSelect={(id) => setSelected(id ? { type: "warehouse", id } : null)} onClose={close} width={width} locked={effectivePhase === "running" || !!other || syncing} onMapFilter={filterMapWarehouses} />
    )
    : shown === "metricas" ? <MetricsPanel metrics={metrics} simulation onClose={close} width={width} occupancy={<OccupancyMetrics scope={scope} settings={shownSettings} />} />
    : shown === "pedidos" ? (
      <SimOrdersPanel scope={scope} orders={orders} selectedId={orderId} onSelect={setOrderId} highlight={ordersHighlight} pinned={orderPin.pinned} onPinChange={orderPin.setPinned} draft={EMPTY_DRAFT} onDraftChange={noop} picking={false} onTogglePick={noop} onClose={close} width={width} />
    )
    : shown === "averias" ? <BreakdownsPanel plates={plates} recent={breakdowns} onClose={close} width={width} />
    : shown === "datos" ? <DataPanel onClose={close} width={width} locked={!idle || !!other || syncing} />
    : shown === "ayuda" ? <HelpPanel audience="simulacion" onClose={close} width={width} />
    : shown === "leyenda" ? <LegendPanel layers={layers} onToggle={(l, on) => setLayers((x) => ({ ...x, [l]: on }))} onClose={close} width={width} />
    : null;

  return (
    <Workspace
      map={
        <>
          <GridMap
            snapshot={snapshot}
            paused={play.paused}
            filter={mapFilter}
          orders={orders}
          knownDestinations={knownDestinations}
            trafficLight={runTrafficLight}
            layers={layers}
            neutralWarehouses={idle}
            vehicleBands={shownSettings.vehicleOccupancy}
            emphasis={emphasis}
            warehouseFillBands={shownSettings.warehouseFill}
            selected={selected}
            onSelect={setSelected}
            highlight={highlightFor(orders, orderId)}
            onOpenOrder={(id) => { setOrderId(id); setPanel("pedidos"); }}
            focusOrder={orderPin.pinned && { id: orderPin.pinned.order.id, destination: orderPin.pinned.order.destination, delivered: orderPin.pinned.delivered }}
            emptyMessage={idle && !syncing ? undefined : WAITING_MESSAGE}
            status={!idle && (
              <>
                <PendingChangeChip pending={play.pending} />
                {process.env.NODE_ENV === "development" && <span className="rounded bg-panel/80 px-1.5 text-[11px] text-n500">buffer: {bufferVariant} ({play.target})</span>}
              </>
            )}
          />
          {other && !section && <OtherRunNotice tipo={other.tipo} primerDia={other.primerDia} onStop={() => setConfirming(other.id)} />}
          {idle && !other && !syncing && !section && <SimOnboarding mode={mode} onConfigure={() => setPanel("config")} onHelp={() => setPanel("ayuda")} />}
        </>
      }
      hud={
        !idle && (
          <SimHud
            mode={mode}
            start={own?.fechaHoraInicio ?? runStartDate}
            clock={feed.clock}
            ended={ended}
            lagSeconds={play.lagSeconds}
            pace={pace}
            onPace={changePace}
            onCancel={() => own && setConfirming(own.id)}
          />
        )
      }
      panel={panelNode && <PanelPinContext.Provider value={desktop ? pin : null}>{panelNode}</PanelPinContext.Provider>}
      panelFloating={!pinned}
      rail={<SideRail items={items} bottomItems={bottom} active={shown} onToggle={(p) => setPanel(shown === p ? (pinned ? "menu" : null) : p)} homeHref="/operaciones" />}
      overlay={
        <>
          {confirming && (
            confirming === other?.id ? (
              <ConfirmCancelDialog
                busy={cancelling}
                onKeep={() => setConfirming(null)}
                onConfirm={confirmCancel}
                title={`¿Detener «${RUN_TITLE[other.tipo]}»?`}
                description="La corrida se detendrá para todas las sesiones conectadas y no podrás reanudarla."
              />
            ) : <ConfirmCancelDialog busy={cancelling} onKeep={() => setConfirming(null)} onConfirm={confirmCancel} />
          )}
          {effectivePhase === "running" && play.phase === "llenando" && <BufferingDialog queued={play.queued} target={play.target} />}
          {ended && outcome && dismissedId !== own?.id && (
            <SimulationSummaryModal
              mode={mode}
              outcome={outcome}
              startDate={feed.summary?.startDate ?? runStartDate}
              summary={feed.summary}
              bands={shownSettings}
              errorMessage={feed.error}
              runId={own?.id ?? null}
              onClose={() => setDismissedId(own?.id ?? null)}
              onNew={newSimulation}
            />
          )}
        </>
      }
    />
  );
}
