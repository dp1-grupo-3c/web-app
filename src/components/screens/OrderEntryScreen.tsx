"use client";

import { Building2, ChevronRight, ClipboardList, FileUp, Package, Sun } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { AccessShell } from "@/components/access/AccessShell";
import { EMPTY_DRAFT, OrderForm, orderInputFromDraft, validateOrder, type OrderDraft, type OrderErrors } from "@/components/panels/OrdersPanel";
import { Button } from "@/components/ui/Button";
import { Alert, Badge, EmptyState, type BadgeTone } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/Toast";
import { MAX_PACKAGES_PER_ORDER } from "@/config/simulacion";
import { registerOrder, type NewOrderInput } from "@/lib/data/actions";
import { useOperacion } from "@/lib/data/hooks";
import { formatCoord, formatTime } from "@/lib/format";
import { ORDER_FILE_MAX_BYTES, parseOrderFile, type FileOrderError } from "@/lib/order-file";

/** Resultado de un alta enviada desde esta pantalla. */
type Entry = {
  key: number;
  at: Date;
  source: "manual" | "archivo";
  input: NewOrderInput;
  state: "enviando" | "registrado" | "en_cola" | "rechazado";
  orderId?: string;
  message?: string;
};

/** `total`: líneas válidas a enviar; `invalid`: líneas descartadas al leer; `rejected`: rechazadas por el servidor. */
type Batch = { name: string; total: number; sent: number; invalid: number; rejected: number; errors: FileOrderError[]; done: boolean };

const STATE_LABEL: Record<Entry["state"], { text: string; tone: BadgeTone }> = {
  enviando: { text: "Enviando…", tone: "neutral" },
  registrado: { text: "Registrado", tone: "ok" },
  en_cola: { text: "En cola", tone: "warn" },
  rechazado: { text: "Rechazado", tone: "crit" },
};

