"use client";

import { Building2, Clock, Crosshair, MapPin, Package, PackageCheck, Pin, Plus, Search, Truck, UserPlus, UserRound, Users } from "lucide-react";
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Button } from "@/components/ui/Button";
import { Chip, RadioCardGroup, SegmentedControl } from "@/components/ui/choice";
import { Alert, Badge, EmptyState } from "@/components/ui/feedback";
import { ErrorMessage, Field, NumberInput, SearchInput, TextInput } from "@/components/ui/form";
import { Pagination } from "@/components/ui/Pagination";
import { useToast } from "@/components/ui/Toast";
import { PanelSection, SidePanel } from "@/components/workspace/SidePanel";
import { DefinitionList } from "@/components/map/EntityPopover";
import { cn } from "@/lib/cn";
import { GRID, PRIORITIES, priorityInfo } from "@/lib/constants";
import { ADDRESS_MAX_LENGTH, MAX_PACKAGES_PER_ORDER, RECENT_DELIVERIES_WINDOW_MIN } from "@/config/simulacion";
import { findClient, registerOrder } from "@/lib/data/actions";
import { CLIENT_CODE_MAX_LENGTH, DEFAULT_CLIENT_MODE, clientCodeError, freeClientFields, nodeAddress, readClientMode, saveClientMode, type ClientMode } from "@/lib/client-code";
import { DOCUMENT_LABEL, documentError, kindForDocument } from "@/lib/documento";
import { formatCoord, formatDuration } from "@/lib/format";
import type { Client, Coord, Order, OrderStatus, PriorityCode } from "@/lib/types";
import type { PinnedOrder } from "@/components/screens/usePinnedOrder";
import { integerInRange, textMax } from "@/lib/validation";

/**
 * `client` es el cliente registrado que corresponde a `document`; sin él no se
 * puede registrar el pedido. Dirección y destino se precargan del cliente y
 * pueden cambiarse solo para este pedido.
 */
export type OrderDraft = { document: string; client: Client | null; clientCode: string; address: string; x: string; y: string; packages: string; priority: PriorityCode | "" };
export const EMPTY_DRAFT: OrderDraft = { document: "", client: null, clientCode: "", address: "", x: "", y: "", packages: "", priority: "" };

/** Borrador para un cliente ya elegido; conserva paquetes y prioridad si ya se habían indicado. */
export const draftForClient = (d: OrderDraft, c: Client): OrderDraft =>
  ({ ...d, document: c.document, client: c, address: c.address, x: String(c.location.x), y: String(c.location.y) });

/** La entrega del borrador ya no es la habitual del cliente: se cambió para este pedido. */
const hasCustomDelivery = (d: OrderDraft, c: Client) =>
  d.address !== c.address || d.x !== String(c.location.x) || d.y !== String(c.location.y);

export type OrdersTab = "lista" | "nuevo";

type Errors = Partial<Record<keyof OrderDraft, string>>;

/** Con código de cliente no se pide un cliente registrado y la dirección es opcional. */
function validate(d: OrderDraft, mode: ClientMode): Errors {
  const byCode = mode === "codigo";
  const e: Partial<Record<keyof OrderDraft, string | null>> = {
    document: byCode ? null : !d.document
      ? "Completa este campo para continuar."
      : d.client?.document !== d.document
        ? "Este documento no corresponde a un cliente registrado."
        : null,
    clientCode: byCode ? clientCodeError(d.clientCode) : null,
    address: byCode && !d.address.trim() ? null : textMax(d.address, ADDRESS_MAX_LENGTH),
    x: integerInRange(d.x, 0, GRID.width),
    y: integerInRange(d.y, 0, GRID.height),
    packages: integerInRange(d.packages, 1, MAX_PACKAGES_PER_ORDER),
    priority: d.priority ? null : "Elige una prioridad.",
  };
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Errors;
}

const STATUS: Record<OrderStatus, { label: string; tone: "ok" | "warn" | "neutral" }> = {
  por_asignar: { label: "Por asignar", tone: "warn" },
  en_almacen: { label: "En almacén", tone: "neutral" },
  en_ruta: { label: "En ruta", tone: "ok" },
  entregado: { label: "Entregado", tone: "ok" },
};

/** Seguimiento que la simulación agrega a cada pedido (opcional). Horas ya formateadas. */
export type OrderTracking = {
  /** Vehículos que lo entregan; `loaded` = ya va a bordo (si no, tras una recarga). */
  carriers: { plate: string; loaded: boolean; packages: number }[];
  currentPoint: Coord | null;
  departure: string;
  arrival: string;
};

/** Pedidos que entrega el vehículo elegido en el mapa. */
export type OrdersHighlight = { vehicle: string; ids: ReadonlySet<string> };

/** Filtro de entregados recientes: `hours` null = apagado; `orders`, los entregados en esa ventana. */
export type DeliveredFilter = { hours: number | null; onHoursChange: (hours: number | null) => void; orders: Order[] };

const DEFAULT_DELIVERED_HOURS = RECENT_DELIVERIES_WINDOW_MIN / 60;
const MAX_DELIVERED_HOURS = 120;

