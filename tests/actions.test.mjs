import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Ejecuta los módulos reales con un cliente HTTP sustituible y un store nuevo
// por prueba. Usa TypeScript, ya instalado, sin otro framework de pruebas.
function modules() {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: file,
    });
    const requireLocal = (name) => load(
      (name.startsWith("@/") ? resolve(root, "src", name.slice(2)) : resolve(dirname(file), name)) + ".ts",
    );
    new Function("require", "exports", outputText)(requireLocal, exports);
    return exports;
  }
  const api = load(resolve(root, "src/lib/backend/api.ts"));
  const store = load(resolve(root, "src/lib/data/store.ts"));
  const operacion = load(resolve(root, "src/lib/data/operacion.ts"));
  const actions = load(resolve(root, "src/lib/data/actions.ts"));
  const adapters = load(resolve(root, "src/lib/data/adapters.ts"));
  const documento = load(resolve(root, "src/lib/documento.ts"));
  const clientes = load(resolve(root, "src/lib/data/clientes.ts"));
  operacion.ESPERA_COMANDO.intervaloMs = 1;
  return { api, store, operacion, actions, adapters, documento, clientes, load };
}

const input = {
  startDate: "2026-09-01",
  trafficLight: { redTo: 250, amberTo: 500, amberFrom: 250, greenFrom: 500 },
};

function fakeApi(api) {
  const calls = { start: 0, cancel: 0, parameters: 0 };
  api.cambiarSemaforo = async () => { calls.parameters++; return {}; };
  api.cancelarCorrida = async () => { calls.cancel++; return {}; };
  api.arrancarCorrida = async () => {
    calls.start++;
    return { id: "corrida-compartida", estado: "EN_CURSO", tipo: "SIMULACION_5D" };
  };
  return calls;
}

test("iniciar respeta la corrida conocida sin cancelarla ni cambiar sus parámetros", async () => {
  const { api, store } = modules();
  const calls = fakeApi(api);
  assert.equal((await store.arrancar("5d", input)).ok, true);
  assert.equal((await store.arrancar("colapso", input)).ok, false);
  assert.deepEqual(calls, { start: 1, cancel: 0, parameters: 1 });
  assert.equal(store.getSnapshot().estado.idActual, "corrida-compartida");
});

test("un 409 de otra sesión se informa sin cancelar ni reintentar el arranque", async () => {
  const { api, store } = modules();
  const calls = fakeApi(api);
  api.arrancarCorrida = async () => {
    calls.start++;
    throw new api.ErrorServicio(409, "Ya hay una simulación en curso", "ESTADO");
  };
  api.obtenerSalud = async () => ({ corridaActiva: "corrida-ajena" });
  const result = await store.arrancar("5d", input);
  assert.equal(result.ok, false);
  assert.equal(result.message, "Ya hay una simulación en curso");
  assert.equal(calls.start, 1);
  assert.equal(calls.cancel, 0);
});

test("la cancelación explícita sigue disponible", async () => {
  const { api, store } = modules();
  const calls = fakeApi(api);
  await store.arrancar("5d", input);
  api.cancelarCorrida = async (id) => {
    calls.cancel++;
    return { id, estado: "CANCELADA", tipo: "SIMULACION_5D" };
  };
  assert.equal((await store.cancelar()).ok, true);
  assert.equal(calls.cancel, 1);
  assert.equal(store.getSnapshot().estado.corrida.estado, "CANCELADA");
  assert.equal((await store.arrancar("5d", input)).ok, true);
});

// ---- Operación diaria ----------------------------------------------------------

function vista(revision, extra = {}) {
  return {
    contextoId: "op-1", revision, estado: "EN_CURSO", zonaHoraria: "America/Lima",
    horaServidor: "2026-10-28T15:00:00Z", fechaHoraOperativa: "2026-10-28T10:00",
    configuracion: { zonaHoraria: "America/Lima", saltoMinutos: 30, algoritmo: "ALNS", semilla: 20262, presupuestoPlanificacionMs: 2000 },
    instantanea: { unidades: [], almacenes: [], bloqueosVigentes: [], metricas: {} },
    parametros: { umbralSemaforoAmbar: 250, umbralSemaforoVerde: 500 },
    pedidos: [], incidentes: [], avisos: [], calculando: false, planesDescartados: 0, error: null,
    ...extra,
  };
}

