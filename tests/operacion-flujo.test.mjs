import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./load.mjs";

// Flujo de la operación diaria contra un servidor falso con el contrato de
// /api/operaciones: los comandos responden 202 (ACEPTADO) y luego se consultan
// hasta APLICADO o RECHAZADO; la pantalla lee la vista que devuelve el detalle.

const parametros = { velocidadKmH: [40, 25, 15], umbralSemaforoAmbar: 250, umbralSemaforoVerde: 500,
  umbralOcupacionAmbar: 50, umbralOcupacionRojo: 80, version: 1 };

function servidor() {
  const vista = { contextoId: "op-1", revision: 1, estado: "EN_CURSO", parametros: { ...parametros }, pedidos: [], incidentes: [] };
  const recibidos = [];
  const comandos = new Map();
  const comando = (id, estado, extra = {}) => {
    const r = { comandoId: id, estado, aceptado: "2026-10-28T12:00:00Z", aplicado: null, pedidoId: null, error: null, ...extra };
    comandos.set(id, r);
    return r;
  };
  const responder = (status, body) => ({ ok: status < 400, status, json: async () => body });
  globalThis.fetch = async (url, init = {}) => {
    const ruta = String(url).replace(/^\/api/, "");
    const metodo = init.method ?? "GET";
    const cuerpo = init.body ? JSON.parse(init.body) : undefined;
    recibidos.push({ metodo, ruta, cuerpo });
    if (metodo === "POST" && ruta === "/operaciones") return responder(201, vista);
    if (metodo === "GET" && ruta === "/operaciones/op-1") return responder(200, { ...vista, revision: ++vista.revision });
    if (metodo === "POST" && ruta === "/operaciones/op-1/pedidos") {
      // Queda en cola: la web consulta su estado hasta verlo aplicado.
      comando(cuerpo.solicitudId, "ACEPTADO");
      vista.pedidos.push({ id: 7, nombreCliente: cuerpo.nombreCliente });
      setTimeout(() => comando(cuerpo.solicitudId, "APLICADO", { pedidoId: 7 }), 5);
      return responder(202, comandos.get(cuerpo.solicitudId));
    }
    if (metodo === "POST" && ruta === "/operaciones/op-1/averias") {
      return responder(202, cuerpo.placa === "TA99"
        ? comando(cuerpo.solicitudId, "RECHAZADO", { error: "La unidad ya esta deshabilitada" })
        : comando(cuerpo.solicitudId, "APLICADO"));
    }
    if (metodo === "PUT" && ruta === "/operaciones/op-1/parametros") {
      if (cuerpo.ambar != null) Object.assign(vista.parametros, { umbralSemaforoAmbar: cuerpo.ambar, umbralSemaforoVerde: cuerpo.verde });
      if (cuerpo.ocupacionAmbar != null) Object.assign(vista.parametros, { umbralOcupacionAmbar: cuerpo.ocupacionAmbar, umbralOcupacionRojo: cuerpo.ocupacionRojo });
      return responder(202, comando(cuerpo.solicitudId, "APLICADO"));
    }
    const consulta = ruta.match(/^\/operaciones\/op-1\/comandos\/(.+)$/);
    if (metodo === "GET" && consulta) return responder(200, comandos.get(decodeURIComponent(consulta[1])));
    return responder(404, { codigo: 404, mensaje: `Ruta no prevista: ${metodo} ${ruta}` });
  };
  return { vista, recibidos };
}

async function iniciada() {
  const srv = servidor();
  const operacion = load("src/lib/data/operacion.ts");
  operacion.ESPERA_COMANDO.intervaloMs = 1;
  assert.deepEqual(await operacion.iniciar(), { ok: true });
  return { srv, operacion };
}

