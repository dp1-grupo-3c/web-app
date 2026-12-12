import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Carga múltiple de archivos de datos (lib/data/datos.ts) con el cliente HTTP sustituido.
// datos.ts y la prueba comparten la misma instancia de api.ts (una caché por prueba).
function modulos() {
  const cache = new Map();
  function req(file) {
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: file,
    });
    const requireLocal = (name) => req(
      (name.startsWith("@/") ? resolve(root, "src", name.slice(2)) : resolve(dirname(file), name)) + ".ts",
    );
    new Function("require", "exports", outputText)(requireLocal, exports);
    return exports;
  }
  const api = req(resolve(root, "src/lib/backend/api.ts"));
  const datos = req(resolve(root, "src/lib/data/datos.ts"));
  return { datos, api };
}

const archivo = (name) => ({ name, size: 10 });

test("el tipo de cada archivo sale de su nombre, con los nombres que acepta el servidor", () => {
  const { datos } = modulos();
  assert.equal(datos.tipoPorNombre("ventas.202609.txt"), "ventas");
  assert.equal(datos.tipoPorNombre("ventas202609"), "ventas");
  assert.equal(datos.tipoPorNombre("bloqueo.2609.txt"), "bloqueos");
  assert.equal(datos.tipoPorNombre("202609.bloqueadas"), "bloqueos");
  assert.equal(datos.tipoPorNombre("mant.preventivo.09.10"), "mantenimiento");
  assert.equal(datos.tipoPorNombre("FLOTA.TXT"), "flota");
  assert.equal(datos.tipoPorNombre("notas.txt"), null);
});

test("sube cada archivo por separado, en orden, y un fallo no detiene a los demás", async () => {
  const { datos, api } = modulos();
  const llamadas = [];
  api.subirBloqueos = async (a, mes) => {
    llamadas.push(["bloqueos", a.name, mes]);
    if (a.name === "bloqueo.2613.txt") throw new api.ErrorServicio(400, "El mes 13 no existe");
    return { ruta: `bloqueos/${a.name}`, registros: 5, reemplazado: a.name === "bloqueo.2601.txt" };
  };
  api.subirVentas = async (a, mes) => { llamadas.push(["ventas", a.name, mes]); return { ruta: `ventas/${a.name}`, registros: 3, reemplazado: false }; };
  const avance = [];
  const r = await datos.subirVarios(
    [archivo("bloqueo.2601.txt"), archivo("bloqueo.2613.txt"), archivo("ventas.202601.txt"), archivo("leeme.md")],
    "auto", "2026-05", (hechos, total) => avance.push(`${hechos}/${total}`));

  assert.deepEqual(llamadas, [
    ["bloqueos", "bloqueo.2601.txt", undefined],
    ["bloqueos", "bloqueo.2613.txt", undefined],
    ["ventas", "ventas.202601.txt", undefined],
  ], "con varios archivos el mes no se envía: cada nombre indica el suyo");
  assert.deepEqual(r.map((x) => [x.archivo, x.ok]), [
    ["bloqueo.2601.txt", true], ["bloqueo.2613.txt", false], ["ventas.202601.txt", true], ["leeme.md", false],
  ]);
  assert.equal(r[0].data.reemplazado, true, "el servidor informa que reemplazó al archivo del mismo mes");
  assert.match(r[1].message, /mes 13/);
  assert.match(r[3].message, /No se reconoce el tipo/);
  assert.deepEqual(avance, ["0/4", "1/4", "2/4", "3/4", "4/4"]);
});

test("un tipo elegido se aplica a todos los archivos y el mes solo a un archivo suelto", async () => {
  const { datos, api } = modulos();
  const meses = [];
  api.subirVentas = async (a, mes) => { meses.push(mes); return { ruta: "ventas/x", registros: 1, reemplazado: false }; };
  await datos.subirVarios([archivo("enero.txt")], "ventas", "2026-01");
  await datos.subirVarios([archivo("a.txt"), archivo("b.txt")], "ventas", "2026-01");
  assert.deepEqual(meses, ["2026-01", undefined, undefined]);
});
