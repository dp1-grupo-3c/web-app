"use client";

import { Activity, CircleAlert, CircleHelp, Database, Layers, Package, Settings, Truck, Users, Warehouse } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ConnectionBanner, OpsHud } from "@/components/hud/Hud";
import { GridMap } from "@/components/map/GridMap";
import { ALL_LAYERS } from "@/components/map/layers";
import { BreakdownsPanel } from "@/components/panels/BreakdownsPanel";
import { ClientsPanel, EMPTY_CLIENT_DRAFT, type ClientsTab } from "@/components/panels/ClientsPanel";
import { DataPanel } from "@/components/panels/DataPanel";
import { fleetDraftErrors, parseFleetDraft, sameFleet, toFleetDraft, type FleetDraft } from "@/components/panels/FleetPanel";
import { HelpPanel } from "@/components/panels/HelpPanel";
import { LegendPanel } from "@/components/panels/LegendPanel";
import { MetricsPanel } from "@/components/panels/MetricsPanel";
import { OccupancyMetrics } from "@/components/panels/OccupancyMetrics";
import { SectionsPanel } from "@/components/panels/SectionsPanel";
import { OpsConfigPanel, type ApplyNotice, type OpsConfigTab } from "@/components/panels/OpsConfigPanel";
import { draftForClient, EMPTY_DRAFT, OrdersPanel, type OrdersTab } from "@/components/panels/OrdersPanel";
import { useOperacionBands } from "@/components/panels/TrafficLight";
import { VehiclesPanel } from "@/components/panels/VehiclesPanel";
import { WarehousesPanel } from "@/components/panels/WarehousesPanel";
import { useToast } from "@/components/ui/Toast";
import { PanelPinContext, usePinnedPreference } from "@/components/workspace/PanelPin";
import { SideRail, type RailItem } from "@/components/workspace/SideRail";
import { usePanelParam } from "@/components/workspace/usePanelParam";
import { DESKTOP_QUERY, TABLET_QUERY, useMediaQuery } from "@/components/workspace/useMediaQuery";
import { Workspace } from "@/components/workspace/Workspace";
import { FLEET_DEFAULTS } from "@/config/simulacion";
import { PANEL_WIDTH } from "@/lib/constants";
import { saveBreakdownDurations, saveFleet, saveOperationBands, saveOperationSpeeds, startOperation } from "@/lib/data/actions";
import { cargarMundo } from "@/lib/data/mundo";
import { semaforoAplicado } from "@/lib/operation-semaphore";
import {
  useActiveRun,
  useFleetSettings,
  useOperacion,
  useOperacionBreakdowns,
  useOperacionClock,
  useOperacionConnection,
  useOperacionFleet,
  useOperacionKpis,
  useOperacionMapSnapshot,
  useOperacionMetrics,
  useOperacionDeliveredOrders,
  useOperacionOrders,
  useOperacionPlates,
  useOperacionTrafficLight,
  useServerBreakdowns,
} from "@/lib/data/hooks";
import { kindForDocument } from "@/lib/documento";
import { defaultBreakdownDurations, defaultSimSettings, validateBreakdownDurations } from "@/lib/sim-settings";
import type { Client, DataScope, EntityRef, FleetSettings, MapFilter, VehicleKind } from "@/lib/types";
import { WAITING_MESSAGE, highlightFor } from "./shared";
import { usePinnedOrder } from "./usePinnedOrder";
import { DailyRunControl, StopOperationButton } from "./DailyRunControl";

// "semaforo" se mantiene para enlaces antiguos: abre la pestaña Semáforo de Configurar.
const PANELS = ["menu", "config", "semaforo", "vehiculos", "almacenes", "metricas", "clientes", "pedidos", "averias", "datos", "ayuda", "leyenda"] as const;
type Panel = (typeof PANELS)[number];
/** Paneles disponibles antes de iniciar la operación. */
const IDLE_PANELS: Panel[] = ["menu", "config", "almacenes", "datos", "ayuda", "leyenda"];
const DESCRIPTIONS: Partial<Record<Panel, string>> = {
  config: "Flota, semáforos, averías y mapa de la operación.",
  vehiculos: "Ocupación, carga y avance de cada vehículo.",
  almacenes: "Stock, ocupación, ubicación y capacidad de cada almacén.",
  metricas: "Indicadores acumulados de la operación.",
  clientes: "Registra y edita clientes.",
  pedidos: "Registra pedidos y revisa los activos.",
  averias: "Registra averías y revisa las recientes.",
  datos: "Archivos de flota, ventas, bloqueos y mantenimiento.",
  ayuda: "Guía rápida de la pantalla.",
  leyenda: "Íconos del mapa y capas visibles.",
};
const SCOPE: DataScope = { kind: "ops" };
const KINDS: VehicleKind[] = ["auto", "moto", "bicicleta"];