type OrdersPanelProps = {
  audience: "operador" | "cliente" | "simulacion";
  orders: Order[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  draft: OrderDraft;
  onDraftChange: Dispatch<SetStateAction<OrderDraft>>;
  picking: boolean;
  onTogglePick: () => void;
  onClose: () => void;
  width: number;
  /** Pestaña controlada por la pantalla; sin ella, el panel la gestiona solo. */
  tab?: OrdersTab;
  onTabChange?: (t: OrdersTab) => void;
  /** Documento sin cliente registrado: la pantalla abre el registro de clientes. */
  onRegisterClient?: (document: string) => void;
  tracking?: ReadonlyMap<string, OrderTracking>;
  highlight?: OrdersHighlight | null;
  delivered?: DeliveredFilter;
  /** Pedido fijado: va arriba de la lista y su ruta es la única en el mapa. */
  pinned?: PinnedOrder | null;
  onPinChange?: (order: Order | null) => void;
};

export function OrdersPanel({ audience, orders, selectedId, onSelect, draft, onDraftChange, picking, onTogglePick, onClose, width, tab: controlledTab, onTabChange, onRegisterClient, tracking, highlight, delivered, pinned, onPinChange }: OrdersPanelProps) {
  const toast = useToast();
  const canRegister = audience === "operador";
  const [ownTab, setOwnTab] = useState<OrdersTab>("lista");
  const tab = controlledTab ?? ownTab;
  const setTab = onTabChange ?? setOwnTab;
  // Un error se muestra solo mientras el campo conserve el valor que se validó
  // (así desaparece al editarlo o al elegir el destino en el mapa).
  const [checked, setChecked] = useState<{ errors: Errors; draft: OrderDraft }>({ errors: {}, draft: EMPTY_DRAFT });
  const [submitting, setSubmitting] = useState(false);
  const formMode = canRegister && tab === "nuevo";
  const errors = Object.fromEntries(
    Object.entries(checked.errors).filter(([k]) => draft[k as keyof OrderDraft] === checked.draft[k as keyof OrderDraft]),
  ) as Errors;

  const change = (patch: Partial<OrderDraft>) => onDraftChange((d) => ({ ...d, ...patch }));
  const [clientMode, setClientMode] = useClientMode();

  const submit = async () => {
    const e = validate(draft, clientMode);
    setChecked({ errors: e, draft });
    if (Object.keys(e).length) return toast.error("Faltan algunos datos. Revisa los campos marcados.");
    const destination = { x: +draft.x, y: +draft.y };
    const client = draft.client as Client;
    const who = clientMode === "codigo"
      ? freeClientFields(draft.clientCode, draft.address, destination)
      : { clientCode: client.document, clientName: client.name, clientPhone: client.phone, address: draft.address.trim() };
    setSubmitting(true);
    const res = await registerOrder({
      ...who,
      destination,
      packages: +draft.packages,
      priority: draft.priority as PriorityCode,
    });
    setSubmitting(false);
    if (!res.ok) return toast.error(res.message);
    toast.success(res.data?.orderId
      ? `¡Listo! El pedido ${res.data.orderId} de ${who.clientCode} se registró correctamente.`
      : `Recibimos el pedido de ${who.clientCode}. Aparecerá en la lista en cuanto el servidor lo registre.`);
    onDraftChange(EMPTY_DRAFT);
    setTab("lista");
  };

  return (
    <SidePanel
      title="Pedidos"
      subtitle={audience === "cliente" ? "Encuentra tu pedido y mira dónde está." : canRegister ? "Registra y sigue los pedidos activos." : "Pedidos activos de la simulación."}
      onClose={onClose}
      width={width}
      footer={formMode && (
        <>
          <Button variant="text" onClick={() => { onDraftChange(EMPTY_DRAFT); setChecked({ errors: {}, draft: EMPTY_DRAFT }); }}>Limpiar</Button>
          <Button className="flex-1" onClick={submit} loading={submitting} loadingText="Registrando…">Registrar pedido</Button>
        </>
      )}
    >
      {canRegister && (
        <SegmentedControl
          label="Vista de pedidos"
          value={tab}
          onChange={setTab}
          options={[{ value: "lista", label: "Activos", count: orders.length }, { value: "nuevo", label: "Registrar pedido" }]}
        />
      )}
      {formMode ? (
        <OrderForm draft={draft} errors={errors} change={change} onDraftChange={onDraftChange} picking={picking} onTogglePick={onTogglePick} onRegisterClient={onRegisterClient} clientMode={clientMode} onClientModeChange={setClientMode} />
      ) : (
        <OrdersList audience={audience} orders={orders} selectedId={selectedId} onSelect={onSelect} tracking={tracking} highlight={highlight ?? null} delivered={delivered} pinned={pinned ?? null} onPinChange={onPinChange} onNew={canRegister ? () => setTab("nuevo") : undefined} />
      )}
    </SidePanel>
  );
}

/** Cliente registrado o código libre; la opción se recuerda en este navegador. */
function useClientMode(): [ClientMode, (mode: ClientMode) => void] {
  const [mode, setMode] = useState<ClientMode>(DEFAULT_CLIENT_MODE);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage solo existe en el cliente
    setMode(readClientMode());
  }, []);
  const set = (next: ClientMode) => {
    setMode(next);
    saveClientMode(next);
  };
  return [mode, set];
}