function Card({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-3xl border border-line-strong bg-panel/80 p-6">
      <h2 className="flex items-center gap-2.5 text-xl font-bold text-white">
        <span className="grid size-10 place-items-center rounded-xl bg-pink/12 text-pink">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Pantalla de registro de pedidos, independiente del mapa de operaciones
 * diarias: cada operario la abre en su equipo y registra pedidos en la
 * operación en curso, a mano o cargando un archivo con varios pedidos.
 */
export function OrderEntryScreen() {
  const toast = useToast();
  const { vista, cargado, running } = useOperacion();
  const [draft, setDraft] = useState<OrderDraft>(EMPTY_DRAFT);
  const [checked, setChecked] = useState<{ errors: OrderErrors; draft: OrderDraft }>({ errors: {}, draft: EMPTY_DRAFT });
  const [submitting, setSubmitting] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [batch, setBatch] = useState<Batch | null>(null);
  const nextKey = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const errors = Object.fromEntries(
    Object.entries(checked.errors).filter(([k]) => draft[k as keyof OrderDraft] === checked.draft[k as keyof OrderDraft]),
  ) as OrderErrors;
  const change = (patch: Partial<OrderDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const busy = submitting || (batch != null && !batch.done);

  /** Envía un alta y deja su resultado en la lista de la sesión. */
  const send = async (input: NewOrderInput, source: Entry["source"]) => {
    const key = nextKey.current++;
    setEntries((list) => [{ key, at: new Date(), source, input, state: "enviando" }, ...list]);
    const res = await registerOrder(input);
    const update: Partial<Entry> = !res.ok
      ? { state: "rechazado", message: res.message }
      : res.data?.orderId ? { state: "registrado", orderId: res.data.orderId } : { state: "en_cola" };
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...update } : e)));
    return res;
  };

  const submit = async () => {
    const e = validateOrder(draft);
    setChecked({ errors: e, draft });
    if (Object.keys(e).length) return toast.error("Faltan algunos datos. Revisa los campos marcados.");
    setSubmitting(true);
    const res = await send(orderInputFromDraft(draft), "manual");
    setSubmitting(false);
    if (!res.ok) return toast.error(res.message);
    toast.success(res.data?.orderId ? `¡Listo! El pedido ${res.data.orderId} se registró correctamente.` : "Recibimos el pedido. Se registrará en cuanto el servidor lo procese.");
    setDraft(EMPTY_DRAFT);
    setChecked({ errors: {}, draft: EMPTY_DRAFT });
  };

  const upload = async (file: File) => {
    if (file.size > ORDER_FILE_MAX_BYTES) return toast.error(`El archivo supera ${ORDER_FILE_MAX_BYTES / 1024} KB.`);
    const { orders, errors: lineErrors } = parseOrderFile(await file.text(), MAX_PACKAGES_PER_ORDER);
    const tooMany = lineErrors.some((e) => e.line === 0);
    if (tooMany || !orders.length) {
      setBatch({ name: file.name, total: 0, sent: 0, invalid: lineErrors.length, rejected: 0, errors: lineErrors, done: true });
      return toast.error(tooMany ? "El archivo tiene demasiados pedidos." : "El archivo no tiene pedidos válidos.");
    }
    const invalid = lineErrors.length;
    setBatch({ name: file.name, total: orders.length, sent: 0, invalid, rejected: 0, errors: lineErrors, done: false });
    let rejected = 0;
    // En orden, uno tras otro: la hora de registro sigue el orden del archivo.
    for (const o of orders) {
      const res = await send({
        clientCode: o.clientCode,
        clientName: `Cliente ${o.clientCode}`,
        clientPhone: "Sin registrar",
        address: `Destino (${o.x}, ${o.y})`,
        destination: { x: o.x, y: o.y },
        packages: o.packages,
        priority: o.priority,
      }, "archivo");
      if (!res.ok) {
        rejected++;
        lineErrors.push({ line: o.line, text: `${o.x},${o.y},${o.clientCode},${o.packages},${o.hours}`, message: res.message });
      }
      setBatch((b) => b && { ...b, sent: b.sent + 1, rejected, errors: [...lineErrors] });
    }
    setBatch((b) => b && { ...b, done: true });
    const ok = orders.length - rejected;
    if (!lineErrors.length) toast.success(`Se enviaron los ${ok} pedidos del archivo.`);
    else toast.error(`Se enviaron ${ok} de ${orders.length + invalid} pedidos. Revisa las líneas con error.`);
  };

  return (
    <AccessShell headerExtra={<Badge tone="neutral"><Building2 className="size-3.5" aria-hidden /> Personal PaqRap</Badge>}>
      <nav aria-label="Ruta de navegación" className="mb-5 flex items-center gap-2 text-sm text-n500">
        <Link href="/" className="text-n300 hover:text-pink hover:underline">Inicio</Link>
        <ChevronRight className="size-3.5" aria-hidden />
        <Link href="/operaciones" className="text-n300 hover:text-pink hover:underline">Operaciones</Link>
        <ChevronRight className="size-3.5" aria-hidden />
        <span aria-current="page" className="text-white">Registro de pedidos</span>
      </nav>
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold tracking-[0.24em] text-craft uppercase">Operaciones diarias</p>
          <h1 className="mt-2 text-4xl leading-tight font-bold tracking-tight text-pink">Registro de pedidos</h1>
          <p className="mt-2 text-n300">Los pedidos entran a la operación en curso con la hora del servidor y el planificador los asigna.</p>
        </div>
        {running && vista && (
          <Badge tone="ok"><span className="size-1.5 rounded-full bg-success" />Operación en curso · {formatTime(new Date(vista.fechaHoraOperativa))}</Badge>
        )}
      </div>

      {!cargado ? (
        <p className="mt-10 text-n400" role="status">Buscando la operación en curso…</p>
      ) : !running ? (
        <Alert tone="warn" className="mt-10 max-w-[720px]" icon={<Sun className="size-5" aria-hidden />}>
          <span className="block">No hay una operación diaria en curso. Inicia la operación desde la pantalla de operaciones diarias; esta pantalla la detecta sola.</span>
          <Link href="/operaciones/diarias" className="mt-2 inline-block font-bold text-pink hover:underline">Ir a operaciones diarias</Link>
        </Alert>
      ) : (
        <div className="mt-10 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Card title="Nuevo pedido" icon={<Package className="size-5" aria-hidden />}>
            <div className="flex flex-col gap-5">
              <OrderForm draft={draft} errors={errors} change={change} onDraftChange={setDraft} />
            </div>
            <div className="flex gap-3 border-t border-line pt-4">
              <Button variant="text" onClick={() => { setDraft(EMPTY_DRAFT); setChecked({ errors: {}, draft: EMPTY_DRAFT }); }}>Limpiar</Button>
              <Button className="flex-1" onClick={submit} loading={submitting} loadingText="Registrando…" disabled={busy && !submitting}>Registrar pedido</Button>
            </div>
          </Card>

          <div className="flex flex-col gap-6">
            <Card title="Carga por archivo" icon={<FileUp className="size-5" aria-hidden />}>
              <p className="text-sm text-n300">
                Archivo de texto con un pedido por línea, en el formato de las ventas:{" "}
                <code className="rounded bg-night px-1.5 py-0.5 text-pink">01d10h30m:01,49,c9999,70,4</code>{" "}
                (x, y, cliente, cantidad, plazo en horas). La marca de tiempo es opcional y se ignora. Plazos admitidos: 4, 8, 12, 18 y 36 h.
              </p>
              <input
                ref={fileInput}
                type="file"
                accept=".txt,text/plain"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }}
              />
              <Button variant="outline" icon={<FileUp className="size-[18px]" aria-hidden />} onClick={() => fileInput.current?.click()} disabled={busy} loading={batch != null && !batch.done} loadingText={batch ? `Enviando ${batch.sent} de ${batch.total}…` : undefined}>
                Elegir archivo y registrar
              </Button>
              {batch && (
                <div role="status" className="flex flex-col gap-2 text-sm">
                  <p className="text-n200"><b className="text-white">{batch.name}</b>: {batch.done ? `${batch.total - batch.rejected} de ${batch.total + batch.invalid} pedidos registrados o en cola.` : `enviando ${batch.sent} de ${batch.total}…`}</p>
                  {batch.errors.length > 0 && (
                    <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-xl border border-critic/40 bg-night p-3 text-xs">
                      {batch.errors.map((e, i) => (
                        <li key={i} className="text-n200">{e.line > 0 && <b className="text-critic">Línea {e.line}: </b>}{e.message}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Card>

            <Card title="Registrados en esta sesión" icon={<ClipboardList className="size-5" aria-hidden />}>
              {!entries.length ? (
                <EmptyState icon={<Package className="size-8" aria-hidden />} title="Aún no registras pedidos">Cada pedido que envíes aparecerá aquí con su resultado.</EmptyState>
              ) : (
                <div className="max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-n500">
                      <tr><th className="py-1.5 pr-2 font-semibold">Hora</th><th className="pr-2 font-semibold">Cliente</th><th className="pr-2 font-semibold">Destino</th><th className="pr-2 font-semibold">Paq.</th><th className="pr-2 font-semibold">Prioridad</th><th className="font-semibold">Estado</th></tr>
                    </thead>
                    <tbody>
                      {entries.map((e) => (
                        <tr key={e.key} className="border-t border-line align-top text-n200">
                          <td className="py-2 pr-2 tabular-nums">{formatTime(e.at)}</td>
                          <td className="pr-2">{e.input.clientCode}<small className="block text-n500">{e.source === "archivo" ? "Archivo" : "Manual"}</small></td>
                          <td className="pr-2 tabular-nums">{formatCoord(e.input.destination)}</td>
                          <td className="pr-2 tabular-nums">{e.input.packages}</td>
                          <td className="pr-2">{e.input.priority}</td>
                          <td>
                            <Badge tone={STATE_LABEL[e.state].tone}>{STATE_LABEL[e.state].text}{e.orderId ? ` · ${e.orderId}` : ""}</Badge>
                            {e.message && <small className="mt-1 block text-critic">{e.message}</small>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </AccessShell>
  );
}
