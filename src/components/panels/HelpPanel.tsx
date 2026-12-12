import { Activity, CircleAlert, CircleHelp, Database, Gauge, Layers, Package, Settings, Truck, Users, Warehouse, type LucideIcon } from "lucide-react";
import { Alert, Tile } from "@/components/ui/feedback";
import { PanelSection, SidePanel } from "@/components/workspace/SidePanel";

type Audience = "operador" | "cliente" | "simulacion";

const ITEMS: Record<Audience, [LucideIcon, string, string][]> = {
  operador: [
    [Settings, "Configurar", "Ajusta flota, semáforo, averías y mapa, e inicia la operación. En curso, velocidad, semáforo y averías rigen al momento; cantidad de vehículos y mapa, desde la próxima operación."],
    [Database, "Datos", "Revisa los archivos del servidor y sube flota, bloqueos o mantenimiento. En curso, los bloqueos y el mantenimiento rigen al momento."],
    [Truck, "Vehículos", "Ocupación, carga y avance de cada vehículo (con la operación en curso)."],
    [Warehouse, "Almacenes", "Stock y ocupación de cada almacén; edita su ubicación y capacidad (en curso, rige desde la próxima operación)."],
    [Activity, "Métricas", "Revisa tiempos de entrega, costos y ocupación del día."],
    [Users, "Clientes", "Registra personas naturales (DNI) y empresas (RUC)."],
    [Package, "Pedidos", "Registra pedidos con el DNI o RUC del cliente y busca los activos."],
    [CircleAlert, "Averías", "Reporta la avería de un vehículo."],
    [Layers, "Leyenda", "Consulta los íconos y oculta capas del mapa."],
  ],
  cliente: [
    [Package, "Pedidos", "Escribe el número que te enviamos para ver dónde está tu pedido."],
    [Layers, "Leyenda", "Qué significa cada ícono y color del mapa."],
  ],
  simulacion: [
    [Settings, "Configurar", "Elige la fecha y hora de inicio, la flota, los semáforos y las averías."],
    [Gauge, "Velocidad de la simulación", "En la barra superior: pausa, reanuda o acelera la corrida sin reiniciarla. Rige para todos los que la miran. x1 es la duración configurada (por ejemplo, 5 días en 30 min, unas 240 veces el reloj). Se ofrecen x1, x2 y x3, solo las que el planificador puede sostener: cada planificación conserva al menos 2 s para no provocar un colapso."],
    [Database, "Datos", "Revisa los archivos del servidor y sube flota, bloqueos o mantenimiento."],
    [Truck, "Vehículos", "Ocupación, carga y avance de cada vehículo, con filtros y orden."],
    [Warehouse, "Almacenes", "Stock, ocupación y pedidos de cada almacén; sin corrida activa, edita el mapa y los almacenes."],
    [Activity, "Métricas", "Indicadores acumulados de la simulación."],
    [Package, "Pedidos", "Pedidos activos dentro de la simulación."],
    [CircleAlert, "Averías", "Registra averías para ver cómo reacciona la flota."],
    [Layers, "Leyenda", "Consulta los íconos y oculta capas del mapa."],
  ],
};

export function HelpPanel({ audience, onClose, width }: { audience: Audience; onClose: () => void; width: number }) {
  return (
    <SidePanel title="Ayuda" subtitle="Guía rápida de la pantalla." onClose={onClose} width={width}>
      <ul>
        {ITEMS[audience].map(([Icon, title, text]) => (
          <li key={title} className="flex items-center gap-3 border-b border-line py-2.5 last:border-b-0">
            <Tile color="var(--color-pink)"><Icon className="size-5" aria-hidden /></Tile>
            <div><b className="block text-sm font-semibold text-white">{title}</b><small className="block text-xs text-n500">{text}</small></div>
          </li>
        ))}
      </ul>
      <PanelSection title="En el mapa">
        <dl className="grid gap-2 text-sm">
          {[["Arrastra", "para moverte por la retícula"], ["Rueda del mouse o + / −", "para acercar o alejar"], ["Clic en un marcador", "para ver su detalle"], ["Esc", "cierra ventanas y cancela la selección de punto"]].map(([k, v]) => (
            <div key={k}><dt className="inline font-semibold text-white">{k}</dt> <dd className="inline text-n400">{v}</dd></div>
          ))}
        </dl>
      </PanelSection>
      <Alert tone="info" icon={<CircleHelp className="size-5" aria-hidden />}>¿Algo no funciona como esperabas? Escríbenos a soporte y te respondemos lo antes posible.</Alert>
    </SidePanel>
  );
}