const pedido = {
  clientCode: "c123", clientName: "Ana Perez", clientPhone: "999111222", address: "Calle Uno",
  destination: { x: 28, y: 14 }, packages: 2, priority: "P2",
};

async function operacionIniciada() {
  const m = modules();
  m.api.iniciarOperacion = async () => vista(1);
  m.api.detalleOperacion = async () => vista(2);
  assert.equal((await m.actions.startOperation()).ok, true);
  return m;
}

test("sin operación iniciada no se envían comandos", async () => {
  const { api, actions } = modules();
  let llamadas = 0;
  api.altaPedidoOperacion = async () => { llamadas++; };
  const result = await actions.registerOrder(pedido);
  assert.equal(result.ok, false);
  assert.match(result.message, /No hay una operación diaria en curso/);
  assert.equal(llamadas, 0);
});

test("el alta envía el contrato operativo y espera a que el comando se aplique", async () => {
  const { api, actions } = await operacionIniciada();
  let cuerpo, ruta, consultas = 0;
  api.altaPedidoOperacion = async (id, s) => {
    ruta = id;
    cuerpo = s;
    return { comandoId: s.solicitudId, estado: "ACEPTADO", pedidoId: null, error: null };
  };
  api.comandoOperacion = async (id, comandoId) => {
    consultas++;
    return consultas < 2
      ? { comandoId, estado: "ACEPTADO", pedidoId: null, error: null }
      : { comandoId, estado: "APLICADO", pedidoId: 7, error: null };
  };
  const result = await actions.registerOrder(pedido);
  assert.deepEqual(result, { ok: true, data: { orderId: "7" } });
  assert.equal(ruta, "op-1");
  assert.equal(consultas, 2);
  const { solicitudId, ...resto } = cuerpo;
  assert.ok(solicitudId.length > 0);
  assert.deepEqual(resto, {
    codigoCliente: "c123", nombreCliente: "Ana Perez", telefonoCliente: "999111222", direccion: "Calle Uno",
    x: 28, y: 14, cantidad: 2, prioridad: "PRIORITARIO_2",
  });
});

test("un comando rechazado devuelve el motivo del servidor", async () => {
  const { api, actions } = await operacionIniciada();
  api.averiaOperacion = async (_id, s) => ({ comandoId: s.solicitudId, estado: "ACEPTADO" });
  api.comandoOperacion = async (_id, comandoId) => ({ comandoId, estado: "RECHAZADO", error: "La unidad ya esta deshabilitada" });
  const result = await actions.registerOperationBreakdown({ plate: "TA01", type: "T2" });
  assert.deepEqual(result, { ok: false, message: "Ese vehículo ya está fuera de servicio (averiado o en mantenimiento). Elige otro." });
});

test("el semáforo se guarda en los parámetros de la operación, no en los globales", async () => {
  const { api, actions } = await operacionIniciada();
  let cuerpo, globales = 0;
  api.cambiarSemaforo = async () => { globales++; };
  api.parametrosOperacion = async (_id, s) => { cuerpo = s; return { comandoId: s.solicitudId, estado: "APLICADO" }; };
  const result = await actions.saveOperationBands({ low: 30, high: 60 });
  assert.equal(result.ok, true);
  assert.equal(cuerpo.ambar, 300);
  assert.equal(cuerpo.verde, 600);
  assert.equal(cuerpo.ocupacionAmbar, 25);
  assert.equal(cuerpo.ocupacionRojo, 75);
  assert.equal(globales, 0);
});

test("se descartan las vistas con revisión igual o anterior y se adopta otro contexto", async () => {
  const { operacion } = modules();
  operacion.aplicar(vista(5));
  operacion.aplicar(vista(4, { calculando: true }));
  operacion.aplicar(vista(5, { calculando: true }));
  assert.equal(operacion.getSnapshot().vista.calculando, false);
  operacion.aplicar(vista(6, { calculando: true }));
  assert.equal(operacion.getSnapshot().vista.revision, 6);
  // Una respuesta tardía de otro contexto no reemplaza al seguido; /actual sí.
  operacion.aplicar(vista(1, { contextoId: "op-2" }));
  assert.equal(operacion.getSnapshot().vista.contextoId, "op-1");
  operacion.aplicar(vista(1, { contextoId: "op-2" }), true);
  assert.equal(operacion.getSnapshot().vista.contextoId, "op-2");
});

