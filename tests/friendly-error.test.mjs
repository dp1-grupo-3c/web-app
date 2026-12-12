import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./load.mjs";

const { friendlyError, conTildes } = load("src/lib/friendly-error.ts");

test("sin respuesta del servidor se explica qué revisar", () => {
  assert.match(friendlyError(0), /No pudimos conectar con el servidor/);
});

test("una ejecución en curso se nombra en lenguaje de la pantalla, sin el detalle técnico", () => {
  const texto = friendlyError(409, "CONFLICTO_ESTADO", "Hay una ejecucion activa de simulacion; un bloqueo solo se puede cargar sin simulaciones en curso");
  assert.equal(texto, "Hay una simulación en curso. Espera a que termine o detenla antes de hacer este cambio.");
  assert.equal(friendlyError(409, "CONFLICTO_ESTADO", "Ya hay una ejecucion activa de operaciones diarias"),
    "La operación diaria está en curso. Espera a que termine o detenla antes de iniciar otra.");
});

test("los rechazos frecuentes dicen qué hacer y no muestran rutas del servidor", () => {
  const sinPedidos = friendlyError(400, "SOLICITUD_INVALIDA", "El rango desde 2026-09-01T00:00 a 2026-09-05 no tiene ningun pedido en /srv/data_dp1. Revise el directorio de datos o elija otras fechas.");
  assert.doesNotMatch(sinPedidos, /data_dp1/);
  assert.match(sinPedidos, /Elige otras fechas/);
  assert.match(friendlyError(409, undefined, "La placa no pertenece a la flota operativa"), /Elige un vehículo de la lista/);
  assert.match(friendlyError(413, "ARCHIVO_DEMASIADO_GRANDE", "Maximum upload size exceeded"), /demasiado grande/);
  assert.match(friendlyError(500, "ERROR_INTERNO", "java.lang.NullPointerException"), /error inesperado/);
  assert.doesNotMatch(friendlyError(500, "ERROR_INTERNO", "java.lang.NullPointerException"), /java/);
});

test("los demás mensajes del servidor se conservan con las tildes corregidas", () => {
  assert.equal(friendlyError(400, "SOLICITUD_INVALIDA", "El telefono debe tener de 7 a 15 digitos"), "El teléfono debe tener de 7 a 15 dígitos.");
  assert.equal(conTildes("Falta el tipo de averia del semaforo del almacen"), "Falta el tipo de avería del semáforo del almacén");
  assert.equal(friendlyError(400, "SOLICITUD_INVALIDA", ""), "El servidor rechazó la solicitud.");
});
