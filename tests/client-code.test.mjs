import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./load.mjs";

const c = load("src/lib/client-code.ts");

test("código libre: acepta los códigos de la prueba y rechaza los inválidos", () => {
  for (const code of ["c9999", "c9982", "C-01", "12345678", " c9999 "]) assert.equal(c.clientCodeError(code), null, code);
  assert.match(c.clientCodeError(""), /Completa/);
  assert.match(c.clientCodeError("   "), /Completa/);
  assert.match(c.clientCodeError("c 9999"), /letras, números y guion/);
  assert.match(c.clientCodeError("c9999,"), /letras, números y guion/);
  assert.match(c.clientCodeError("x".repeat(c.CLIENT_CODE_MAX_LENGTH + 1)), /como máximo/);
  assert.equal(c.clientCodeError("x".repeat(c.CLIENT_CODE_MAX_LENGTH)), null);
});

test("código libre: completa nombre, teléfono y dirección que exige el backend", () => {
  assert.deepEqual(c.freeClientFields(" c9999 ", "", { x: 69, y: 49 }), {
    clientCode: "c9999",
    clientName: "c9999",
    clientPhone: c.FREE_CLIENT_PHONE,
    address: "Nodo (69, 49)",
  });
  assert.equal(c.freeClientFields("c9998", "  Av. Universitaria 1801 ", { x: 1, y: 2 }).address, "Av. Universitaria 1801");
  // Ningún campo obligatorio del backend queda vacío.
  for (const v of Object.values(c.freeClientFields("c1", "", { x: 0, y: 0 }))) assert.ok(v.trim().length > 0);
});

test("modo de cliente: por defecto cliente registrado; se recuerda solo 'codigo'", () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  try {
    assert.equal(c.DEFAULT_CLIENT_MODE, "registrado");
    assert.equal(c.readClientMode(), "registrado");
    c.saveClientMode("codigo");
    assert.equal(c.readClientMode(), "codigo");
    c.saveClientMode("registrado");
    assert.equal(c.readClientMode(), "registrado");
  } finally {
    delete globalThis.localStorage;
  }
  assert.equal(c.readClientMode(), "registrado");
});