test("un 404 en /actual deja la pantalla sin operación", async () => {
  const { api, operacion } = modules();
  api.operacionActual = async () => { throw new api.ErrorServicio(404, "No hay ninguna operacion registrada"); };
  await operacion.sincronizar();
  assert.equal(operacion.getSnapshot().cargado, true);
  assert.equal(operacion.getSnapshot().vista, null);
});

test("un inicio en conflicto (409) se informa sin adoptar nada", async () => {
  const { api, actions, operacion } = modules();
  api.iniciarOperacion = async () => { throw new api.ErrorServicio(409, "Hay una simulacion en curso"); };
  const result = await actions.startOperation();
  assert.deepEqual(result, { ok: false, message: "Hay una simulacion en curso" });
  assert.equal(operacion.getSnapshot().vista, null);
});

test("detener solo actúa sobre la operación confirmada", async () => {
  const { api, actions } = await operacionIniciada();
  let detenidas = 0;
  api.detenerOperacion = async (id) => { detenidas++; return vista(9, { contextoId: id, estado: "DETENIDA" }); };
  assert.equal((await actions.stopOperation("otra")).ok, false);
  assert.equal(detenidas, 0);
  assert.equal((await actions.stopOperation("op-1")).ok, true);
  assert.equal(detenidas, 1);
});

test("el estado del pedido operativo y su holgura se traducen al dominio", () => {
  const { adapters } = modules();
  const base = {
    id: 3, codigoCliente: "c", nombreCliente: "n", telefonoCliente: "t", direccion: "d", x: 1, y: 2,
    cantidad: 4, pendiente: 4, prioridad: "PRIORITARIO_1", incumplido: false,
    registro: "2026-10-28T09:00", limite: "2026-10-28T13:00", transiciones: [],
  };
  const order = (estado, vehicles = []) => adapters.pedidoOperacionToOrder({ ...base, estado }, vehicles, "2026-10-28T10:30");
  assert.equal(order("REGISTRADO").status, "por_asignar");
  assert.equal(order("PLANIFICADO").status, "en_almacen");
  assert.equal(order("EN_TRANSITO").status, "en_ruta");
  assert.equal(order("ENTREGADO").status, "entregado");
  const carrier = { plate: "TA01", orders: [{ orderId: "3" }] };
  assert.equal(order("EN_REPLANIFICACION", [carrier]).vehiclePlate, "TA01");
  assert.equal(order("REGISTRADO").priority, "P1");
  assert.equal(order("REGISTRADO").minutesLeft, 150);
  assert.equal(adapters.minutosEntre("2026-10-31T23:30", "2026-11-01T00:15:30"), 45);
  assert.equal(adapters.pedidoActivo({ ...base, estado: "CANCELADO" }), false);
});

test("solo la carga actual (viaje 0) marca un pedido de la simulación como en ruta", () => {
  const { adapters } = modules();
  const unidad = (codigo, viaje) => adapters.vistaUnidadToVehicle({
    codigo, tipo: "AUTO", estado: "EN_RUTA", x: 0, y: 0, cargaABordo: 5, capacidad: 24,
    caminoRecorrido: [], caminoPendiente: [], destinoX: -1, destinoY: -1, minutosHastaDestino: 0,
    pedidosABordo: [{ idPedido: 7, enLaUnidad: 5, totalDelPedido: 10, viaje }], tipoAveria: 0,
  });
  const fila = { id: 7, cliente: "c", paquetes: 10, pendientes: 10, x: 1, y: 2, plazoHoras: 4,
    registro: "2026-01-01T00:00:00", limite: "2026-01-01T04:00:00", holguraMinutos: 60, entregado: false, semaforo: "VERDE" };
  assert.equal(unidad("TA01", 2).orders[0].trip, 2);
  const despues = adapters.filaPedidoToOrder(fila, [unidad("TA01", 1)]);
  assert.equal(despues.status, "en_almacen", "espera una recarga: todavía no va a bordo");
  assert.equal(despues.vehiclePlate, "TA01", "pero ya tiene vehículo asignado");
  const partido = adapters.filaPedidoToOrder(fila, [unidad("TA01", 1), unidad("TA02", 0)]);
  assert.equal(partido.status, "en_ruta");
  assert.equal(partido.vehiclePlate, "TA02", "se informa el vehículo que lo lleva a bordo");
});

test("se adopta la corrida activa que reporta el servidor aunque la haya iniciado otra sesión", async () => {
  const { api, store } = modules();
  api.obtenerSalud = async () => ({ corridaActiva: "corrida-ajena" });
  await store.sincronizarActiva();
  assert.equal(store.getSnapshot().estado.idActual, "corrida-ajena");
});

