import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./load.mjs";

const pb = load("src/lib/data/playback.ts");
const cfg = { target: 4, fillTimeoutMs: 6000, catchUpRate: 3, gain: 0.5, shrinkMin: 0.75, stretchMax: 1.5, rateWindow: 16, fallbackMsPerMinute: 250, burstGapMs: 50,
  targetMax: 16, gapCoverage: 1.25, speedWindowMs: 30_000, speedMinSpanMs: 10_000 };
const f = (m, ms = m * 250) => ({ minutoSimulado: m, milisegundosReales: ms });
const feed = (s, frames) => frames.reduce((acc, x) => pb.receive(acc, x, cfg), s);
const minutes = (s) => s.queue.map((x) => x.minutoSimulado);

test("ordena, descarta duplicados y fotos anteriores a la mostrada", () => {
  let s = pb.start("r1", 0, cfg);
  s = feed(s, [f(5), f(15), f(10), f(15), f(10), f(20)]);
  assert.equal(s.played.minutoSimulado, 5); // la primera se muestra quieta mientras se llena
  assert.deepEqual(minutes(s), [10, 15, 20]);
  const same = pb.receive(s, f(5), cfg);
  assert.equal(same, s);
  assert.equal(pb.receive(s, f(3), cfg), s);
});

test("el llenado termina al alcanzar N o al vencer el tiempo máximo", () => {
  let s = feed(pb.start("r1", 0, cfg), [f(0), f(5), f(10)]);
  assert.equal(pb.advance(s, 1000, cfg).phase, "filling");
  assert.equal(pb.advance(feed(s, [f(15), f(20)]), 1000, cfg).phase, "playing");
  // Pocas fotos: no se queda bloqueado.
  const timedOut = pb.advance(s, 6000, cfg);
  assert.equal(timedOut.phase, "playing");
  // Sin ninguna foto también se cierra el llenado.
  assert.equal(pb.advance(pb.start("r2", 0, cfg), 6000, cfg).phase, "playing");
});

test("reproduce a ritmo uniforme aunque las fotos lleguen en ráfagas", () => {
  // Ráfagas: 3 fotos con el mismo milisegundosReales cada 4500 ms (300 ms/min).
  const frames = [];
  for (let i = 0; i < 12; i++) frames.push(f(i * 5, Math.floor(i / 3) * 4500));
  let s = feed(pb.start("r1", 0, cfg), frames);
  assert.ok(Math.abs(pb.msPerMinute(s, cfg) - 300) < 1);
  const durations = [];
  let now = 0;
  for (let i = 0; i < 6; i++) {
    s = pb.advance(s, now, cfg);
    durations.push(Math.round(s.durationMs));
    now = s.nextAt;
  }
  // Con la cola por encima del objetivo acorta (×0.75) y luego vuelve a ×1: sin pausas ni ceros.
  assert.ok(durations.slice(1).every((d) => d >= 1125 && d <= 1500), durations.join(","));
});

test("sin fotos se mantiene la última y luego se reanuda sin reproducir de golpe", () => {
  let s = feed(pb.start("r1", 0, cfg), [f(0), f(5), f(10), f(15), f(20)]);
  let now = 0;
  while (s.queue.length) { s = pb.advance(s, now, cfg); now = s.nextAt; }
  const held = pb.advance(s, now + 10_000, cfg);
  assert.equal(held.played.minutoSimulado, 20);
  s = feed(held, [f(25), f(30)]);
  s = pb.advance(s, now + 10_000, cfg);
  assert.equal(s.played.minutoSimulado, 25);
  assert.equal(pb.advance(s, now + 10_001, cfg).played.minutoSimulado, 25); // la 30 espera su turno
});

test("el alcance acelera hasta el minuto del cambio y luego vuelve al ritmo normal", () => {
  let s = feed(pb.start("r1", 0, cfg), [0, 5, 10, 15, 20, 25, 30].map((m) => f(m)));
  s = pb.advance(s, 0, cfg);
  const normal = s.durationMs;
  s = pb.requestCatchUp(s, 15);
  s = pb.advance(s, s.nextAt, cfg);
  assert.equal(s.played.minutoSimulado, 10);
  assert.ok(s.durationMs < normal / 2);
  s = pb.advance(s, s.nextAt, cfg);
  assert.equal(s.played.minutoSimulado, 15);
  s = pb.advance(s, s.nextAt, cfg);
  assert.equal(s.catchUpTo, null);
  assert.ok(s.durationMs > normal * 0.7);
});

