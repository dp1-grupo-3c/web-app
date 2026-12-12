/**
 * Buffer de reproducción de instantáneas (fotografías) de la simulación.
 *
 * El motor no publica a ritmo constante: mientras planifica se detiene y
 * luego entrega varias fotografías casi a la vez (medido en 5D: huecos de
 * 4,5–5,7 s seguidos de ráfagas de 2–4 fotos con el mismo milisegundosReales).
 * Mostrarlas al llegar produce pausas largas y saltos. Aquí se acumulan N
 * fotos y se reproducen a ritmo uniforme:
 *
 * - La cola se ordena por minuto simulado y descarta duplicados y fotos
 *   anteriores a la ya mostrada (WS y REST pueden repetir o desordenar).
 * - El ritmo base (ms reales por minuto simulado) se estima con una ventana
 *   de llegadas, no foto a foto, para no heredar las ráfagas.
 * - Un control proporcional estira o acorta cada foto según cuánto falte o
 *   sobre respecto del objetivo N: la cola vuelve sola a N sin saltos.
 * - "Alcance": tras un cambio del usuario (avería) se reproduce más rápido
 *   hasta llegar al minuto en que el servidor lo aplicó.
 * - Pausa: congela la foto en pantalla y el reloj de reproducción; al
 *   reanudar se sigue desde ahí, sin reproducir de golpe lo pendiente.
 * - Cambio de velocidad de la simulación: el ritmo medido deja de valer. Se
 *   reajusta al instante (cola y foto en curso) y se vuelve a medir solo con
 *   las fotos posteriores al cambio (ver `rebaseRate`).
 * - El objetivo de la cola depende de la velocidad: guarda fotos suficientes
 *   para cubrir el hueco más largo entre llegadas, que es una planificación
 *   completa (ver `targetFrames`).
 * - La velocidad real se promedia en unos 30 s de servidor (ver `realMsPerMinute`).
 *
 * Módulo puro: el tiempo llega como parámetro (`now`), así se prueba sin
 * temporizadores. El store (src/lib/data/store.ts) lo conduce.
 */

export type Frame = { minutoSimulado: number; milisegundosReales: number };

export type PlaybackConfig = {
  /** Fotos que se acumulan antes de reproducir (y que el control intenta mantener). */
  target: number;
  /** Tiempo máximo de llenado inicial; luego se reproduce lo que haya. */
  fillTimeoutMs: number;
  /** Multiplicador de velocidad en modo alcance y al vaciar una corrida terminada. */
  catchUpRate: number;
  /** Ganancia y límites del control de nivel de la cola. */
  gain: number;
  shrinkMin: number;
  stretchMax: number;
  /** Llegadas que se usan para estimar el ritmo. */
  rateWindow: number;
  /** Ritmo cuando aún no hay suficientes llegadas (ms reales por minuto simulado). */
  fallbackMsPerMinute: number;
  /** Fotos separadas por menos de esto (milisegundosReales) son de la misma ráfaga. */
  burstGapMs: number;
  /** Tope del objetivo de la cola, para que el desfase no crezca sin límite. */
  targetMax: number;
  /** El buffer cubre el hueco más largo entre llegadas por este factor. */
  gapCoverage: number;
  /** Ventana de la velocidad real, en ms del servidor, y lapso mínimo para informarla. */
  speedWindowMs: number;
  speedMinSpanMs: number;
};

export type Phase = "idle" | "filling" | "playing";

export type PlaybackState<F extends Frame = Frame> = {
  runId: string | null;
  phase: Phase;
  fillDeadline: number;
  /** Pendientes de mostrar, en orden; todas posteriores a `played`. */
  queue: F[];
  /** Foto en pantalla. Durante el llenado es la primera recibida, quieta. */
  played: F | null;
  /** Duración asignada a la transición hacia `played` (la usa la animación). */
  durationMs: number;
  /** Momento en que corresponde mostrar la siguiente. */
  nextAt: number;
  /** Últimas llegadas (minuto, ms reales) para estimar el ritmo. */
  history: Frame[];
  /** Modo alcance hasta este minuto simulado (null = ritmo normal). */
  catchUpTo: number | null;
  /** La corrida terminó: se vacía la cola a ritmo de alcance. */
  ended: boolean;
  /** Momento en que se pausó; null si se reproduce. */
  pausedAt: number | null;
  /** Ritmo a usar mientras no haya llegadas suficientes tras un cambio de velocidad. */
  hintMsPerMinute: number | null;
  /** Las fotos hasta este minuto se generaron con la velocidad anterior: no miden el ritmo. */
  rateFromMinute: number | null;
  /** Llegadas de los últimos `speedWindowMs` del servidor, para la velocidad real. */
  speedLog: Frame[];
};

export function idle<F extends Frame>(): PlaybackState<F> {
  return { runId: null, phase: "idle", fillDeadline: 0, queue: [], played: null, durationMs: 0, nextAt: 0, history: [], catchUpTo: null, ended: false, pausedAt: null, hintMsPerMinute: null, rateFromMinute: null, speedLog: [] };
}