test("una corrida terminada y descartada no se vuelve a adoptar", async () => {
  const { api, store } = modules();
  fakeApi(api);
  await store.arrancar("5d", input);
  store.olvidarCorrida();
  api.obtenerSalud = async () => ({ corridaActiva: "corrida-compartida" });
  await store.sincronizarActiva();
  assert.equal(store.getSnapshot().estado.idActual, null);
  api.obtenerSalud = async () => ({ corridaActiva: "corrida-nueva" });
  await store.sincronizarActiva();
  assert.equal(store.getSnapshot().estado.idActual, "corrida-nueva");
});

test("detener no cancela una corrida distinta a la que se confirmó", async () => {
  const { api, store } = modules();
  const calls = fakeApi(api);
  await store.arrancar("5d", input);
  assert.equal((await store.cancelar("otra-corrida")).ok, false);
  assert.equal(calls.cancel, 0);
  assert.equal((await store.cancelar("corrida-compartida")).ok, true);
  assert.equal(calls.cancel, 1);
});

const fleet = (autoSpeed, autoQuantity, autoCapacity = 24) => ({
  auto: { quantity: autoQuantity, speed: autoSpeed, capacity: autoCapacity },
  moto: { quantity: 15, speed: 25, capacity: 8 },
  bicicleta: { quantity: 12, speed: 12, capacity: 4 },
});

test("la flota solo envía las velocidades que cambiaron", async () => {
  const { api, store } = modules();
  const sent = [];
  api.cambiarVelocidad = async (tipo, kmPorHora) => { sent.push([tipo, kmPorHora]); return { version: 2 }; };
  api.cambiarFlota = async () => { throw new Error("no debe llamarse sin cambio de cantidad"); };
  assert.equal((await store.guardarFlota(fleet(35.5, 10), fleet(40, 10))).ok, true);
  assert.deepEqual(sent, [["AUTO", 35.5]]);
});

test("sin endpoint de cantidad se informa el guardado parcial sin anunciar éxito", async () => {
  const { api, store } = modules();
  let body;
  api.cambiarVelocidad = async () => ({ version: 2 });
  api.cambiarFlota = async (s) => { body = s; throw new api.ErrorServicio(404, "No static resource"); };
  const result = await store.guardarFlota(fleet(35, 20), fleet(40, 10));
  assert.equal(result.ok, false);
  assert.match(result.message, /Guardamos las velocidades, pero no la cantidad ni la capacidad: el cambio de cantidad aún no está disponible/);
  assert.deepEqual(body.unidades.AUTO, { cantidad: 20, kmPorHora: 35, capacidad: 24 });
  assert.equal(store.getSnapshot().cantidadesFlota, null);
});

test("un cambio solo de capacidad se envía con PUT /parametros/flota", async () => {
  const { api, store } = modules();
  let body;
  api.cambiarVelocidad = async () => { throw new Error("no debe cambiar velocidades"); };
  api.cambiarFlota = async (s) => { body = s; return { version: 3, cantidades: { AUTO: 10, MOTO: 15, BICICLETA: 12 } }; };
  assert.equal((await store.guardarFlota(fleet(40, 10, 30), fleet(40, 10))).ok, true);
  assert.deepEqual(body.unidades.AUTO, { cantidad: 10, kmPorHora: 40, capacidad: 30 });
  assert.deepEqual(body.unidades.MOTO, { cantidad: 15, kmPorHora: 25, capacidad: 8 });
});

// ---- Clientes --------------------------------------------------------------------

const persona = {
  kind: "persona", document: "45678912", name: "Ana Perez", phone: "999111222",
  address: "Calle Uno 123", location: { x: 28, y: 14 },
};

test("DNI y RUC se validan como en el backend, incluido el dígito verificador", () => {
  const { documento } = modules();
  assert.equal(documento.kindForDocument("45678912"), "persona");
  assert.equal(documento.kindForDocument("20600000005"), "empresa");
  assert.equal(documento.kindForDocument("4567891"), null);
  assert.equal(documento.documentError("persona", "45678912"), undefined);
  assert.match(documento.documentError("persona", "4567891"), /8 dígitos/);
  assert.equal(documento.documentError("empresa", "20600000005"), undefined);
  assert.equal(documento.documentError("empresa", "10456789019"), undefined);
  assert.match(documento.documentError("empresa", "20600000006"), /no es válido/);
  assert.match(documento.documentError("empresa", "30600000005"), /10 o 20/);
  assert.match(documento.documentError("empresa", "456789"), /11 dígitos/);
});

