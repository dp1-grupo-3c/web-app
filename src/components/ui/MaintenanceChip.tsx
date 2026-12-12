import { Wrench } from "lucide-react";
import { cn } from "@/lib/cn";
import { MAINTENANCE_COLOR, MAINTENANCE_LABEL } from "@/lib/constants";

/** Etiqueta del mantenimiento preventivo: la misma llave de la avería, en azul. */
export function MaintenanceChip({ className, short = false }: { className?: string; short?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-[5px] text-xs leading-none font-semibold whitespace-nowrap", className)} style={{ background: MAINTENANCE_COLOR.color, color: MAINTENANCE_COLOR.glyph }}>
      <Wrench className="size-3" aria-hidden />
      {short ? "Mantenimiento" : MAINTENANCE_LABEL}
    </span>
  );
}
