/**
 * Mensajes de error para quien usa la pantalla, no para quien programó el
 * servidor. El backend responde en español pero sin tildes y con detalles
 * técnicos (rutas de archivos, nombres de campos JSON, tipos de ejecución).
 * Aquí se traducen los casos conocidos a qué pasó y qué hacer; el resto
 * conserva el mensaje del servidor con las tildes corregidas.
 */

type Regla = { si: RegExp; texto: string | ((m: RegExpMatchArray) => string) };

const EJECUCION: Record<string, string> = {
  simulacion: "Hay una simulación en curso",
  "operaciones diarias": "La operación diaria está en curso",
  "cambio de parametros del mundo": "Se está guardando un cambio del mapa",
};
const enCurso = (tipo: string) => EJECUCION[tipo.trim().toLowerCase()] ?? "Hay otra ejecución en curso";

/** Casos frecuentes, del más específico al más general. */
const REGLAS: Regla[] = [
  { si: /^Hay una ejecucion activa de ([a-z ]+?)[;.]/i, texto: (m) => `${enCurso(m[1])}. Espera a que termine o detenla antes de hacer este cambio.` },
  { si: /Ya hay una ejecucion activa de ([a-z ]+)/i, texto: (m) => `${enCurso(m[1])}. Espera a que termine o detenla antes de iniciar otra.` },
  { si: /Ya hay una simulacion en curso/i, texto: "Ya hay una simulación en curso. Cancélala desde su pantalla o espera a que termine antes de iniciar otra." },
  { si: /Ya existe una operacion en curso/i, texto: "Ya hay una operación diaria en curso. Detenla antes de iniciar otra." },
  { si: /no tiene ningun pedido/i, texto: "No hay pedidos para esas fechas en los datos cargados. Elige otras fechas o sube el archivo de ventas de ese mes en Datos." },
  { si: /La unidad ya esta deshabilitada/i, texto: "Ese vehículo ya está fuera de servicio (averiado o en mantenimiento). Elige otro." },
  { si: /La placa no pertenece a la flota/i, texto: "Esa placa no pertenece a la flota de esta operación. Elige un vehículo de la lista." },
  { si: /(La operacion ya termino|La operacion no esta en curso)/i, texto: "La operación ya terminó. Inicia una nueva para seguir registrando." },
  { si: /La corrida \S+ ya termino/i, texto: "La simulación ya terminó, así que ya no admite cambios." },
  { si: /El destino debe ser un nodo de la ciudad|El nodo de entrega debe estar en la ciudad/i, texto: "El destino está fuera del mapa. Elige un punto dentro de la ciudad." },
  { si: /La cola operativa esta llena/i, texto: "El servidor tiene demasiadas solicitudes pendientes. Espera unos segundos e inténtalo de nuevo." },
];

/** Palabras que el servidor escribe sin tilde y nunca son ambiguas. */
const TILDES: [RegExp, string][] = [
  [/\bejecucion(es)?\b/g, "ejecución$1"], [/\boperacion\b/g, "operación"], [/\boperaciones\b/g, "operaciones"],
  [/\bsimulacion\b/g, "simulación"], [/\baveria(s)?\b/g, "avería$1"], [/\bsemaforo\b/g, "semáforo"],
  [/\balmacen\b/g, "almacén"], [/\bdias\b/g, "días"], [/\bdia\b/g, "día"], [/\bnumero\b/g, "número"],
  [/\btelefono\b/g, "teléfono"], [/\bdigito(s)?\b/g, "dígito$1"], [/\bvalido\b/g, "válido"], [/\binvalid([oa])(s)?\b/g, "inválid$1$2"],
  [/\bkilometros\b/g, "kilómetros"], [/\bparametros\b/g, "parámetros"], [/\bmaximo\b/g, "máximo"], [/\bminimo\b/g, "mínimo"],
  [/\btermino\b/g, "terminó"], [/\bningun\b/g, "ningún"], [/\bmas\b/g, "más"], [/\bcodigo\b/g, "código"], [/\bperiodo\b/g, "período"],
  [/\besta (en curso|deshabilitada|vacio|vacia|llena)\b/g, "está $1"], [/\bvacio\b/g, "vacío"], [/\bvacia\b/g, "vacía"],
];

export const conTildes = (texto: string) => TILDES.reduce((t, [re, por]) => t.replace(re, por), texto);

/**
 * Texto para mostrar a partir de la respuesta de error del servidor.
 * `codigo` 0 = no hubo respuesta (servidor apagado o sin red).
 */
export function friendlyError(codigo: number, codigoError: string | undefined, mensaje: string | undefined): string {
  if (codigo === 0) return "No pudimos conectar con el servidor. Revisa tu conexión o que el servidor esté encendido, e inténtalo de nuevo.";
  if (codigoError === "ARCHIVO_DEMASIADO_GRANDE" || codigo === 413) return "El archivo es demasiado grande para el servidor. Divídelo en archivos más pequeños e inténtalo de nuevo.";
  const texto = (mensaje ?? "").trim();
  for (const r of REGLAS) {
    const m = texto.match(r.si);
    if (m) return typeof r.texto === "string" ? r.texto : r.texto(m);
  }
  if (codigoError === "ERROR_DATOS_SERVIDOR") return "El servidor no pudo leer o guardar sus archivos de datos. Revisa los archivos en Datos o avisa al administrador.";
  if (codigoError === "ERROR_INTERNO" || codigo >= 500) return "Ocurrió un error inesperado en el servidor. Inténtalo de nuevo; si se repite, avisa al administrador.";
  if (!texto) return codigo === 404 ? "No encontramos lo que buscabas: puede que ya no exista." : "El servidor rechazó la solicitud.";
  const limpio = conTildes(texto);
  return /[.!?]$/.test(limpio) ? limpio : `${limpio}.`;
}