test("registrar un cliente envía el contrato del backend y lo incorpora a la lista", async () => {
  const { api, actions, clientes } = modules();
  let cuerpo;
  api.registrarCliente = async (s) => { cuerpo = s; return { ...s, registrado: "t", actualizado: "t" }; };
  const result = await actions.registerClient({ ...persona, contact: "no aplica a personas" });
  assert.equal(result.ok, true);
  assert.deepEqual(cuerpo, {
    tipo: "PERSONA", documento: "45678912", nombre: "Ana Perez", telefono: "999111222",
    contacto: null, direccion: "Calle Uno 123", x: 28, y: 14,
  });
  assert.deepEqual(clientes.getSnapshot().clientes.map((c) => c.document), ["45678912"]);
});

test("buscar distingue un cliente no registrado de un backend sin la ruta", async () => {
  const { api, actions } = modules();
  api.buscarCliente = async () => { throw new api.ErrorServicio(404, "No hay ningun cliente", "RECURSO_NO_ENCONTRADO"); };
  assert.deepEqual(await actions.findClient("12345678"), { ok: true, data: null });
  api.buscarCliente = async () => { throw new api.ErrorServicio(404, "No existe el extremo", "RUTA_NO_ENCONTRADA"); };
  assert.equal((await actions.findClient("12345678")).ok, false);
  api.buscarCliente = async () => ({
    tipo: "EMPRESA", documento: "20600000005", nombre: "Comercial Andina SAC", telefono: "014567890",
    contacto: "Luis Rojas", direccion: "Av. Industrial 450", x: 60, y: 40, registrado: "t", actualizado: "t",
  });
  const encontrado = await actions.findClient("20600000005");
  assert.deepEqual(encontrado.data, {
    kind: "empresa", document: "20600000005", name: "Comercial Andina SAC", phone: "014567890",
    contact: "Luis Rojas", address: "Av. Industrial 450", location: { x: 60, y: 40 },
  });
});

test("un conflicto al registrar se informa con el mensaje del servidor", async () => {
  const { api, actions, clientes } = modules();
  api.registrarCliente = async () => { throw new api.ErrorServicio(409, "Ya existe un cliente con el documento 45678912"); };
  assert.deepEqual(await actions.registerClient(persona), { ok: false, message: "Ya existe un cliente con el documento 45678912" });
  assert.equal(clientes.getSnapshot().clientes.length, 0);
});

test("iniciar con configuración ampliada: envía fecha y hora en `inicio` y la recuerda por corrida", async () => {
  const { api, store, actions } = modules();
  let body = null;
  api.cambiarSemaforo = async () => ({});
  api.arrancarCorrida = async (b) => { body = b; return { id: "c-1", estado: "EN_CURSO", tipo: "SIMULACION_5D" }; };
  const averias = [];
  api.cambiarAverias = async (s) => { averias.push(s); return {}; };
  const settings = { startTime: "08:30", breakdownDurations: { T1: 2, T2: 4, T2Shifts: 1, T3OnSite: 4, T3: 2 }, vehicleOccupancy: {}, warehouseFill: { low: 25, high: 50 } };
  const fleet = { auto: { quantity: 10, speed: 40 }, moto: { quantity: 15, speed: 25 }, bicicleta: { quantity: 12, speed: 12 } };
  assert.equal((await actions.startSimulation({ mode: "5d", ...input, settings, fleet })).ok, true);
  assert.equal(averias.length, 3);
  assert.equal(body.inicio, "2026-09-01T08:30");
  assert.equal(body.primerDia, "2026-09-01");
  assert.deepEqual(store.getSnapshot().ajustesCorrida, { runId: "c-1", settings, fleet });
});

test("si el servidor rechaza las averías, la simulación no se inicia", async () => {
  const { api, actions } = modules();
  const calls = fakeApi(api);
  api.cambiarAverias = async () => { throw new api.ErrorServicio(400, "minutosEnElLugar no puede pasar de 480"); };
  const settings = { startTime: "", breakdownDurations: { T1: 2, T2: 9, T2Shifts: 1, T3OnSite: 4, T3: 2 }, vehicleOccupancy: {}, warehouseFill: { low: 25, high: 50 } };
  assert.deepEqual(await actions.startSimulation({ mode: "5d", ...input, settings }), { ok: false, message: "minutosEnElLugar no puede pasar de 480" });
  assert.equal(calls.start, 0);
});