/** Nueva corrida (o reinicio): cola vacía y llenado con tiempo máximo. */
export function start<F extends Frame>(runId: string, now: number, cfg: PlaybackConfig): PlaybackState<F> {
  return { ...idle<F>(), runId, phase: "filling", fillDeadline: now + cfg.fillTimeoutMs };
}

/** Incorpora una foto recibida. Devuelve el mismo objeto si se descarta. */
export function receive<F extends Frame>(s: PlaybackState<F>, frame: F, cfg: PlaybackConfig): PlaybackState<F> {
  if (s.phase === "idle") return s;
  const m = frame.minutoSimulado;
  if (s.played && m <= s.played.minutoSimulado) return s;
  if (s.queue.some((f) => f.minutoSimulado === m)) return s;
  const lastSeen = Math.max(s.played?.minutoSimulado ?? -Infinity, s.queue.at(-1)?.minutoSimulado ?? -Infinity);
  // Solo miden el ritmo las fotos nuevas y posteriores al último cambio de velocidad.
  const measures = m > lastSeen && (s.rateFromMinute == null || m > s.rateFromMinute);
  const arrival = { minutoSimulado: m, milisegundosReales: frame.milisegundosReales };
  const history = measures ? [...s.history, arrival].slice(-cfg.rateWindow) : s.history;
  const speedLog = measures ? pruneSpeedLog([...s.speedLog, arrival], cfg) : s.speedLog;
  // Mientras se llena, la primera foto se muestra quieta (detrás del aviso).
  if (!s.played) return { ...s, played: frame, durationMs: 0, history, speedLog };
  const queue = [...s.queue, frame].sort((a, b) => a.minutoSimulado - b.minutoSimulado);
  return { ...s, queue, history, speedLog };
}

/**
 * ms reales por minuto simulado, promediados sobre la ventana de llegadas.
 * Se mide entre inicios de ráfaga: si un extremo cayera a mitad de una, el
 * promedio se sesgaría hasta en una ráfaga entera.
 */
export function msPerMinute(s: PlaybackState, cfg: PlaybackConfig): number {
  const h = s.history.filter((f, i, all) => i > 0 && f.milisegundosReales - all[i - 1].milisegundosReales >= cfg.burstGapMs);
  if (h.length < 2) return s.hintMsPerMinute ?? cfg.fallbackMsPerMinute;
  const dMin = h[h.length - 1].minutoSimulado - h[0].minutoSimulado;
  const dMs = h[h.length - 1].milisegundosReales - h[0].milisegundosReales;
  return dMin > 0 && dMs > 0 ? dMs / dMin : s.hintMsPerMinute ?? cfg.fallbackMsPerMinute;
}

/** Conserva la última llegada anterior a la ventana: es el extremo que completa los 30 s. */
function pruneSpeedLog(log: Frame[], cfg: PlaybackConfig): Frame[] {
  const last = log[log.length - 1].milisegundosReales;
  const firstInside = log.findIndex((f) => f.milisegundosReales >= last - cfg.speedWindowMs);
  return log.slice(Math.max(0, firstInside - 1));
}

/**
 * ms reales por minuto simulado promediados en la ventana de velocidad (unos
 * 30 s del servidor), o null si aún no cubre `speedMinSpanMs`. Es más estable
 * que `msPerMinute`, que sigue el ritmo de reproducción con pocas llegadas.
 */
export function realMsPerMinute(s: PlaybackState, cfg: PlaybackConfig): number | null {
  const log = s.speedLog;
  if (log.length < 2) return null;
  const first = log[0], last = log[log.length - 1];
  const dMs = last.milisegundosReales - first.milisegundosReales;
  const dMin = last.minutoSimulado - first.minutoSimulado;
  return dMs >= cfg.speedMinSpanMs && dMin > 0 ? dMs / dMin : null;
}

/**
 * Fotos que la cola intenta mantener: las que cubren el hueco más largo entre
 * llegadas (una planificación completa) por `gapCoverage`, nunca menos que el
 * mínimo configurado ni más que `targetMax`. Sin llegadas suficientes, el mínimo.
 */
export function targetFrames(s: PlaybackState, cfg: PlaybackConfig): number {
  const h = s.history;
  if (h.length < 4) return cfg.target;
  let gap = 0;
  for (let i = 1; i < h.length; i++) gap = Math.max(gap, h[i].milisegundosReales - h[i - 1].milisegundosReales);
  const minutesPerFrame = (h[h.length - 1].minutoSimulado - h[0].minutoSimulado) / (h.length - 1);
  const msPerFrame = minutesPerFrame * msPerMinute(s, cfg);
  if (!(msPerFrame > 0)) return cfg.target;
  return Math.min(cfg.targetMax, Math.max(cfg.target, Math.ceil((gap * cfg.gapCoverage) / msPerFrame)));
}

