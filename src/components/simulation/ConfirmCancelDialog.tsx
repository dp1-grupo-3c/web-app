"use client";

import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Overlay } from "@/components/ui/Overlay";

const DESCRIPTION = "Se detendrá ahora y verás un resumen con los resultados obtenidos hasta este momento. No podrás reanudarla.";

/** Confirmación de una acción que no se puede deshacer; por defecto, cancelar la simulación. */
export function ConfirmCancelDialog({ busy, onKeep, onConfirm, title = "¿Quieres cancelar la simulación?", description = DESCRIPTION, keepLabel = "Seguir simulando", confirmLabel = "Sí, cancelar", busyLabel = "Cancelando…" }: {
  busy: boolean;
  onKeep: () => void;
  onConfirm: () => void;
  title?: string;
  description?: ReactNode;
  keepLabel?: string;
  confirmLabel?: string;
  busyLabel?: string;
}) {
  return (
    <Overlay onClose={onKeep} labelledBy="cancel-title" role="alertdialog">
      <div className="w-[480px] max-w-full rounded-[20px] border border-line-strong bg-panel p-7 shadow-[0_24px_64px_rgb(0_0_0/0.55)]">
        <span className="grid size-12 place-items-center rounded-xl bg-warning/12 text-warning"><TriangleAlert className="size-[26px]" aria-hidden /></span>
        <h2 id="cancel-title" className="mt-4 mb-2 text-[22px] leading-snug font-bold text-white">{title}</h2>
        <div className="mb-6 text-[15px] text-n300">{description}</div>
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="outline" onClick={onKeep} autoFocus disabled={busy}>{keepLabel}</Button>
          <Button variant="danger" onClick={onConfirm} loading={busy} loadingText={busyLabel}>{confirmLabel}</Button>
        </div>
      </div>
    </Overlay>
  );
}