type Lookup = { document: string; state: "buscando" | "no_registrado" | "error"; message?: string } | null;

/** Espera tras el último dígito: con 8 dígitos aún puede estar escribiéndose un RUC. */
const LOOKUP_DELAY_MS = 350;

type OrderFormProps = {
  draft: OrderDraft;
  errors: Errors;
  change: (p: Partial<OrderDraft>) => void;
  onDraftChange: Dispatch<SetStateAction<OrderDraft>>;
  picking: boolean;
  onTogglePick: () => void;
  onRegisterClient?: (document: string) => void;
  clientMode: ClientMode;
  onClientModeChange: (mode: ClientMode) => void;
};

function OrderForm({ draft, errors, change, onDraftChange, picking, onTogglePick, onRegisterClient, clientMode, onClientModeChange }: OrderFormProps) {
  const [lookup, setLookup] = useState<Lookup>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onDocument = (raw: string) => {
    const document = raw.replace(/\D/g, "").slice(0, 11);
    // Otro documento invalida el cliente elegido. Su entrega precargada se quita; una escrita a mano se conserva.
    onDraftChange((d) => {
      if (!d.client || d.client.document === document) return { ...d, document };
      const prefilled = !hasCustomDelivery(d, d.client);
      return { ...d, document, client: null, ...(prefilled ? { address: "", x: "", y: "" } : {}) };
    });
    clearTimeout(timer.current);
    const kind = kindForDocument(document);
    const invalid = kind && documentError(kind, document);
    if (!kind || invalid) return setLookup(invalid ? { document, state: "error", message: invalid } : null);
    if (draft.client?.document === document) return setLookup(null);
    setLookup({ document, state: "buscando" });
    timer.current = setTimeout(async () => {
      const res = await findClient(document);
      // Solo aplica si el documento sigue siendo el que se buscó.
      setLookup((l) => {
        if (l?.document !== document) return l;
        if (!res.ok) return { document, state: "error", message: res.message };
        return res.data ? null : { document, state: "no_registrado" };
      });
      if (res.ok && res.data) {
        const client = res.data;
        onDraftChange((d) => (d.document === document ? draftForClient(d, client) : d));
      }
    }, LOOKUP_DELAY_MS);
  };

  const byCode = clientMode === "codigo";
  const client = !byCode && draft.client?.document === draft.document ? draft.client : null;
  const current = !byCode && lookup?.document === draft.document ? lookup : null;
  const custom = client && hasCustomDelivery(draft, client);
  const destination = draft.x && draft.y ? { x: +draft.x, y: +draft.y } : null;
  return (
    <form id="order-form" noValidate onSubmit={(e) => e.preventDefault()} className="contents">
      <PanelSection title="Cliente" icon={<Users className="size-[18px]" aria-hidden />}>
        <SegmentedControl
          label="Cómo indicar el cliente"
          value={clientMode}
          onChange={onClientModeChange}
          options={[{ value: "registrado", label: "Cliente registrado" }, { value: "codigo", label: "Código de cliente" }]}
        />
        {byCode ? (
          <Field label="Código de cliente" htmlFor="o-code" required error={errors.clientCode} help="Por ejemplo c9999. No necesita estar registrado.">
            <TextInput id="o-code" autoComplete="off" maxLength={CLIENT_CODE_MAX_LENGTH} value={draft.clientCode} onChange={(e) => change({ clientCode: e.target.value })} placeholder="c9999" error={!!errors.clientCode} />
          </Field>
        ) : (<>
        <Field
          label="DNI o RUC"
          htmlFor="o-doc"
          required
          error={errors.document && !current ? errors.document : current?.state === "error" ? current.message : undefined}
          help={current?.state === "buscando" ? "Buscando cliente…" : !client && !current ? "Escribe el documento del cliente registrado." : undefined}
        >
          <TextInput id="o-doc" inputMode="numeric" autoComplete="off" maxLength={11} value={draft.document} onChange={(e) => onDocument(e.target.value)} placeholder="8 dígitos (DNI) u 11 (RUC)" error={!!errors.document || current?.state === "error"} />
        </Field>
        {client && <ClientCard client={client} />}
        {current?.state === "no_registrado" && (
          <Alert tone="warn" icon={<UserPlus className="size-5" aria-hidden />}>
            <span className="block">No hay un cliente registrado con el {DOCUMENT_LABEL[kindForDocument(current.document) ?? "persona"]} {current.document}.</span>
            {onRegisterClient && <Button className="mt-2" size="xs" variant="outline" onClick={() => onRegisterClient(current.document)}>Registrar cliente</Button>}
          </Alert>
        )}
        </>)}
      </PanelSection>

      <PanelSection
        title="Entrega"
        icon={<MapPin className="size-[18px]" aria-hidden />}
        action={<Button variant="outline" size="xs" icon={<Crosshair className="size-4" aria-hidden />} onClick={onTogglePick} aria-pressed={picking}>{picking ? "Eligiendo…" : "Elegir en el mapa"}</Button>}
      >
        <Field
          label="Dirección de entrega"
          htmlFor="o-address"
          required={!byCode}
          error={errors.address}
          help={byCode ? `Opcional. Si la dejas vacía se guarda ${destination ? nodeAddress(destination) : "el nodo de destino"}.` : client ? (custom ? "Distinta de la habitual del cliente: solo aplica a este pedido." : "Precargada del cliente. Puedes cambiarla para este pedido.") : undefined}
        >
          <TextInput id="o-address" maxLength={ADDRESS_MAX_LENGTH} value={draft.address} onChange={(e) => change({ address: e.target.value })} placeholder="Av. Universitaria 1801" error={!!errors.address} autoComplete="street-address" />
        </Field>
        {custom && client && (
          <Button className="self-start" size="xs" variant="text" onClick={() => onDraftChange((d) => draftForClient(d, client))}>Usar la entrega habitual del cliente</Button>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Coordenada X" htmlFor="o-x" required error={errors.x}>
            <NumberInput id="o-x" value={draft.x} onValueChange={(x) => change({ x })} min={0} max={GRID.width} placeholder={`0 – ${GRID.width}`} error={!!errors.x} />
          </Field>
          <Field label="Coordenada Y" htmlFor="o-y" required error={errors.y}>
            <NumberInput id="o-y" value={draft.y} onValueChange={(y) => change({ y })} min={0} max={GRID.height} placeholder={`0 – ${GRID.height}`} error={!!errors.y} />
          </Field>
        </div>
        <p className="text-xs leading-snug text-n600">Cualquier intersección de la retícula es un destino válido: X de 0 a {GRID.width} y Y de 0 a {GRID.height}.</p>
      </PanelSection>

      <PanelSection title="Pedido" icon={<Package className="size-[18px]" aria-hidden />}>
        <Field label="Cantidad de paquetes" htmlFor="o-pk" required error={errors.packages}>
          <NumberInput id="o-pk" value={draft.packages} onValueChange={(packages) => change({ packages })} min={1} max={MAX_PACKAGES_PER_ORDER} placeholder={`1 – ${MAX_PACKAGES_PER_ORDER}`} error={!!errors.packages} />
        </Field>
        <Field label="Prioridad" required>
          <RadioCardGroup
            name="o-priority"
            label="Prioridad"
            compact
            invalid={!!errors.priority}
            value={draft.priority}
            onChange={(priority) => change({ priority })}
            options={PRIORITIES.map((p) => ({ value: p.code, title: p.code, description: `${p.hours} h`, hint: `${p.name} · ${p.hours} h` }))}
          />
          {errors.priority ? <ErrorMessage>{errors.priority}</ErrorMessage> : <p className="text-xs text-n600">P1 es la más urgente (4 h de plazo). Normal tiene 36 h.</p>}
        </Field>
      </PanelSection>
    </form>
  );
}

function ClientCard({ client: c }: { client: Client }) {
  const Icon = c.kind === "empresa" ? Building2 : UserRound;
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-line bg-night p-3">
      <Icon className="mt-0.5 size-5 shrink-0 text-pink" aria-hidden />
      <div className="min-w-0 flex-1">
        <b className="block truncate text-sm font-semibold text-white" title={c.name}>{c.name}</b>
        <small className="block text-xs text-n500">{DOCUMENT_LABEL[c.kind]} {c.document} · {c.phone}{c.contact ? ` · ${c.contact}` : ""}</small>
      </div>
      <Badge tone="ok">{c.kind === "empresa" ? "Empresa" : "Persona"}</Badge>
    </div>
  );
}

const PAGE_SIZES = [6, 10, 15];

/** Chip de filtro con su campo de horas; al activarlo usa las horas escritas (o las de por defecto). */
function HoursChip({ on, icon, label, inputLabel, text, onActivate, onTextChange }: {
  on: boolean; icon: ReactNode; label: string; inputLabel: string; text: string;
  onActivate: (hours: number) => void; onTextChange: (text: string, hours: number | null) => void;
}) {
  const hours = parseHours(text);
  return (
    <span className="inline-flex items-center gap-1.5">
      <Chip on={on} onClick={() => onActivate(hours ?? DEFAULT_DELIVERED_HOURS)}>{icon}{label}</Chip>
      <NumberInput aria-label={inputLabel} className="w-20" min={1} max={MAX_DELIVERED_HOURS} value={text} error={hours == null} onValueChange={(v) => onTextChange(v, parseHours(v))} />
      <span className="text-[13px] text-n200">h</span>
    </span>
  );
}

/** Horas enteras entre 1 y el máximo; null si el texto no es válido. */
function parseHours(text: string): number | null {
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= MAX_DELIVERED_HOURS ? n : null;
}

function OrdersList({ audience, orders: active, selectedId, onSelect, tracking, highlight, delivered, pinned, onPinChange, onNew }: {
  audience: OrdersPanelProps["audience"]; orders: Order[]; selectedId: string | null; onSelect: (id: string | null) => void;
  tracking?: ReadonlyMap<string, OrderTracking>; highlight: OrdersHighlight | null; delivered?: DeliveredFilter;
  pinned: PinnedOrder | null; onPinChange?: (order: Order | null) => void;
  /** El operador registra los pedidos: el listado vacío lleva al formulario. */
  onNew?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [urgentOnly, setUrgentOnly] = useState(false);
  // Con el filtro de entregados la lista pasa a ser la de entregados; el valor se recuerda al apagarlo.
  const deliveredOn = delivered?.hours != null;
  const [hoursText, setHoursText] = useState(String(delivered?.hours ?? DEFAULT_DELIVERED_HOURS));
  // Próximas entregas: se filtra sobre los activos con su llegada estimada.
  const [upcomingHours, setUpcomingHours] = useState<number | null>(null);
  const [upcomingText, setUpcomingText] = useState(String(DEFAULT_DELIVERED_HOURS));
  const upcomingOn = upcomingHours != null && !deliveredOn;
  const orders = deliveredOn ? delivered.orders : active;
  const [onlyVehicle, setOnlyVehicle] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(PAGE_SIZES[0]);
  const client = audience === "cliente";

  const q = query.trim().toLowerCase().replace(/[()\s]/g, "");
  const filtered = orders
    .filter((o) => deliveredOn || upcomingOn || !urgentOnly || o.minutesLeft < 60)
    .filter((o) => !upcomingOn || (o.minutesToDelivery != null && o.minutesToDelivery >= 0 && o.minutesToDelivery <= upcomingHours * 60))
    .filter((o) => !onlyVehicle || !highlight || highlight.ids.has(o.id))
    .filter((o) => !q || o.id.toLowerCase().includes(q) || !!o.clientCode?.toLowerCase().includes(q) || `${o.destination.x},${o.destination.y}`.startsWith(q))
    // El fijado va en su propia tarjeta, arriba de la lista, en cualquier filtro.
    .filter((o) => o.id !== pinned?.order.id);
  // Activos: primero los que vencen antes. Próximas entregas: por hora de entrega.
  // Entregados: se conserva el orden del servidor (los más recientes primero).
  const rows = upcomingOn ? [...filtered].sort((a, b) => a.minutesToDelivery! - b.minutesToDelivery!)
    : deliveredOn ? filtered
    : [...filtered].sort((a, b) => a.minutesLeft - b.minutesLeft || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const pageCount = Math.max(1, Math.ceil(rows.length / perPage));
  // Al elegir otro vehículo en el mapa, la lista salta a la página de su primer pedido.
  const [followed, setFollowed] = useState<string | null>(null);
  const vehicle = highlight?.vehicle ?? null;
  if (vehicle !== followed) {
    setFollowed(vehicle);
    if (!vehicle) setOnlyVehicle(false);
    const first = highlight ? rows.findIndex((o) => highlight.ids.has(o.id)) : -1;
    if (first >= 0) setPage(Math.floor(first / perPage) + 1);
  }
  // Pedido abierto desde el mapa (o elegido): la lista salta a su página.
  const [followedOrder, setFollowedOrder] = useState<string | null>(null);
  if (selectedId !== followedOrder) {
    setFollowedOrder(selectedId);
    const at = selectedId ? rows.findIndex((o) => o.id === selectedId) : -1;
    if (at >= 0) setPage(Math.floor(at / perPage) + 1);
  }
  const highlightedCount = highlight ? orders.filter((o) => highlight.ids.has(o.id)).length : 0;
  const current = Math.min(page, pageCount);
  const slice = rows.slice((current - 1) * perPage, current * perPage);
  // La operación diaria trae el código de cliente: la columna del pedido se ensancha para mostrarlo.
  const withClient = slice.some((o) => o.clientCode);
  const selected = orders.find((o) => o.id === selectedId) ?? (pinned?.order.id === selectedId ? pinned.order : null);
  // Hora de entrega del fijado, si figura en la lista de entregados.
  const pinnedDeliveredAt = pinned?.delivered ? pinned.order.deliveredAt ?? delivered?.orders.find((o) => o.id === pinned.order.id)?.deliveredAt : undefined;

  if (active.length === 0 && !delivered && !pinned)
    return (
      <EmptyState icon={<Package className="size-8" aria-hidden />} title={client ? "Todavía no vemos pedidos" : "Aún no hay pedidos activos"}>
        {client ? "Cuando tu pedido esté en camino, podrás buscarlo aquí por su número." : "Irán apareciendo según los datos de ventas, a medida que avance la simulación."}
      </EmptyState>
    );

  return (
    <>
      <SearchInput value={query} onChange={(v) => { setQuery(v); setPage(1); }} label="Buscar pedido" placeholder={client ? "Número de pedido" : onNew ? "Buscar por pedido, cliente o coordenada (x, y)" : "Buscar por pedido o coordenada (x, y)"} />
      {!client && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip on={!urgentOnly && !deliveredOn && !upcomingOn} onClick={() => { setUrgentOnly(false); setUpcomingHours(null); delivered?.onHoursChange(null); setPage(1); }}>Todos</Chip>
          <Chip on={urgentOnly && !deliveredOn && !upcomingOn} onClick={() => { setUrgentOnly(true); setUpcomingHours(null); delivered?.onHoursChange(null); setPage(1); }}><Clock className="size-3.5 text-warning" aria-hidden />Vencen en menos de 1 h</Chip>
          <HoursChip
            on={upcomingOn}
            icon={<Truck className="size-3.5 text-pink" aria-hidden />}
            label="Se entregan en las próximas"
            inputLabel="Horas hacia adelante de los pedidos por entregar"
            text={upcomingText}
            onActivate={(h) => { setUpcomingHours(h); delivered?.onHoursChange(null); setPage(1); }}
            onTextChange={(v, h) => { setUpcomingText(v); if (h != null && upcomingOn) { setUpcomingHours(h); setPage(1); } }}
          />
          {delivered && (
            <HoursChip
              on={deliveredOn}
              icon={<PackageCheck className="size-3.5 text-success" aria-hidden />}
              label="Entregados en las últimas"
              inputLabel="Horas hacia atrás de los pedidos entregados"
              text={hoursText}
              onActivate={(h) => { setUpcomingHours(null); delivered.onHoursChange(h); setPage(1); }}
              onTextChange={(v, h) => { setHoursText(v); if (h != null) { delivered.onHoursChange(h); setPage(1); } }}
            />
          )}
        </div>
      )}
      {highlight && (
        <div role="status" className="flex items-center gap-2 rounded-[10px] border border-warning/35 bg-warning/8 px-3 py-2 text-[13px] text-n50">
          <Truck className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="flex-1">
            {highlightedCount
              ? <><b>{highlight.vehicle}</b> entrega {highlightedCount === 1 ? "1 pedido" : `${highlightedCount} pedidos`} de esta lista.</>
              : <><b>{highlight.vehicle}</b> no entrega pedidos de esta lista.</>}
          </span>
          {highlightedCount > 0 && <Chip on={onlyVehicle} onClick={() => { setOnlyVehicle((v) => !v); setPage(1); }}>Ver solo estos</Chip>}
        </div>
      )}
      {pinned && onPinChange && (
        <PinnedOrderCard pinned={pinned} deliveredAt={pinnedDeliveredAt} selected={pinned.order.id === selectedId} onSelect={() => onSelect(pinned.order.id === selectedId ? null : pinned.order.id)} onUnpin={() => onPinChange(null)} />
      )}
      <div className="shrink-0 overflow-hidden rounded-xl border border-line bg-night">
        <table className="w-full table-fixed text-[13px]">
          <colgroup><col style={{ width: withClient ? "24%" : "19%" }} /><col style={{ width: withClient ? "20%" : "22%" }} /><col style={{ width: withClient ? "21%" : "22%" }} /><col />{onPinChange && <col style={{ width: 32 }} />}</colgroup>
          <thead className="h-10 bg-raised text-[11px] text-n500 [&_th]:px-2 [&_th]:py-0">
            <tr>
              <th className="px-3 py-2.5 text-left font-medium">Pedido</th>
              <th className="px-3 py-2.5 text-left font-medium">Destino</th>
              <th className="px-3 py-2.5 text-left font-medium">Prioridad</th>
              <th className="px-3 py-2.5 text-right font-medium">{deliveredOn ? "Entregado" : upcomingOn ? "Entrega" : "Vence en"}</th>
              {onPinChange && <th className="!px-0"><span className="sr-only">Fijar</span></th>}
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 ? (
              <tr>
                <td colSpan={onPinChange ? 5 : 4} style={{ height: perPage * 64 }}>
                  {q ? <EmptyState icon={<Search className="size-7" aria-hidden />} title={`No encontramos pedidos con “${query}”.`}>Revisa el número e inténtalo nuevamente.</EmptyState>
                    : upcomingOn ? <EmptyState icon={<Truck className="size-7" aria-hidden />} title={`Ningún pedido se entrega en las próximas ${upcomingHours} h`}>Amplía el número de horas para ver más.</EmptyState>
                    : deliveredOn ? <EmptyState icon={<PackageCheck className="size-7" aria-hidden />} title={`Ningún pedido entregado en las últimas ${delivered.hours} h`}>Amplía el número de horas para ver más.</EmptyState>
                    : <EmptyState icon={<Package className="size-7" aria-hidden />} title="Aún no hay pedidos activos">
                        {onNew ? (
                          <span className="grid justify-items-center gap-3">
                            Registra el primero: se planifica en segundos y lo verás aquí y en el mapa.
                            <Button size="sm" variant="outline" icon={<Plus className="size-4" aria-hidden />} onClick={onNew}>Registrar pedido</Button>
                          </span>
                        ) : "Irán apareciendo según los datos de ventas, a medida que avance la simulación."}
                      </EmptyState>}
                </td>
              </tr>
            ) : (
              slice.map((o) => {
                const on = o.id === selectedId;
                const urgent = !deliveredOn && !upcomingOn && o.minutesLeft < 60;
                const marked = !!highlight?.ids.has(o.id);
                const plates = tracking?.get(o.id)?.carriers.map((c) => c.plate) ?? (o.vehiclePlate ? [o.vehiclePlate] : []);
                return (
                  <tr
                    key={o.id}
                    tabIndex={0}
                    aria-selected={on}
                    aria-label={marked ? `Pedido ${o.id}, lo entrega ${highlight!.vehicle}` : undefined}
                    onClick={() => onSelect(on ? null : o.id)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect(on ? null : o.id))}
                    className={cn("h-16 cursor-pointer border-t border-line tabular-nums first:border-t-0 hover:bg-field [&>td]:overflow-hidden [&>td]:px-2 [&>td]:py-0 [&>td]:whitespace-nowrap", marked && !on && "bg-warning/8 [&>td:first-child]:shadow-[inset_3px_0_0_var(--color-warning)]", on && "bg-pink/10 [&>td:first-child]:shadow-[inset_3px_0_0_var(--color-pink)]")}
                  >
                    {o.clientCode ? (
                      <td title={`${o.id} · ${o.clientCode} · ${o.packages} paquetes`}><span className="block truncate"><b className="text-white">{o.id}</b> <span className="text-xs text-n500">· {o.packages} paq.</span></span><span className="block truncate text-xs text-n300">{o.clientCode}</span></td>
                    ) : (
                      <td title={`${o.id} · ${o.packages} paquetes`}><b className="block truncate text-white">{o.id}</b><span className="block truncate text-xs text-n500">{o.packages} paq.</span></td>
                    )}
                    <td className="text-white" title={`${formatCoord(o.destination)}${plates.length ? ` · ${plates.join(", ")}` : ""}`}>
                      <span className="block truncate">{formatCoord(o.destination)}</span>
                      {plates.length > 0 && <span className="flex items-center gap-1 truncate text-xs text-n500">{marked && <Truck className="size-3 text-warning" aria-hidden />}{plates[0]}{plates.length > 1 ? ` +${plates.length - 1}` : ""}</span>}
                    </td>
                    <td className="px-3 py-2.5"><Badge>{o.priority} · {priorityInfo(o.priority).hours} h</Badge></td>
                    {deliveredOn ? (
                      <td className="text-right text-white" title={`Entregado ${o.deliveredAt ?? ""}`}><span className="block truncate">{o.deliveredAt ?? "—"}</span></td>
                    ) : upcomingOn ? (
                      <td className="text-right text-white" title={`Entrega estimada ${o.expectedDeliveryAt ?? ""}, en ${formatDuration(o.minutesToDelivery ?? 0)}`}>
                        <span className="block truncate">{o.expectedDeliveryAt ?? "—"}</span>
                        <span className="block truncate text-xs text-n500">en {formatDuration(o.minutesToDelivery ?? 0)}</span>
                      </td>
                    ) : (
                      <td className={cn("text-right", urgent ? "text-warning" : "text-white")} title={formatDuration(o.minutesLeft)}>
                        <span className="block truncate">{urgent ? `${o.minutesLeft} min` : formatDuration(o.minutesLeft)}</span>
                      </td>
                    )}
                    {onPinChange && <td className="!px-0 !pr-1"><PinButton pinned={false} id={o.id} onClick={() => onPinChange(o)} /></td>}
                  </tr>
                );
              })
            )}
            {slice.length > 0 && Array.from({ length: perPage - slice.length }, (_, i) => <tr key={`empty-${i}`} aria-hidden className="h-16"><td colSpan={onPinChange ? 5 : 4} /></tr>)}
          </tbody>
        </table>
        <div className="flex h-12 items-center justify-between gap-1 border-t border-line bg-raised px-2 text-[11px] text-n400">
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            Filas
            <select
              aria-label="Filas por página"
              value={perPage}
              onChange={(e) => { setPerPage(+e.target.value); setPage(1); }}
              className="h-7 rounded-md border border-line-strong bg-field px-1 text-xs text-white"
            >
              {PAGE_SIZES.map((n) => <option key={n}>{n}</option>)}
            </select>
            <span title={`${rows.length} pedidos`}>/ {rows.length}</span>
          </span>
          <Pagination page={current} pageCount={pageCount} onChange={setPage} />
        </div>
      </div>
      {selected && <OrderDetail order={selected} tracking={tracking?.get(selected.id)} />}
    </>
  );
}

