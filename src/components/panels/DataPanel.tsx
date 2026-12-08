"use client";

import { CircleX, Database, Download, Eye, FileText, ListChecks, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "@/components/ui/Button";
import { Alert } from "@/components/ui/feedback";
import { DateInput, ErrorMessage, Field, Select, TextInput, TimeInput } from "@/components/ui/form";
import { Overlay } from "@/components/ui/Overlay";
import { PanelSection, SidePanel } from "@/components/workspace/SidePanel";
import { MAX_DATA_FILE_MB } from "@/config/simulacion";
import type { InventarioDatos, VistaRegistroBloqueo } from "@/lib/backend/types";
import { GRID } from "@/lib/constants";
import { borrarBloqueo, cargarInventario, cuandoRige, editarBloqueo, eliminarArchivo, listarBloqueos, mesValido, reemplazarArchivo, registrarBloqueo, resumenBloqueo, resumenGuardado, subirVarios, tipoPorNombre, verArchivo, type DataKind, type ResultadoCarga } from "@/lib/data/datos";
import { cn } from "@/lib/cn";
import { formatTimeOfDay, parseTimeOfDay } from "@/lib/sim-settings";
import { blockageDraft, blockageNodes } from "@/lib/validation";

/**
 * Archivos de datos del servidor. Cada carga se valida allí antes de guardarse
 * y rige desde la siguiente corrida; un archivo inválido no reemplaza al vigente.
 */
/**
 * Inventario de archivos y cargas. Con `locked` (hay una simulación en curso) se
 * ven los archivos, pero no se pueden subir ni registrar bloqueos; el servidor
 * también lo rechaza. Con `duringOperation` se cargan igual: bloqueos y
 * mantenimiento rigen en vivo, y la flota y las ventas desde la próxima operación.
 */
export function DataPanel({ onClose, width, locked = false, duringOperation = false }: { onClose: () => void; width: number; locked?: boolean; duringOperation?: boolean }) {
  const [inventory, setInventory] = useState<InventarioDatos | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Bloqueo guardado que se está editando en el formulario, y versión para volver a listar.
  const [editing, setEditing] = useState<VistaRegistroBloqueo | null>(null);
  const [savedVersion, setSavedVersion] = useState(0);
  // Aviso del formulario: sobrevive a que se vuelva a montar al terminar una edición.
  const [formNotice, setFormNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const reload = useCallback(() => cargarInventario().then((r) => {
    setInventory(r.ok ? r.data : null);
    setLoadError(r.ok ? null : r.message);
  }), []);
  useEffect(() => {
    cargarInventario().then((r) => {
      setInventory(r.ok ? r.data : null);
      setLoadError(r.ok ? null : r.message);
    });
  }, []);
  // Ver, descargar, reemplazar y eliminar cada archivo de la lista.
  const [viewing, setViewing] = useState<{ ruta: string; text: string | null; error: string | null } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const [fileNotice, setFileNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [replacing, setReplacing] = useState<{ ruta: string; file: File } | null>(null);
  const [busyReplace, setBusyReplace] = useState(false);
  const actions: FileActions = {
    locked,
    onView: async (ruta) => {
      setViewing({ ruta, text: null, error: null });
      const r = await verArchivo(ruta);
      setViewing((v) => (v?.ruta === ruta ? { ruta, text: r.ok ? r.data : null, error: r.ok ? null : r.message } : v));
    },
    onDownload: async (ruta) => {
      const r = await verArchivo(ruta);
      if (r.ok) download(ruta, r.data);
      else setFileNotice({ ok: false, text: r.message });
    },
    // Reemplazar sobrescribe el archivo vigente: se confirma antes, como al eliminar.
    onReplace: async (ruta, file) => { setFileNotice(null); setReplacing({ ruta, file }); },
    onDelete: (ruta) => { setFileNotice(null); setDeleting(ruta); },
  };
  const confirmReplace = async () => {
    if (!replacing) return;
    setBusyReplace(true);
    const r = await reemplazarArchivo(replacing.ruta, replacing.file);
    setBusyReplace(false);
    setReplacing(null);
    setFileNotice(r.ok ? { ok: true, text: `${resumenGuardado(r.data)} ${cuandoRige(r.data.ruta, duringOperation)}` } : { ok: false, text: r.message });
    if (r.ok) await reload();
  };
  const confirmDelete = async () => {
    if (!deleting) return;
    setBusyDelete(true);
    const r = await eliminarArchivo(deleting);
    setBusyDelete(false);
    setFileNotice(r.ok ? { ok: true, text: `Se eliminó ${deleting}. ${cuandoRige(deleting, duringOperation)}` } : { ok: false, text: r.message });
    setDeleting(null);
    if (r.ok) await reload();
  };

  return (
    <SidePanel title="Datos" subtitle="Archivos que usa el servidor para cada corrida." onClose={onClose} width={width}>
      <PanelSection
        title="Archivos cargados"
        icon={<Database className="size-[18px]" aria-hidden />}
        action={<Button variant="outline" size="xs" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void reload()}>Actualizar</Button>}
      >
        {loadError && <Alert tone="crit">{loadError}</Alert>}
        {!inventory && !loadError && <p className="text-sm text-n500">Consultando al servidor…</p>}
        {inventory && (
          <div className="grid gap-1">
            <FileGroup title="Flota" files={inventory.flota ? [inventory.flota] : []} empty="Sin archivo: se usa la flota del enunciado." actions={actions} />
            <FileGroup title="Ventas" files={inventory.ventas} empty="Sin archivos." actions={actions} />
            <FileGroup title="Bloqueos" files={inventory.bloqueos} empty="Sin archivos." actions={actions} />
            <FileGroup title="Mantenimiento" files={inventory.mantenimiento} empty="Sin archivos." actions={actions} />
          </div>
        )}
        {fileNotice && <Alert tone={fileNotice.ok ? "ok" : "crit"} className="text-[13px]">{fileNotice.text}</Alert>}
      </PanelSection>
      {locked ? (
        <Alert tone="info">Hay una simulación en curso. Los datos solo se pueden cargar antes de comenzarla: cancélala o espera a que termine para subir archivos o registrar bloqueos.</Alert>
      ) : (
        <>
          {duringOperation && <Alert tone="info">La operación está en curso. Los bloqueos y el mantenimiento que guardes se aplican de inmediato en el mapa; la flota y las ventas, desde la próxima operación.</Alert>}
          <UploadSection onSaved={reload} duringOperation={duringOperation} />
          <ManualBlockageSection
            duringOperation={duringOperation}
            key={editing ? `${editing.mes}:${editing.linea}` : "nuevo"}
            editing={editing}
            notice={formNotice}
            onCancelEdit={() => { setEditing(null); setFormNotice(null); }}
            onSaved={async (text) => { setFormNotice({ ok: true, text }); setEditing(null); setSavedVersion((n) => n + 1); await reload(); }}
          />
          <SavedBlockagesSection version={savedVersion} editing={editing} onEdit={(r) => { setFormNotice(null); setEditing(r); }} onChanged={reload} />
        </>
      )}
      {viewing && createPortal(
        <Overlay onClose={() => setViewing(null)} labelledBy="ver-archivo">
          <div className="flex max-h-[calc(100dvh-48px)] w-[720px] max-w-full flex-col gap-3 rounded-[20px] border border-line-strong bg-panel p-5 shadow-[0_24px_64px_rgb(0_0_0/0.55)]">
            <div className="flex items-center gap-3">
              <h2 id="ver-archivo" className="min-w-0 flex-1 text-base font-bold break-all text-white">{viewing.ruta}</h2>
              <IconButton label="Cerrar" size="sm" onClick={() => setViewing(null)}><X className="size-4" /></IconButton>
            </div>
            {viewing.error ? <Alert tone="crit">{viewing.error}</Alert>
              : viewing.text == null ? <p className="text-sm text-n500">Cargando archivo…</p>
              : <pre className="min-h-0 flex-1 overflow-auto rounded-lg bg-night p-3 text-xs leading-relaxed text-n200 tabular-nums">{viewing.text || "(archivo vacío)"}</pre>}
            <div className="flex justify-end">
              <Button variant="outline" size="sm" icon={<Download className="size-4" aria-hidden />} disabled={viewing.text == null} onClick={() => viewing.text != null && download(viewing.ruta, viewing.text)}>Descargar</Button>
            </div>
          </div>
        </Overlay>,
        document.body,
      )}
      {replacing && createPortal(
        <Overlay onClose={() => !busyReplace && setReplacing(null)} labelledBy="reemplazar-archivo" role="alertdialog">
          <div className="w-[480px] max-w-full rounded-[20px] border border-line-strong bg-panel p-6 shadow-[0_24px_64px_rgb(0_0_0/0.55)]">
            <h2 id="reemplazar-archivo" className="mb-2 text-lg font-bold break-all text-white">¿Reemplazar {replacing.ruta}?</h2>
            <p className="mb-5 text-sm text-n300">
              Se sobrescribe con <b className="break-all text-white">{replacing.file.name}</b> ({(replacing.file.size / 1024).toFixed(1)} KB). Si el archivo nuevo no es válido, el actual no cambia. {cuandoRige(replacing.ruta, duringOperation)} Descarga el actual antes si quieres conservarlo.
            </p>
            <div className="flex justify-end gap-3">
              <Button variant="outline" disabled={busyReplace} onClick={() => setReplacing(null)} autoFocus>Cancelar</Button>
              <Button variant="danger" onClick={confirmReplace} loading={busyReplace} loadingText="Reemplazando…">Reemplazar</Button>
            </div>
          </div>
        </Overlay>,
        document.body,
      )}
      {deleting && createPortal(
        <Overlay onClose={() => setDeleting(null)} labelledBy="borrar-archivo" role="alertdialog">
          <div className="w-[480px] max-w-full rounded-[20px] border border-line-strong bg-panel p-6 shadow-[0_24px_64px_rgb(0_0_0/0.55)]">
            <h2 id="borrar-archivo" className="mb-2 text-lg font-bold break-all text-white">¿Eliminar {deleting}?</h2>
            <p className="mb-5 text-sm text-n300">
              {/^flota\./i.test(deleting) ? "Sin archivo de flota se usa la flota del enunciado." : "Las siguientes corridas ya no tendrán estos datos."} No se puede deshacer: descárgalo antes si quieres conservarlo.
            </p>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setDeleting(null)} autoFocus>Cancelar</Button>
              <Button variant="danger" onClick={confirmDelete} loading={busyDelete} loadingText="Eliminando…">Eliminar</Button>
            </div>
          </div>
        </Overlay>,
        document.body,
      )}
    </SidePanel>
  );
}

type FileActions = {
  locked: boolean;
  onView: (ruta: string) => void;
  onDownload: (ruta: string) => void;
  onReplace: (ruta: string, file: File) => Promise<void>;
  onDelete: (ruta: string) => void;
};

function download(ruta: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = ruta.split("/").pop() ?? ruta;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function FileGroup({ title, files, empty, actions }: { title: string; files: string[]; empty: ReactNode; actions: FileActions }) {
  if (files.length === 0) {
    return (
      <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
        <span className="text-n500">{title}</span>
        <span className="text-right text-n400">{empty}</span>
      </div>
    );
  }
  const list = <ul className="grid gap-0.5">{files.map((f) => <FileRow key={f} path={f} actions={actions} />)}</ul>;
  if (files.length === 1) {
    return (
      <div className="grid gap-1 py-1 text-sm">
        <span className="text-n500">{title}</span>
        {list}
      </div>
    );
  }
  return (
    <details className="py-1 text-sm">
      <summary className="flex cursor-pointer items-baseline justify-between gap-3">
        <span className="text-n500">{title}</span>
        <span className="text-white tabular-nums">{files.length} archivos</span>
      </summary>
      <div className="mt-1.5 max-h-64 overflow-y-auto rounded-lg bg-night p-1">{list}</div>
    </details>
  );
}

const ROW_ACTION = "disabled:cursor-not-allowed disabled:opacity-40";

/** Un archivo con sus acciones; reemplazar y eliminar se desactivan con una corrida en curso. */
function FileRow({ path, actions }: { path: string; actions: FileActions }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sin la carpeta del tipo, que ya indica el grupo; los planes de mantenimiento conservan el año.
  const name = path.replace(/^(ventas|bloqueos|mantenimiento)\//, "");
  const replace = async (file: File) => {
    if (file.size > MAX_DATA_FILE_MB * 1024 * 1024) return setError(`El archivo supera ${MAX_DATA_FILE_MB} MB, el máximo que acepta el servidor.`);
    setError(null);
    setBusy(true);
    await actions.onReplace(path, file);
    setBusy(false);
  };
  return (
    <li className="grid gap-1">
      <div className="flex items-center gap-1 rounded-lg py-0.5 pr-0.5 pl-2 hover:bg-raised">
        <FileText className="size-4 shrink-0 text-n500" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-xs text-n200" title={path}>{name}</span>
        <IconButton size="sm" label={`Ver ${name}`} onClick={() => actions.onView(path)}><Eye className="size-4" /></IconButton>
        <IconButton size="sm" label={`Descargar ${name}`} onClick={() => actions.onDownload(path)}><Download className="size-4" /></IconButton>
        <IconButton size="sm" label={busy ? `Reemplazando ${name}…` : `Reemplazar ${name}`} className={ROW_ACTION} disabled={actions.locked || busy} onClick={() => input.current?.click()}>
          {busy ? <RefreshCw className="size-4 animate-spin" /> : <Upload className="size-4" />}
        </IconButton>
        <IconButton size="sm" label={`Eliminar ${name}`} className={`${ROW_ACTION} hover:text-critic`} disabled={actions.locked || busy} onClick={() => actions.onDelete(path)}><Trash2 className="size-4" /></IconButton>
        <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void replace(f); }} />
      </div>
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </li>
  );
}

const EMPTY_BLOCKAGE = { nodes: "", startDate: "", startTime: "", endDate: "", endTime: "" };

/** "2026-09-02" y "10:30" → "2026-09-02T10:30"; null si falta la fecha o la hora no es válida. */
function dateTime(date: string, time: string) {
  const minutes = parseTimeOfDay(time);
  return date && minutes != null ? `${date}T${formatTimeOfDay(minutes)}` : null;
}

/** Registra un bloqueo sin subir un archivo: se agrega al archivo del mes en el servidor. */
function ManualBlockageSection({ editing, notice, onCancelEdit, onSaved, duringOperation }: { editing: VistaRegistroBloqueo | null; notice: { ok: boolean; text: string } | null; onCancelEdit: () => void; onSaved: (text: string) => Promise<void>; duringOperation: boolean }) {
  const rige = duringOperation ? "rige de inmediato en la operación en curso" : "rige desde la siguiente corrida";
  // Al editar, el formulario arranca con el bloqueo guardado.
  const [draft, setDraft] = useState(() => (editing ? blockageDraft(editing) : EMPTY_BLOCKAGE));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(notice);
  const change = (patch: Partial<typeof EMPTY_BLOCKAGE>) => { setDraft((d) => ({ ...d, ...patch })); setResult(null); };

  const { nodes, error: nodesError } = blockageNodes(draft.nodes, GRID);
  const start = dateTime(draft.startDate, draft.startTime);
  const end = dateTime(draft.endDate, draft.endTime);
  const startError = start ? null : "Indica la fecha y la hora (hh:mm) de inicio.";
  const endError = !end ? "Indica la fecha y la hora (hh:mm) de fin." : start && end <= start ? "El fin debe ser posterior al inicio." : null;

  const submit = async () => {
    setTried(true);
    if (nodesError || startError || endError || !start || !end) return;
    setBusy(true);
    const solicitud = { nodos: nodes, inicio: start, fin: end };
    const r = editing ? await editarBloqueo(editing, solicitud) : await registrarBloqueo(solicitud);
    setBusy(false);
    const text = r.ok ? resumenBloqueo(r.data, duringOperation) : r.message;
    setResult({ ok: r.ok, text });
    if (!r.ok) return;
    setDraft(EMPTY_BLOCKAGE);
    setTried(false);
    await onSaved(text);
  };

  return (
    <PanelSection title={editing ? "Editar un bloqueo" : "Registrar un bloqueo"} icon={<CircleX className="size-[18px]" aria-hidden />}>
      <p className="text-xs leading-snug text-n500">
        {editing ? `Reemplaza la línea ${editing.linea} de ${editing.archivo}; ${rige}.` : `Se agrega al archivo de bloqueos del mes y ${rige}.`}
      </p>
      <Field label="Nodos del tramo" htmlFor="bq-nodes" required error={tried ? nodesError : null} help={`Cada nodo como x,y separados por espacios, por ejemplo 12,20 13,20 13,25. X de 0 a ${GRID.width} e Y de 0 a ${GRID.height}.`}>
        <TextInput id="bq-nodes" value={draft.nodes} error={tried && !!nodesError} onChange={(e) => change({ nodes: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Fecha de inicio" htmlFor="bq-start" required error={tried ? startError : null}>
          <DateInput id="bq-start" value={draft.startDate} error={tried && !!startError} onChange={(v) => change({ startDate: v })} />
        </Field>
        <Field label="Hora de inicio" htmlFor="bq-start-time" required>
          <TimeInput id="bq-start-time" value={draft.startTime} error={tried && !!startError} onChange={(v) => change({ startTime: v })} />
        </Field>
        <Field label="Fecha de fin" htmlFor="bq-end" required error={tried ? endError : null}>
          <DateInput id="bq-end" value={draft.endDate} error={tried && !!endError} onChange={(v) => change({ endDate: v })} />
        </Field>
        <Field label="Hora de fin" htmlFor="bq-end-time" required>
          <TimeInput id="bq-end-time" value={draft.endTime} error={tried && !!endError} onChange={(v) => change({ endTime: v })} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={submit} loading={busy} loadingText="Guardando…">{editing ? "Guardar cambios" : "Registrar bloqueo"}</Button>
        {editing && <Button variant="text" size="sm" disabled={busy} onClick={onCancelEdit}>Cancelar edición</Button>}
      </div>
      {result && <Alert tone={result.ok ? "ok" : "crit"} className="text-[13px]">{result.text}</Alert>}
    </PanelSection>
  );
}

const stamp = (t: string) => `${t.slice(8, 10)}/${t.slice(5, 7)} ${t.slice(11, 16)}`;

// Bloqueos guardados de un mes: cada uno se edita en el formulario de arriba o se borra.
function SavedBlockagesSection({ version, editing, onEdit, onChanged }: { version: number; editing: VistaRegistroBloqueo | null; onEdit: (r: VistaRegistroBloqueo) => void; onChanged: () => Promise<void> }) {
  const [month, setMonth] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [rows, setRows] = useState<VistaRegistroBloqueo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const monthError = month.trim() && !mesValido(month) ? "Escribe el mes como AAAA-MM, por ejemplo 2026-09." : null;

  const consult = useCallback(async (mes: string) => {
    setBusy(true);
    const r = await listarBloqueos(mes);
    setBusy(false);
    setConfirm(null);
    setShown(mes);
    setRows(r.ok ? r.data : null);
    if (!r.ok) setResult({ ok: false, text: r.message });
  }, []);

  // Tras guardar una edición se vuelve a listar el mes mostrado.
  useEffect(() => {
    if (!shown || version === 0) return;
    let vivo = true;
    listarBloqueos(shown).then((r) => {
      if (!vivo) return;
      setConfirm(null);
      setRows(r.ok ? r.data : null);
    });
    return () => { vivo = false; };
    // Solo cuando cambia la versión, no el mes mostrado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const remove = async (r: VistaRegistroBloqueo) => {
    setBusy(true);
    const res = await borrarBloqueo(r);
    setBusy(false);
    setResult(res.ok ? { ok: true, text: `Bloqueo borrado de ${res.data.ruta}; quedan ${res.data.registros}.` } : { ok: false, text: res.message });
    if (res.ok) {
      await consult(r.mes);
      await onChanged();
    }
  };

  return (
    <PanelSection title="Bloqueos guardados" icon={<ListChecks className="size-[18px]" aria-hidden />}>
      <p className="text-xs leading-snug text-n500">Consulta los bloqueos de un mes para editarlos o borrarlos. Un bloqueo que cruzó de mes quedó partido en un registro por mes.</p>
      <div className="flex items-end gap-2">
        <Field label="Mes" htmlFor="bq-list-month" error={monthError}>
          <TextInput id="bq-list-month" value={month} placeholder="AAAA-MM" maxLength={7} error={!!monthError} onChange={(e) => { setMonth(e.target.value); setResult(null); }} />
        </Field>
        <Button variant="outline" size="sm" loading={busy} disabled={!month.trim() || !!monthError} onClick={() => { setResult(null); void consult(month.trim()); }}>Consultar</Button>
      </div>
      {result && <Alert tone={result.ok ? "ok" : "crit"} className="text-[13px]">{result.text}</Alert>}
      {rows && shown && (rows.length === 0 ? (
        <p className="text-sm text-n500">{shown} no tiene bloqueos guardados.</p>
      ) : (
        <>
          <p className="text-xs text-n500" aria-live="polite">{rows.length} bloqueos en {rows[0].archivo}</p>
          <ul className="grid max-h-64 gap-1 overflow-y-auto rounded-lg bg-night p-2 text-xs" aria-label={`Bloqueos de ${shown}`}>
            {rows.map((r) => (
              <li key={r.linea} className={`grid gap-1 rounded-md px-2 py-1.5 ${editing?.linea === r.linea && editing.mes === r.mes ? "bg-pink/10" : ""}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-white tabular-nums">{stamp(r.inicio)} → {stamp(r.fin)}</span>
                  <span className="text-n500">línea {r.linea}</span>
                </div>
                <span className="truncate text-n300" title={r.registro}>{r.nodos.map((n) => `${n.x},${n.y}`).join(" ")}</span>
                {confirm === r.linea ? (
                  <div className="flex items-center gap-2">
                    <span className="text-n200">¿Borrar este bloqueo?</span>
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => setConfirm(null)}>No</Button>
                    <Button size="xs" variant="danger" loading={busy} onClick={() => void remove(r)}>Borrar</Button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => onEdit(r)}>Editar</Button>
                    <Button size="xs" variant="text" disabled={busy} onClick={() => setConfirm(r.linea)}>Borrar</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      ))}
    </PanelSection>
  );
}

const KINDS: { value: DataKind | "auto"; label: string; help: string; withMonth?: boolean }[] = [
  { value: "auto", label: "Detectar por el nombre", help: "Cada archivo se clasifica por su nombre: ventas.AAAAMM.txt, bloqueo.AAMM.txt (o AAAAMM.bloqueadas), mant.preventivo.m1.m2 y flota.txt. Puedes mezclar tipos." },
  { value: "ventas", label: "Ventas", help: "Crea o reemplaza el archivo de ese mes. Formato: ##d##h##m:x,y,cliente,cantidad,plazo", withMonth: true },
  { value: "bloqueos", label: "Bloqueos", help: "Crea o reemplaza el archivo de ese mes. Formato: ##d##h##m-##d##h##m:x1,y1,x2,y2,…", withMonth: true },
  { value: "mantenimiento", label: "Mantenimiento", help: "El archivo debe llamarse mant.preventivo.m1.m2, por ejemplo mant.preventivo.09.10." },
  { value: "flota", label: "Flota", help: "Crea o reemplaza flota.txt." },
];

const KIND_LABEL: Record<DataKind, string> = { ventas: "ventas", bloqueos: "bloqueos", mantenimiento: "mantenimiento", flota: "flota" };

/**
 * Carga de uno o varios archivos de cualquier tipo; cada fila de la lista reemplaza el
 * suyo. Un archivo cuyo mes (o nombre, en mantenimiento y flota) ya existe reemplaza al
 * anterior. Los archivos se suben uno por uno y cada uno informa su resultado.
 */
function UploadSection({ onSaved, duringOperation }: { onSaved: () => Promise<void>; duringOperation: boolean }) {
  const [kind, setKind] = useState<DataKind | "auto">("auto");
  const { help, withMonth } = KINDS.find((k) => k.value === kind)!;
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [month, setMonth] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<ResultadoCarga[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const limit = MAX_DATA_FILE_MB * 1024 * 1024;
  const tooBig = files.filter((f) => f.size > limit);
  // El mes solo tiene sentido con un archivo suelto: con varios, cada nombre indica el suyo.
  const showMonth = !!withMonth && files.length <= 1;
  const monthError = showMonth && !mesValido(month) ? "Escribe el mes como AAAA-MM, por ejemplo 2026-09." : null;
  const unknown = kind === "auto" ? files.filter((f) => !tipoPorNombre(f.name)) : [];

  const pick = (list: FileList | null | undefined) => {
    setFiles(list ? Array.from(list) : []);
    setResults(null);
  };

  const submit = async () => {
    if (!files.length) return;
    setBusy(true);
    setResults(null);
    const r = await subirVarios(files, kind, month.trim() || undefined, (done, total) => setProgress({ done, total }));
    setBusy(false);
    setProgress(null);
    setResults(r);
    if (r.some((x) => x.ok)) {
      // Quedan seleccionados solo los que fallaron (los resultados siguen el orden de los archivos).
      setFiles(files.filter((_, i) => !r[i].ok));
      setMonth("");
      if (inputRef.current) inputRef.current.value = "";
      await onSaved();
    }
  };

  const okCount = results?.filter((r) => r.ok).length ?? 0;
  const replaced = results?.filter((r) => r.ok && r.data.reemplazado).length ?? 0;
  const failed = results?.filter((r) => !r.ok) ?? [];

  return (
    <PanelSection title="Cargar archivos" icon={<Upload className="size-[18px]" aria-hidden />}>
      <Field label="Tipo de archivo" htmlFor="nuevo-tipo">
        <Select id="nuevo-tipo" value={kind} onChange={(e) => { setKind(e.target.value as DataKind | "auto"); setResults(null); setMonth(""); }}>
          {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </Select>
      </Field>
      <p className="text-xs leading-snug text-n500">{help} Si el archivo de ese mes o con ese nombre ya existe, se reemplaza.</p>
      <label
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files); }}
        className={cn("flex cursor-pointer items-center gap-3 rounded-[10px] border border-dashed bg-night px-3 py-2.5 hover:border-pink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-warning",
          dragging ? "border-pink" : "border-line-strong")}
      >
        <FileText className="size-5 shrink-0 text-pink" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm text-white">
          {files.length === 0 ? "Elegir o arrastrar archivos" : files.length === 1 ? files[0].name : `${files.length} archivos seleccionados`}
        </span>
        {files.length > 0 && <small className="shrink-0 text-xs text-n500">{(files.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB</small>}
        <input ref={inputRef} type="file" multiple aria-label="Archivos a subir" className="sr-only" onChange={(e) => pick(e.target.files)} />
      </label>
      {files.length > 1 && (
        <ul className="grid max-h-40 gap-0.5 overflow-y-auto rounded-lg border border-line bg-night px-3 py-2 text-xs text-n300">
          {files.map((f) => {
            const t = kind === "auto" ? tipoPorNombre(f.name) : kind;
            return (
              <li key={f.name} className="flex min-w-0 justify-between gap-2">
                <span className="min-w-0 truncate">{f.name}</span>
                <span className={cn("shrink-0", t ? "text-n500" : "text-critic")}>{t ? KIND_LABEL[t] : "tipo desconocido"}</span>
              </li>
            );
          })}
        </ul>
      )}
      {tooBig.length > 0 && <ErrorMessage>{`${tooBig.map((f) => f.name).join(", ")} ${tooBig.length === 1 ? "supera" : "superan"} ${MAX_DATA_FILE_MB} MB, el máximo que acepta el servidor.`}</ErrorMessage>}
      {unknown.length > 0 && <ErrorMessage>{`No se reconoce el tipo de ${unknown.map((f) => f.name).join(", ")} por su nombre. Renómbralo o elige el tipo arriba.`}</ErrorMessage>}
      {showMonth && (
        <Field label="Mes (opcional)" htmlFor={`mes-${kind}`} error={monthError} help="Solo si el nombre del archivo no lo indica.">
          <TextInput id={`mes-${kind}`} value={month} placeholder="AAAA-MM" maxLength={7} error={!!monthError} onChange={(e) => setMonth(e.target.value)} />
        </Field>
      )}
      <Button variant="outline" size="sm" onClick={submit} loading={busy}
        loadingText={progress && progress.total > 1 ? `Validando ${Math.min(progress.done + 1, progress.total)} de ${progress.total}…` : "Validando…"}
        disabled={!files.length || tooBig.length > 0 || unknown.length > 0 || !!monthError}>
        {files.length > 1 ? `Validar y guardar ${files.length} archivos` : "Validar y guardar"}
      </Button>
      {results && results.length === 1 && (
        results[0].ok
          ? <Alert tone="ok" className="text-[13px]">{`${resumenGuardado(results[0].data)} ${cuandoRige(results[0].data.ruta, duringOperation)}`}</Alert>
          : <Alert tone="crit" className="text-[13px]">{results[0].message}</Alert>
      )}
      {results && results.length > 1 && (
        <Alert tone={failed.length === 0 ? "ok" : okCount === 0 ? "crit" : "warn"} className="text-[13px]">
          <b>{`${okCount} de ${results.length} archivos guardados`}</b>
          {replaced > 0 && ` (${replaced} ${replaced === 1 ? "reemplazó al anterior" : "reemplazaron a los anteriores"})`}
          {okCount > 0 && (duringOperation
            ? ". Los bloqueos y el mantenimiento ya rigen en la operación en curso; las ventas y la flota, desde la próxima."
            : ". Rigen desde la siguiente corrida.")}
          {failed.length > 0 && (
            <ul className="mt-1.5 grid gap-1">
              {failed.map((r) => <li key={r.archivo}><b>{r.archivo}:</b> {!r.ok && r.message}</li>)}
            </ul>
          )}
          {failed.length > 0 && <p className="mt-1">Los archivos con error siguen seleccionados: corrígelos y vuelve a guardar.</p>}
        </Alert>
      )}
    </PanelSection>
  );
}