export function DailyOperationsScreen() {
  const toast = useToast();
  const [panel, setPanel] = usePanelParam(PANELS);
  const [pinnedPreference, setPinned] = usePinnedPreference();
  // Fijar el panel solo tiene sentido en escritorio: en teléfono y tablet flota sobre el mapa.
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const pinned = pinnedPreference && desktop;
  const phone = !useMediaQuery(TABLET_QUERY);
  const { vista, cargado, running } = useOperacion();
  const connection = useOperacionConnection();
  const snapshot = useOperacionMapSnapshot();
  const kpis = useOperacionKpis();
  const clock = useOperacionClock();
  const orders = useOperacionOrders();
  const [deliveredHours, setDeliveredHours] = useState<number | null>(null);
  const deliveredOrders = useOperacionDeliveredOrders(deliveredHours);
  const metrics = useOperacionMetrics();
  const breakdowns = useOperacionBreakdowns();
  const plates = useOperacionPlates();
  const trafficLight = useOperacionTrafficLight();
  const opsFleet = useOperacionFleet();
  const serverFleet = useFleetSettings();
  // Una simulación en curso (de otra pantalla o sesión) también impide cargar datos.
  const simulationRunning = useActiveRun().running;
  const { bands, applied, setBands } = useOperacionBands();
  // Los listados reciben la configuración completa; solo usan los semáforos en %.
  const settings = useMemo(() => ({ ...defaultSimSettings(), ...applied }), [applied]);
  const bandsOnServer = semaforoAplicado(vista?.parametros, applied.warehouseFill);
  const [bandsNotice, setBandsNotice] = useState<ApplyNotice>(null);
  // Las averías arrancan con lo vigente en el servidor; un cambio allí reemplaza el borrador.
  const serverBreakdowns = useServerBreakdowns();
  const [durations, setDurations] = useState(defaultBreakdownDurations);
  const [seenBreakdowns, setSeenBreakdowns] = useState("null");
  const breakdownsKey = JSON.stringify(serverBreakdowns);
  if (serverBreakdowns && breakdownsKey !== seenBreakdowns) {
    setSeenBreakdowns(breakdownsKey);
    setDurations(serverBreakdowns);
  }
  const [breakdownsNotice, setBreakdownsNotice] = useState<ApplyNotice>(null);

  const [configTab, setConfigTab] = useState<OpsConfigTab>("flota");
  // Cada operación nueva parte de la flota por defecto (config/simulacion.ts).
  const [fleetDraft, setFleetDraft] = useState(() => toFleetDraft(FLEET_DEFAULTS));
  // Velocidades editadas con la operación en curso, hasta que se aplican.
  const [liveFleet, setLiveFleet] = useState<FleetDraft | null>(null);
  const [starting, setStarting] = useState(false);
  const [selected, setSelected] = useState<EntityRef | null>(null);
  const [layers, setLayers] = useState(ALL_LAYERS);
  // Lo que dibuja el mapa mientras los chips de color de Vehículos o Almacenes están activos.
  const [mapFilter, setMapFilter] = useState<MapFilter>({});
  const filterMapVehicles = (ids: ReadonlySet<string> | null) => setMapFilter((f) => ({ ...f, vehicles: ids }));
  const filterMapWarehouses = (ids: ReadonlySet<string> | null) => setMapFilter((f) => ({ ...f, warehouses: ids }));
  const [orderId, setOrderId] = useState<string | null>(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [orderTab, setOrderTab] = useState<OrdersTab>("lista");
  const [clientDraft, setClientDraft] = useState(EMPTY_CLIENT_DRAFT);
  const [clientTab, setClientTab] = useState<ClientsTab>("lista");
  // El registro de cliente se abrió desde un pedido: al guardar se vuelve a él.
  const [clientFromOrder, setClientFromOrder] = useState(false);
  const [picking, setPicking] = useState(false);
  // Reporte del último plan, abierto al detener la operación.
  const [planOf, setPlanOf] = useState<string | null>(null);

  // Enlaces antiguos a ?panel=semaforo.
  if (panel === "semaforo" && configTab !== "semaforo") setConfigTab("semaforo");
  useEffect(() => { if (panel === "semaforo") setPanel("config"); }, [panel, setPanel]);

  const open = (p: Panel | null) => { setPicking(false); setClientFromOrder(false); setPanel(p); };

  const start = async () => {
    setStarting(true);
    const chosen = parseFleetDraft(fleetDraft);
    // La cantidad y la capacidad se fijan en el servidor antes de iniciar (la operación carga la flota al
    // arrancar); la velocidad es propia de la operación y se envía en cuanto está en curso.
    const quantities = Object.fromEntries(KINDS.map((k) => [k, { quantity: chosen[k].quantity, capacity: chosen[k].capacity, speed: serverFleet.value[k].speed }])) as FleetSettings;
    if (!sameFleet(quantities, serverFleet.value)) {
      const saved = await saveFleet(quantities, serverFleet.value);
      if (!saved.ok) {
        setStarting(false);
        setConfigTab("flota");
        return toast.error(saved.message);
      }
    }
    // Las averías son globales: rigen desde la primera avería de la operación.
    if (!validateBreakdownDurations(durations)) {
      const saved = await saveBreakdownDurations(durations);
      if (!saved.ok) {
        setStarting(false);
        setConfigTab("averias");
        return toast.error(`No se guardaron las duraciones de avería: ${saved.message}`);
      }
    }
    const res = await startOperation();
    if (!res.ok) {
      setStarting(false);
      return toast.error(res.message);
    }
    // Un mapa guardado durante la operación anterior rige desde esta.
    void cargarMundo();
    const speeds = await saveOperationSpeeds(Object.fromEntries(KINDS.map((k) => [k, chosen[k].speed])) as Record<VehicleKind, number>);
    const semaforo = await saveOperationBands(applied.warehouseFill);
    setStarting(false);
    if (!speeds.ok) toast.error(`La operación inició, pero no se aplicaron las velocidades: ${speeds.message}`);
    if (!semaforo.ok) toast.error(`La operación inició, pero no se aplicó el semáforo: ${semaforo.message}`);
    setFleetDraft(toFleetDraft(FLEET_DEFAULTS));
    setLiveFleet(null);
    setPanel(null);
  };

  const registerClientFromOrder = (document: string) => {
    setClientDraft({ ...EMPTY_CLIENT_DRAFT, kind: kindForDocument(document) ?? "", document });
    setClientTab("nuevo");
    open("clientes");
    setClientFromOrder(true);
  };
  const orderForClient = (client: Client) => {
    setDraft((d) => draftForClient(d, client));
    setOrderTab("nuevo");
    open("pedidos");
  };

  // Antes de iniciar solo se ofrecen los paneles de configuración.
  const requested = panel === "semaforo" ? "config" : panel && !running && !IDLE_PANELS.includes(panel) ? null : panel;
  // Fijado, el panel no se cierra: sin una sección elegida muestra el menú de secciones.
  const shown = requested ?? (pinned ? "menu" : null);
  const pin = {
    pinned,
    onTogglePin: () => setPinned(!pinned),
    onBack: shown === "menu" ? undefined : () => open("menu"),
  };
  const toggle = (p: Panel) => open(shown === p ? (pinned ? "menu" : null) : p);
  const width = shown === "config" ? PANEL_WIDTH.wide : PANEL_WIDTH.default;
  const close = () => open(null);
  const activeBreakdowns = breakdowns.filter((b) => b.status === "activa").length;
  const selectedWarehouse = selected?.type === "warehouse" ? selected.id : null;
  // Vehículo fijado en el panel de vehículos: se resalta en el mapa aunque el panel esté cerrado.
  const [pinnedVehicle, setPinnedVehicle] = useState<string | null>(null);
  // Pedido fijado en el panel de pedidos: se sigue en el mapa aunque el panel esté cerrado.
  const orderPin = usePinnedOrder(running ? vista?.contextoId ?? null : null, orders, snapshot.vehicles);
  const emphasis = useMemo(
    () => {
      const vehicles = pinnedVehicle ? { vehicles: new Set([pinnedVehicle]) } : {};
      return shown === "almacenes" && selectedWarehouse ? { warehouses: new Set([selectedWarehouse]), ...vehicles } : pinnedVehicle ? vehicles : undefined;
    },
    [shown, selectedWarehouse, pinnedVehicle],
  );

  const items: RailItem<Panel>[] = running
    ? [
        { id: "config", label: "Configurar", Icon: Settings },
        { id: "vehiculos", label: "Vehículos", Icon: Truck },
        { id: "almacenes", label: "Almacenes", Icon: Warehouse },
        { id: "metricas", label: "Métricas", Icon: Activity },
        { id: "clientes", label: "Clientes", Icon: Users },
        { id: "pedidos", label: "Pedidos", Icon: Package },
        { id: "averias", label: "Averías", Icon: CircleAlert, badge: activeBreakdowns },
        { id: "datos", label: "Datos", Icon: Database },
      ]
    : [
        { id: "config", label: "Configurar", Icon: Settings },
        { id: "almacenes", label: "Almacenes", Icon: Warehouse },
        { id: "datos", label: "Datos", Icon: Database },
      ];
  const bottom: RailItem<Panel>[] = [
    { id: "ayuda", label: "Ayuda", Icon: CircleHelp },
    { id: "leyenda", label: "Leyenda", Icon: Layers },
  ];

  const shownFleet = running && opsFleet ? liveFleet ?? toFleetDraft(opsFleet) : fleetDraft;
  const applySpeeds = async () => {
    const chosen = parseFleetDraft(shownFleet);
    const res = await saveOperationSpeeds(Object.fromEntries(KINDS.map((k) => [k, chosen[k].speed])) as Record<VehicleKind, number>);
    if (res.ok) toast.success("Velocidades guardadas: rigen desde la siguiente planificación.");
    else toast.error(res.message);
  };
  // La cantidad se guarda en el servidor; la operación en curso conserva su flota.
  const saveQuantities = async () => {
    const chosen = parseFleetDraft(shownFleet);
    // La capacidad no se cambia con la operación en curso: se envía la vigente.
    const quantities = Object.fromEntries(KINDS.map((k) => [k, { quantity: chosen[k].quantity, capacity: serverFleet.value[k].capacity, speed: serverFleet.value[k].speed }])) as FleetSettings;
    const res = await saveFleet(quantities, serverFleet.value);
    if (res.ok) toast.success("Cantidades guardadas: rigen desde la próxima operación.");
    else toast.error(res.message);
  };
  const applyBands = async () => {
    setBandsNotice(null);
    const res = await saveOperationBands(applied.warehouseFill);
    setBandsNotice(res.ok ? { ok: true, text: "Semáforo aplicado." } : { ok: false, text: res.message });
  };
  const applyBreakdowns = async () => {
    setBreakdownsNotice(null);
    const res = await saveBreakdownDurations(durations);
    setBreakdownsNotice(res.ok ? { ok: true, text: "Duraciones aplicadas: rigen para las averías que se registren desde ahora." } : { ok: false, text: `No se aplicaron las duraciones: ${res.message}` });
  };

  const panelNode =
    shown === "menu" ? <SectionsPanel items={[...items, ...bottom]} descriptions={DESCRIPTIONS} onPick={open} onClose={close} width={width} />
    : shown === "config" ? (
      <OpsConfigPanel
        running={running}
        loading={!cargado}
        tab={configTab}
        onTab={setConfigTab}
        fleet={shownFleet}
        onFleet={running ? setLiveFleet : setFleetDraft}
        onApplySpeeds={running && opsFleet ? applySpeeds : undefined}
        onSaveQuantities={running && opsFleet ? saveQuantities : undefined}
        fleetErrors={fleetDraftErrors(shownFleet)}
        bands={bands}
        onBands={(b) => { setBands(b); setBandsNotice(null); }}
        onApplyBands={running ? applyBands : undefined}
        bandsOnServer={bandsOnServer}
        bandsNotice={bandsNotice}
        breakdowns={durations}
        onBreakdowns={(d) => { setDurations(d); setBreakdownsNotice(null); }}
        onApplyBreakdowns={running ? applyBreakdowns : undefined}
        breakdownsNotice={breakdownsNotice}
        starting={starting}
        onStart={start}
        onClose={close}
        width={width}
      />
    )
    : shown === "vehiculos" ? (
      <VehiclesPanel scope={SCOPE} settings={settings} selectedId={selected?.type === "vehicle" ? selected.id : null} onSelect={(id) => setSelected(id ? { type: "vehicle", id } : null)} pinnedId={pinnedVehicle} onPinChange={setPinnedVehicle} onClose={close} width={width} onMapFilter={filterMapVehicles} planSource={vista?.contextoId ? { kind: "operacion", id: vista.contextoId } : null} />
    )
    : shown === "almacenes" ? (
      <WarehousesPanel scope={SCOPE} settings={settings} selectedId={selectedWarehouse} onSelect={(id) => setSelected(id ? { type: "warehouse", id } : null)} onClose={close} width={width} locked={running || !cargado} editable={cargado} onMapFilter={filterMapWarehouses} />
    )
    : shown === "metricas" ? <MetricsPanel metrics={metrics} simulation={false} onClose={close} width={width} occupancy={<OccupancyMetrics scope={SCOPE} settings={settings} />} />
    : shown === "datos" ? <DataPanel onClose={close} width={width} locked={!cargado || simulationRunning} duringOperation={running} />
    : shown === "clientes" ? (
      <ClientsPanel
        tab={clientTab}
        onTabChange={setClientTab}
        draft={clientDraft}
        onDraftChange={setClientDraft}
        picking={picking}
        onTogglePick={() => setPicking((p) => !p)}
        onSaved={(client, created) => { if (created && clientFromOrder) orderForClient(client); }}
        onCreateOrder={orderForClient}
        onClose={close}
        width={width}
      />
    )
    : shown === "pedidos" ? (
      <OrdersPanel
        audience="operador"
        orders={orders}
        delivered={{ hours: deliveredHours, onHoursChange: setDeliveredHours, orders: deliveredOrders }}
        selectedId={orderId}
        onSelect={setOrderId}
        pinned={orderPin.pinned}
        onPinChange={orderPin.setPinned}
        draft={draft}
        onDraftChange={setDraft}
        tab={orderTab}
        onTabChange={setOrderTab}
        onRegisterClient={registerClientFromOrder}
        picking={picking}
        onTogglePick={() => setPicking((p) => !p)}
        onClose={close}
        width={width}
      />
    )
    : shown === "averias" ? <BreakdownsPanel live plates={plates} recent={breakdowns} onClose={close} width={width} />
    : shown === "ayuda" ? <HelpPanel audience="operador" onClose={close} width={width} />
    : shown === "leyenda" ? <LegendPanel layers={layers} onToggle={(l, on) => setLayers((x) => ({ ...x, [l]: on }))} onClose={close} width={width} />
    : null;

  return (
    <Workspace
      map={
        <>
          <GridMap
            snapshot={snapshot}
            filter={mapFilter}
            orders={orders}
            trafficLight={trafficLight}
            vehicleBands={applied.vehicleOccupancy}
            warehouseFillBands={applied.warehouseFill}
            neutralWarehouses={!running}
            emphasis={emphasis}
            layers={layers}
            onOpenOrder={(id) => { setOrderId(id); setOrderTab("lista"); open("pedidos"); }}
            focusOrder={orderPin.pinned && { id: orderPin.pinned.order.id, destination: orderPin.pinned.order.destination, delivered: orderPin.pinned.delivered }}
            selected={selected}
            onSelect={setSelected}
            highlight={shown === "clientes" ? highlightFor(orders, null, clientDraft) : highlightFor(orders, orderId, shown === "pedidos" ? draft : undefined)}
            pickMode={picking}
            onPick={(c) => {
              const coords = { x: String(c.x), y: String(c.y) };
              if (shown === "clientes") setClientDraft((d) => ({ ...d, ...coords }));
              else setDraft((d) => ({ ...d, ...coords }));
              setPicking(false);
            }}
            onCancelPick={() => setPicking(false)}
            emptyMessage={running ? WAITING_MESSAGE : undefined}
          />
          <DailyRunControl onConfigure={() => open("config")} onHelp={() => open("ayuda")} planOf={planOf} onPlanOf={setPlanOf} bands={applied} hidden={!!shown && shown !== "menu"} />
        </>
      }
      hud={
        <>
          {running && <OpsHud connection={connection} clock={clock} kpis={kpis} onOpenOrders={() => open("pedidos")} onOpenBreakdowns={() => open("averias")} stop={<StopOperationButton onStopped={setPlanOf} />} />}
          {running && <ConnectionBanner state={connection} />}
        </>
      }
      // En teléfono el panel tapa el mapa: se oculta mientras se elige el punto.
      panel={picking && phone ? null : panelNode && <PanelPinContext.Provider value={desktop ? pin : null}>{panelNode}</PanelPinContext.Provider>}
      panelFloating={!pinned}
      rail={<SideRail items={items} bottomItems={bottom} active={shown} onToggle={toggle} homeHref="/operaciones" />}
    />
  );
}