/** Fija o suelta un pedido; no selecciona la fila. Solo hay un fijado: fijar otro reemplaza al anterior. */
function PinButton({ pinned, id, onClick }: { pinned: boolean; id: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pinned}
      aria-label={pinned ? `Soltar el pedido ${id}` : `Fijar el pedido ${id} y seguir su ruta en el mapa`}
      title={pinned ? "Soltar" : "Fijar y seguir en el mapa"}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onKeyDown={(e) => e.stopPropagation()}
      className={cn("grid size-6 shrink-0 place-items-center rounded-md transition-colors hover:bg-field", pinned ? "text-pink" : "text-n600 hover:text-white")}
    >
      <Pin className="size-3.5" fill={pinned ? "currentColor" : "none"} aria-hidden />
    </button>
  );
}

/** Pedido fijado: estado, destino y vehículos según la foto del mapa. */
function PinnedOrderCard({ pinned: { order: o, delivered, carriers }, deliveredAt, selected, onSelect, onUnpin }: {
  pinned: PinnedOrder; deliveredAt?: string; selected: boolean; onSelect: () => void; onUnpin: () => void;
}) {
  const st = STATUS[o.status];
  const vehicles = carriers.length
    ? carriers.map((c) => `${c.vehicle.plate}${c.trip > 0 ? " (tras recarga)" : ""}`).join(", ")
    : delivered ? (o.deliveredBy?.join(", ") ?? "—") : "Aún sin vehículo asignado";
  const when = delivered ? `Entregado${deliveredAt ? ` ${deliveredAt}` : ""}` : `Vence en ${formatDuration(o.minutesLeft)}`;
  return (
    <section aria-label="Pedido fijado" className="grid gap-2">
      <span className="flex items-center gap-1.5 text-xs text-n500"><Pin className="size-3.5 text-pink" fill="currentColor" aria-hidden />Pedido fijado · su ruta es la única que se ve en el mapa</span>
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={onSelect}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect())}
        className={cn("grid cursor-pointer gap-1.5 rounded-xl border bg-night p-3 text-[13px] hover:bg-field", selected ? "border-pink shadow-[inset_3px_0_0_var(--color-pink)]" : "border-line")}
      >
        <div className="flex items-center gap-2">
          <b className="min-w-0 flex-1 truncate text-[15px] text-white">Pedido {o.id}</b>
          <Badge tone={st.tone}>{delivered && <PackageCheck className="size-3" aria-hidden />}{st.label}</Badge>
          <PinButton pinned id={o.id} onClick={onUnpin} />
        </div>
        <p className="truncate text-n400 tabular-nums">{o.clientCode ? `${o.clientCode} · ` : ""}{formatCoord(o.destination)} · {o.priority} · {o.packages} paq. · <span className={cn(!delivered && o.minutesLeft < 60 ? "text-warning" : "text-white")}>{when}</span></p>
        <p className="flex items-center gap-1.5 truncate text-n400" title={vehicles}><Truck className="size-3.5 shrink-0" aria-hidden /><span className="truncate text-white">{vehicles}</span></p>
      </div>
    </section>
  );
}

