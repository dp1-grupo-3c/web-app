import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./load.mjs";

const f = load("src/lib/order-file.ts");

test("archivo de pedidos: formato de ventas con marca de tiempo y plazos del catálogo", () => {
  const { orders, errors } = f.parseOrderFile(
    "﻿# 2da ronda, estudiante 1\r\n01d10h30m:01,49,c9999,70,4\r\n\r\n01d10h30m:02,49,c9998,70,04\n03,49,c9997,90,36\n",
    1000,
  );
  assert.deepEqual(errors, []);
  assert.equal(orders.length, 3);
  assert.deepEqual(orders[0], { line: 2, x: 1, y: 49, clientCode: "c9999", packages: 70, priority: "P1", hours: 4 });
  assert.equal(orders[1].priority, "P1");
  assert.equal(orders[2].priority, "N");
  assert.equal(orders[2].line, 5);
});

test("archivo de pedidos: cada línea inválida se informa con su número y no frena las demás", () => {
  const { orders, errors } = f.parseOrderFile(
    ["71,49,c1,1,4", "1,49,c1,0,4", "1,49,c1,5,5", "1,49,c 1,5,4", "1,49,c1,5", "a,49,c1,5,4", "1,2,c2,3,8"].join("\n"),
    1000,
  );
  assert.deepEqual(errors.map((e) => e.line), [1, 2, 3, 4, 5, 6]);
  assert.match(errors[0].message, /fuera del mapa/);
  assert.match(errors[2].message, /catálogo/);
  assert.deepEqual(orders.map((o) => [o.line, o.priority]), [[7, "P2"]]);
});

test("archivo de pedidos: plazo en horas a prioridad", () => {
  assert.equal(f.priorityForHours(4), "P1");
  assert.equal(f.priorityForHours(8), "P2");
  assert.equal(f.priorityForHours(12), "P3");
  assert.equal(f.priorityForHours(18), "P4");
  assert.equal(f.priorityForHours(36), "N");
  assert.equal(f.priorityForHours(24), null);
});