function modulosDatos() {
  const m = modules();
  return { ...m, datos: m.load(resolve(root, "src/lib/data/datos.ts")) };
}

test("mundo: al leerlo o guardarlo actualiza la retícula y los almacenes en reposo", async () => {
  const { api, load, store, operacion } = modules();
  const mundo = load(resolve(root, "src/lib/data/mundo.ts"));
  const { GRID } = load(resolve(root, "src/lib/constants.ts"));
  const vista = (largoKm, anchoKm) => ({ version: 1, mapa: { largoKm, anchoKm }, almacenes: [], ejecucionActiva: null });
  api.obtenerMundo = async () => vista(90, 60);
  await mundo.cargarMundo();
  assert.deepEqual([GRID.width, GRID.height], [90, 60]);
  api.cambiarMundo = async () => vista(100, 80);
  api.obtenerAlmacenes = async () => [{ id: 1, x: 80, y: 55 }];
  assert.equal((await mundo.guardarMundo({ mapa: { largoKm: 100, anchoKm: 80 }, almacenes: [] })).ok, true);
  assert.deepEqual([GRID.width, GRID.height], [100, 80]);
  assert.equal(store.getSnapshot().almacenes[0].x, 80);
  assert.equal(operacion.getSnapshot().almacenes[0].x, 80);
  GRID.width = 70;
  GRID.height = 50;
});

test("mundo: con una corrida activa muestra el rechazo del servidor y no cambia la retícula", async () => {
  const { api, load } = modules();
  const mundo = load(resolve(root, "src/lib/data/mundo.ts"));
  const { GRID } = load(resolve(root, "src/lib/constants.ts"));
  api.cambiarMundo = async () => { throw new api.ErrorServicio(409, "Ya hay una ejecucion activa de simulacion"); };
  assert.deepEqual(await mundo.guardarMundo({ mapa: { largoKm: 10, anchoKm: 10 }, almacenes: [] }), { ok: false, message: "Ya hay una ejecucion activa de simulacion" });
  assert.deepEqual([GRID.width, GRID.height], [70, 50]);
});

test("datos: informa los registros validados y si reemplazó un archivo", async () => {
  const { api, datos } = modulosDatos();
  let mes;
  api.subirBloqueos = async (_, m) => { mes = m; return { ruta: "bloqueos/bloqueo.2609.txt", registros: 12, reemplazado: true }; };
  const r = await datos.subirArchivo("bloqueos", {}, "2026-09");
  assert.equal(r.ok, true);
  assert.equal(mes, "2026-09");
  assert.equal(datos.resumenGuardado(r.data), "12 registros validados en bloqueos/bloqueo.2609.txt (reemplazó al archivo anterior).");
  assert.equal(datos.resumenGuardado({ ruta: "flota.txt", registros: 1, reemplazado: false }), "1 registro validado en flota.txt.");
});

test("datos: muestra el error del servidor y al subir la flota relee los parámetros", async () => {
  const { api, datos, store } = modulosDatos();
  api.subirMantenimiento = async () => { throw new api.ErrorServicio(400, "El plan de mantenimiento debe llamarse mant.preventivo.m1.m2"); };
  assert.deepEqual(await datos.subirArchivo("mantenimiento", {}), { ok: false, message: "El plan de mantenimiento debe llamarse mant.preventivo.m1.m2" });
  api.subirFlota = async () => ({ ruta: "flota.txt", registros: 3, reemplazado: true });
  api.obtenerParametros = async () => ({ version: 7 });
  assert.equal((await datos.subirArchivo("flota", {})).ok, true);
  assert.equal(store.getSnapshot().parametros.version, 7);
});