test("registrar un pedido espera a que el servidor lo aplique y devuelve su número", async () => {
  const { srv, operacion } = await iniciada();
  const r = await operacion.registrarPedido({ clientCode: "c1", clientName: "Ana", clientPhone: "999", address: "Calle Uno",
    destination: { x: 28, y: 14 }, packages: 2, priority: "P2" });
  assert.deepEqual(r, { ok: true, data: { orderId: "7" } });
  const alta = srv.recibidos.find((x) => x.ruta === "/operaciones/op-1/pedidos");
  assert.equal(alta.cuerpo.x, 28);
  assert.equal(alta.cuerpo.cantidad, 2);
  assert.ok(srv.recibidos.some((x) => x.ruta.startsWith("/operaciones/op-1/comandos/")), "consulta el comando hasta verlo aplicado");
});

test("una avería rechazada llega a la pantalla con el motivo del servidor, en lenguaje de la pantalla", async () => {
  const { operacion } = await iniciada();
  assert.deepEqual(await operacion.registrarAveria("TA01", 1), { ok: true });
  assert.deepEqual(await operacion.registrarAveria("TA99", 2), { ok: false, message: "Ese vehículo ya está fuera de servicio (averiado o en mantenimiento). Elige otro." });
});

test("el semáforo de la operación llega al servidor: almacenes en paquetes y ocupación de la flota en %", async () => {
  const { srv, operacion } = await iniciada();
  assert.deepEqual(await operacion.guardarSemaforo({ low: 30, high: 60 }), { ok: true });
  const envio = srv.recibidos.find((x) => x.ruta === "/operaciones/op-1/parametros");
  assert.equal(envio.cuerpo.ambar, 300);
  assert.equal(envio.cuerpo.verde, 600);
  assert.equal(envio.cuerpo.ocupacionAmbar, 25);
  assert.equal(envio.cuerpo.ocupacionRojo, 75);
  assert.equal(srv.vista.parametros.umbralSemaforoAmbar, 300);
});

test("las velocidades solo envían los tipos que cambian", async () => {
  const { srv, operacion } = await iniciada();
  assert.deepEqual(await operacion.guardarVelocidades({ auto: 40, moto: 30, bicicleta: 15 }), { ok: true });
  const envio = srv.recibidos.find((x) => x.ruta === "/operaciones/op-1/parametros");
  assert.deepEqual(envio.cuerpo.velocidades, { MOTO: 30 });
});

test("sin operación en curso los comandos no salen de la pantalla", async () => {
  const srv = servidor();
  const operacion = load("src/lib/data/operacion.ts");
  const r = await operacion.registrarAveria("TA01", 1);
  assert.equal(r.ok, false);
  assert.equal(srv.recibidos.length, 0);
});

test("semaforoAplicado compara lo que muestra la pantalla con lo que usa el servidor", () => {
  const { semaforoOperacion, semaforoAplicado } = load("src/lib/operation-semaphore.ts");
  assert.deepEqual(semaforoOperacion({ low: 25, high: 50 }), { ambar: 250, verde: 500, ocupacionAmbar: 25, ocupacionRojo: 75 });
  const servidorActual = { umbralSemaforoAmbar: 250, umbralSemaforoVerde: 500, umbralOcupacionAmbar: 25, umbralOcupacionRojo: 75 };
  assert.equal(semaforoAplicado(servidorActual, { low: 25, high: 50 }), true);
  assert.equal(semaforoAplicado(servidorActual, { low: 30, high: 50 }), false);
  assert.equal(semaforoAplicado({ ...servidorActual, umbralOcupacionAmbar: 50 }, { low: 25, high: 50 }), false);
  assert.equal(semaforoAplicado(null, { low: 25, high: 50 }), false);
});

test("cuandoRige: con la operación en curso, bloqueos y mantenimiento rigen en vivo y lo demás desde la próxima", () => {
  const { cuandoRige } = load("src/lib/data/datos.ts");
  assert.equal(cuandoRige("bloqueos/202610.bloqueadas", true), "Ya rige en la operación en curso.");
  assert.equal(cuandoRige("mantenimiento/2026/mant.preventivo.10.11", true), "Ya rige en la operación en curso.");
  assert.match(cuandoRige("flota.txt", true), /próxima operación/);
  assert.match(cuandoRige("ventas/ventas.202610.txt", true), /próxima operación/);
  assert.equal(cuandoRige("bloqueos/202610.bloqueadas", false), "Rige desde la siguiente corrida.");
});