test("una corrida nueva vacía la cola; una terminada se vacía rápido", () => {
  let s = feed(pb.start("r1", 0, cfg), [f(0), f(5), f(10)]);
  const fresh = pb.start("r2", 100, cfg);
  assert.equal(fresh.played, null);
  assert.deepEqual(fresh.queue, []);
  s = pb.advance(pb.markEnded(s), 0, cfg);
  assert.equal(s.phase, "playing");
  assert.ok(s.durationMs <= (5 * 250) / 3 + 1);
});

test("el desfase informado es estable: N fotos por su duración", () => {
  let s = feed(pb.start("r1", 0, cfg), [0, 5, 10, 15, 20].map((m) => f(m)));
  assert.equal(pb.expectedLagMs(s, cfg), 0); // aún llenando
  s = pb.advance(s, 0, cfg);
  assert.equal(pb.expectedLagMs(s, cfg), 4 * 5 * 250);
  while (s.queue.length) s = pb.advance(s, s.nextAt, cfg);
  assert.equal(pb.expectedLagMs(s, cfg), 4 * 5 * 250); // no cae a 0 con la cola vacía
});

test("la pausa congela la foto en pantalla y al reanudar sigue sin saltar lo pendiente", () => {
  let s = pb.advance(feed(pb.start("r1", 0, cfg), [f(0), f(5), f(10), f(15), f(20)]), 0, cfg);
  s = pb.advance(s, 0, cfg);
  const shown = s.played.minutoSimulado;
  s = pb.pause(s, 100);
  assert.equal(pb.advance(s, 60_000, cfg), s, "en pausa no avanza aunque pase el tiempo");
  assert.equal(pb.pause(s, 200), s, "pausar dos veces no cambia nada");
  s = pb.resume(s, 60_100);
  assert.equal(s.pausedAt, null);
  // Los plazos se corren lo que duró la pausa: al reanudar no se reproducen de golpe varias fotos.
  const next = pb.advance(s, 60_100, cfg);
  assert.ok(next.played.minutoSimulado <= shown + 5, `avanzó de ${shown} a ${next.played.minutoSimulado}`);
});

test("al cambiar la velocidad se vuelve a medir el ritmo, empezando por el anterior escalado", () => {
  let s = feed(pb.start("r1", 0, cfg), [f(0, 0), f(5, 1250), f(10, 2500), f(15, 3750)]);
  assert.equal(pb.msPerMinute(s, cfg), 250);
  const x2 = pb.rebaseRate(s, cfg, 2);
  assert.deepEqual(x2.history, []);
  assert.equal(pb.msPerMinute(x2, cfg), 125, "el doble de rápido: la mitad de ms por minuto");
  const max = pb.rebaseRate(s, cfg, null);
  assert.equal(pb.msPerMinute(max, cfg), 250, "hacia el máximo no hay ritmo conocido: se conserva");
  // Con llegadas nuevas manda la medición.
  const measured = feed(x2, [f(20, 4000), f(25, 4100), f(30, 4200)]);
  assert.equal(pb.msPerMinute(measured, cfg), 20);
});

// Fotos cada 5 min simulados a `msPorMinuto` ms reales por minuto, desde el minuto `desde`.
const fotos = (desde, hasta, msPorMinuto, msInicial = desde * msPorMinuto) =>
  Array.from({ length: (hasta - desde) / 5 + 1 }, (_, i) => f(desde + i * 5, msInicial + i * 5 * msPorMinuto));

test("al BAJAR la velocidad (x5 a x1) la cola y la foto en curso se reproducen al ritmo nuevo de inmediato", () => {
  // x5: 50 ms reales por minuto simulado.
  let s = feed(pb.start("r1", 0, cfg), fotos(0, 60, 50));
  s = pb.advance(s, 0, cfg);
  s = pb.advance(s, s.nextAt, cfg);
  assert.equal(pb.msPerMinute(s, cfg), 50);
  const now = s.nextAt - 100; // a 100 ms de la siguiente foto
  const bajada = pb.rebaseRate(s, cfg, 1 / 5, now, 60);
  assert.equal(pb.msPerMinute(bajada, cfg), 250, "x1: cinco veces más ms por minuto, sin esperar llegadas nuevas");
  assert.equal(bajada.nextAt, now + 500, "lo que faltaba de la foto en curso se estira cinco veces");
  // Las fotos en cola duran cinco veces más que antes.
  const antes = pb.advance(s, s.nextAt, cfg), despues = pb.advance(bajada, bajada.nextAt, cfg);
  assert.ok(Math.abs(despues.durationMs / antes.durationMs - 5) < 1e-9, `${antes.durationMs} → ${despues.durationMs}`);
  // Fotos que el servidor generó antes del cambio (minuto ≤ 60) llegan tarde con el ritmo viejo: no cuentan.
  const tardias = feed(bajada, [f(55, 2750), f(60, 3000)]);
  assert.equal(pb.msPerMinute(tardias, cfg), 250, "el ritmo viejo no vuelve por las fotos en tránsito");
  // Las posteriores al cambio miden el ritmo nuevo.
  const medida = feed(bajada, fotos(65, 95, 250, 3000));
  assert.equal(pb.msPerMinute(medida, cfg), 250);
});