function OrderDetail({ order: o, tracking: t }: { order: Order; tracking?: OrderTracking }) {
  const st = STATUS[o.status];
  const p = priorityInfo(o.priority);
  // Ya entregado: importan la hora y quién lo entregó, no el vencimiento ni la asignación actual.
  const delivered = o.deliveredAt != null;
  const deliveredBy = o.deliveredBy?.length ? o.deliveredBy : null;
  const carriers = delivered
    ? deliveredBy?.join(", ") ?? o.vehiclePlate ?? "—"
    : t?.carriers.length
    ? t.carriers.map((c) => `${c.plate} (${c.packages} paq.${c.loaded ? "" : ", tras recarga"})`).join(", ")
    : o.vehiclePlate ?? "Por asignar";
  const manyVehicles = delivered ? (deliveredBy?.length ?? 0) > 1 : !!t && t.carriers.length > 1;
  return (
    <div className="grid gap-3 rounded-xl border border-line bg-night p-4">
      <div className="flex items-center gap-2.5">
        <b className="flex-1 text-base text-white">Pedido {o.id}</b>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <DefinitionList
        items={[
          ...(t ? ([["Hora de salida", t.departure], ["Llegada estimada", t.arrival === "—" && o.expectedDeliveryAt ? o.expectedDeliveryAt : t.arrival]] as [string, string][]) : []),
          ...(!t && o.etaMinutes != null ? ([["Llegada estimada", `~${o.etaMinutes} min`]] as [string, string][]) : []),
          delivered ? ["Hora de entrega", o.deliveredAt!] : ["Vence en", formatDuration(o.minutesLeft)],
          ...(o.clientCode ? ([["Cliente", o.clientCode]] as [string, string][]) : []),
          ["Destino", formatCoord(o.destination)],
          ...(t ? ([["Punto actual", t.currentPoint ? formatCoord(t.currentPoint) : "En almacén"]] as [string, string][]) : []),
          ["Prioridad", `${p.name} · ${p.hours} h`],
          [t ? "Cantidad de productos" : "Paquetes", o.packages],
          [manyVehicles ? "Vehículos" : "Vehículo", carriers],
        ]}
      />
      <p className="flex items-center gap-1.5 text-xs text-n600"><MapPin className="size-3.5" aria-hidden /> Lo marcamos en el mapa con un indicador rosado.</p>
    </div>
  );
}