test("datos: un bloqueo manual informa cada archivo o el error del servidor", async () => {
  const { api, datos } = modulosDatos();
  let cuerpo;
  api.registrarBloqueo = async (s) => { cuerpo = s; return [{ ruta: "bloqueos/bloqueo.2609.txt" }, { ruta: "bloqueos/bloqueo.2610.txt" }]; };
  const s = { nodos: [{ x: 1, y: 1 }, { x: 2, y: 1 }], inicio: "2026-09-30T22:00", fin: "2026-10-01T02:00" };
  const r = await datos.registrarBloqueo(s);
  assert.deepEqual(cuerpo, s);
  assert.equal(datos.resumenBloqueo(r.data), "Bloqueo guardado en bloqueos/bloqueo.2609.txt y bloqueos/bloqueo.2610.txt. Rige desde la siguiente corrida.");
  api.registrarBloqueo = async () => { throw new api.ErrorServicio(400, "el tramo es diagonal"); };
  assert.deepEqual(await datos.registrarBloqueo(s), { ok: false, message: "el tramo es diagonal" });
});

test("datos: el mes es opcional y debe ser AAAA-MM", () => {
  const { datos } = modulosDatos();
  assert.equal(datos.mesValido(""), true);
  assert.equal(datos.mesValido("2026-09"), true);
  assert.equal(datos.mesValido("2026-13"), false);
  assert.equal(datos.mesValido("09/2026"), false);
});

test("relojes de la operación: simulado y real por separado, en la zona de la operación y al minuto", () => {
  const { adapters } = modules();
  const clock = adapters.vistaOperacionToClock({
    zonaHoraria: "America/Lima",
    horaServidor: "2026-11-05T21:40:30Z",
    fechaHoraOperativa: "2026-11-05T16:35:59",
    fechaHoraInicio: "2026-11-05T14:00:10",
    minutosTranscurridos: 160,
  });
  assert.equal(clock.simElapsedMinutes, 155);
  assert.equal(clock.realElapsedMinutes, 160);
  assert.deepEqual([clock.now.getFullYear(), clock.now.getMonth(), clock.now.getDate(), clock.now.getHours(), clock.now.getMinutes()], [2026, 10, 5, 16, 40]);
  assert.deepEqual([clock.simTime.getHours(), clock.simTime.getMinutes()], [16, 35]);
});

test("el reloj mide lo transcurrido desde el arranque, no desde las 00:00", () => {
  const { adapters } = modules();
  const foto = { fechaHoraSimulada: "2026-09-02T11:00:00", minutoSimulado: 660, milisegundosReales: 2000, metricas: { pedidosEntregados: 0 } };
  assert.equal(adapters.instantaneaToClock(foto, 630).elapsedMinutes, 30);
  assert.equal(adapters.instantaneaToClock(foto).elapsedMinutes, 660);
});

test("iniciar sin configuración ampliada conserva el comportamiento anterior", async () => {
  const { api, store, actions } = modules();
  let body = null;
  api.cambiarSemaforo = async () => ({});
  api.arrancarCorrida = async (b) => { body = b; return { id: "c-2", estado: "EN_CURSO", tipo: "SIMULACION_5D" }; };
  assert.equal((await actions.startSimulation({ mode: "5d", ...input })).ok, true);
  assert.deepEqual(body, { tipo: "SIMULACION_5D", primerDia: "2026-09-01", ultimoDia: "2026-09-05" });
  assert.equal(store.getSnapshot().ajustesCorrida, null);
});

test("la velocidad de la simulación y la pausa van al servidor; si falla, la pausa local se deshace", async () => {
  const { api, store, actions } = modules();
  fakeApi(api);
  assert.equal((await store.arrancar("5d", input)).ok, true);
  const cuerpos = [];
  api.ritmoCorrida = async (id, s) => {
    cuerpos.push(s);
    return { id, estado: "EN_CURSO", tipo: "SIMULACION_5D", multiplicador: s.maximo ? null : s.multiplicador ?? 1, pausada: !!s.pausada };
  };
  assert.deepEqual(await actions.setSimulationPace({ multiplier: 10 }), { ok: true });
  assert.deepEqual(await actions.setSimulationPace({ multiplier: null }), { ok: true });
  assert.deepEqual(await actions.setSimulationPace({ paused: true }), { ok: true });
  assert.deepEqual(cuerpos, [{ multiplicador: 10 }, { maximo: true }, { pausada: true }]);
  assert.equal(store.getSnapshot().estado.corrida.pausada, true);

  api.ritmoCorrida = async () => { throw new api.ErrorServicio(409, "La corrida ya termino"); };
  const r = await actions.setSimulationPace({ paused: false });
  assert.deepEqual(r, { ok: false, message: "La corrida ya termino" });
  assert.equal(store.getSnapshot().reproduccion.pausada, true, "el mapa vuelve a quedar en pausa, como en el servidor");
});