test("al SUBIR la velocidad (x1 a x5) la cola y la foto en curso se aceleran de inmediato", () => {
  let s = feed(pb.start("r1", 0, cfg), fotos(0, 60, 250));
  s = pb.advance(s, 0, cfg);
  s = pb.advance(s, s.nextAt, cfg);
  const now = s.nextAt - 1000;
  const subida = pb.rebaseRate(s, cfg, 5, now, 60);
  assert.equal(pb.msPerMinute(subida, cfg), 50);
  assert.equal(subida.nextAt, now + 200, "lo que faltaba de la foto en curso se acorta cinco veces");
  const antes = pb.advance(s, s.nextAt, cfg), despues = pb.advance(subida, subida.nextAt, cfg);
  assert.ok(Math.abs(antes.durationMs / despues.durationMs - 5) < 1e-9);
  // En pausa no se toca el plazo: lo corre la reanudación.
  const pausada = pb.pause(s, now);
  assert.equal(pb.rebaseRate(pausada, cfg, 5, now, 60).nextAt, pausada.nextAt);
});

test("el objetivo de la cola cubre una planificación completa a la velocidad actual, con tope", () => {
  // x1 con una planificación de 4,5 s cada 30 min simulados: ráfagas tras cada hueco.
  const conHuecos = [];
  let ms = 0;
  for (let m = 0; m <= 90; m += 5) {
    ms += m % 30 === 0 && m > 0 ? 4500 : 1250;
    conHuecos.push(f(m, ms));
  }
  const x1 = feed(pb.start("r1", 0, cfg), conHuecos);
  const objetivoX1 = pb.targetFrames(x1, cfg);
  const msPorFoto = 5 * pb.msPerMinute(x1, cfg);
  assert.ok(objetivoX1 * msPorFoto >= 4500, `${objetivoX1} fotos de ${msPorFoto} ms cubren la planificación`);
  // En máximo el ritmo es otro y la planificación de 2 s pide otro número de fotos.
  const rapidas = [];
  ms = 0;
  for (let m = 0; m <= 90; m += 5) {
    ms += m % 30 === 0 && m > 0 ? 2000 : 30;
    rapidas.push(f(m, ms));
  }
  const max = feed(pb.start("r2", 0, cfg), rapidas);
  assert.ok(pb.targetFrames(max, cfg) * 5 * pb.msPerMinute(max, cfg) >= 2000);
  assert.ok(pb.targetFrames(max, cfg) <= cfg.targetMax);
  // Sin huecos (o sin llegadas suficientes) queda el mínimo configurado.
  assert.equal(pb.targetFrames(feed(pb.start("r3", 0, cfg), fotos(0, 60, 250)), cfg), cfg.target);
  assert.equal(pb.targetFrames(pb.start("r4", 0, cfg), cfg), cfg.target);
});

test("la velocidad real se promedia en 30 s y no salta con cada ráfaga", () => {
  // Ráfagas irregulares: el promedio de 30 s queda en 100 ms por minuto (x2,5 con K = 240).
  const llegadas = [];
  let ms = 0;
  for (let m = 5; m <= 600; m += 5) {
    ms += m % 30 === 0 ? 2000 : 200;
    llegadas.push(f(m, ms));
  }
  const s = feed(pb.start("r1", 0, cfg), llegadas);
  const real = pb.realMsPerMinute(s, cfg);
  assert.ok(real > 95 && real < 105, `promedio estable: ${real}`);
  assert.ok(s.speedLog[s.speedLog.length - 1].milisegundosReales - s.speedLog[1].milisegundosReales <= 30_000, "solo la ventana de 30 s");
  // Con menos de 10 s medidos todavía no se informa.
  assert.equal(pb.realMsPerMinute(feed(pb.start("r2", 0, cfg), fotos(5, 50, 100)), cfg), null);
});