/** Congela la reproducción en la foto actual. */
export const pause = <F extends Frame>(s: PlaybackState<F>, now: number): PlaybackState<F> =>
  s.phase === "idle" || s.pausedAt != null ? s : { ...s, pausedAt: now };

/** Reanuda desde la foto en pantalla: los plazos se corren lo que duró la pausa. */
export function resume<F extends Frame>(s: PlaybackState<F>, now: number): PlaybackState<F> {
  if (s.pausedAt == null) return s;
  const paused = Math.max(0, now - s.pausedAt);
  return { ...s, pausedAt: null, nextAt: s.nextAt + paused, fillDeadline: s.fillDeadline + paused };
}

/**
 * La velocidad de la simulación cambió `factor` veces (2 = el doble de rápido;
 * 0,2 = de x5 a x1) en el minuto simulado `fromMinute`. El ritmo medido deja de
 * valer, en ambas direcciones y al instante:
 * - Las fotos en cola se reproducen con el ritmo anterior escalado por el
 *   factor, hasta que haya llegadas nuevas para medirlo.
 * - El plazo de la foto en curso se escala igual.
 * - El historial descarta las llegadas hasta `fromMinute`: las que el servidor
 *   generó antes del cambio volverían a imponer el ritmo viejo.
 * Sin factor (de o hacia el máximo, cuyo ritmo no se conoce) se conserva el
 * ritmo anterior hasta medir el nuevo.
 */
export function rebaseRate<F extends Frame>(s: PlaybackState<F>, cfg: PlaybackConfig, factor: number | null, now?: number, fromMinute?: number): PlaybackState<F> {
  if (s.phase === "idle") return s;
  const current = msPerMinute(s, cfg);
  const scale = factor && factor > 0 ? factor : null;
  // Sin minuto del cambio se descarta todo el historial.
  const after = (f: Frame) => fromMinute != null && f.minutoSimulado > fromMinute;
  const rescaled = scale && now != null && s.phase === "playing" && s.pausedAt == null && s.nextAt > now
    ? { nextAt: now + (s.nextAt - now) / scale }
    : {};
  return {
    ...s,
    ...rescaled,
    history: s.history.filter(after),
    speedLog: s.speedLog.filter(after),
    hintMsPerMinute: scale ? current / scale : current,
    rateFromMinute: fromMinute ?? s.rateFromMinute,
  };
}

/**
 * Desfase esperado del buffer (N fotos × lo que dura cada una), estable
 * aunque la cola suba y baje entre ráfagas: es el que se informa en el HUD.
 */
export function expectedLagMs(s: PlaybackState, cfg: PlaybackConfig): number {
  const h = s.history;
  if (s.phase !== "playing" || h.length < 2) return 0;
  const minutesPerFrame = (h[h.length - 1].minutoSimulado - h[0].minutoSimulado) / (h.length - 1);
  return targetFrames(s, cfg) * minutesPerFrame * msPerMinute(s, cfg);
}

export const requestCatchUp = <F extends Frame>(s: PlaybackState<F>, minute: number): PlaybackState<F> =>
  s.phase === "idle" ? s : { ...s, catchUpTo: Math.max(s.catchUpTo ?? -Infinity, minute) };

export const markEnded = <F extends Frame>(s: PlaybackState<F>): PlaybackState<F> => (s.ended || s.phase === "idle" ? s : { ...s, ended: true });

/** Avanza el reloj de reproducción. Devuelve el mismo objeto si nada cambió. */
export function advance<F extends Frame>(s: PlaybackState<F>, now: number, cfg: PlaybackConfig): PlaybackState<F> {
  if (s.phase === "idle" || s.pausedAt != null) return s;
  let next = s;
  const target = targetFrames(s, cfg);
  if (next.phase === "filling") {
    if (next.queue.length < target && now < next.fillDeadline && !next.ended) return s;
    next = { ...next, phase: "playing", nextAt: now };
  }
  if (next.catchUpTo != null && next.played && next.played.minutoSimulado >= next.catchUpTo) next = { ...next, catchUpTo: null };
  if (now < next.nextAt || next.queue.length === 0) return next;

  const [frame, ...queue] = next.queue;
  const from = next.played ?? frame;
  const base = Math.max(0, frame.minutoSimulado - from.minutoSimulado) * msPerMinute(next, cfg);
  const fast = next.ended || next.catchUpTo != null;
  const control = fast
    ? 1 / cfg.catchUpRate
    : Math.min(cfg.stretchMax, Math.max(cfg.shrinkMin, 1 + (cfg.gain * (target - queue.length)) / target));
  const durationMs = base * control;
  // Si se llegó tarde (cola vacía un rato), se reanuda desde ahora: no se
  // reproducen de golpe las fotos atrasadas.
  const late = now - next.nextAt;
  const nextAt = (late > durationMs ? now : next.nextAt) + durationMs;
  return { ...next, queue, played: frame, durationMs, nextAt };
}
