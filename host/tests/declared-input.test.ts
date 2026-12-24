import test from "node:test";
import assert from "node:assert/strict";
import { declaredOnly, onUndeclared, withoutUndeclared } from "../src/daemon/declared-input.ts";
import type { JsonSchema } from "../../packages/contracts/src/types.ts";

const str: JsonSchema = { type: "string" };
const obj = (properties: Record<string, JsonSchema>, more: JsonSchema = {}): JsonSchema => ({ type: "object", properties, ...more });

test("a call with nothing extra gives null, and the key every call may carry is nothing extra", () => {
  assert.equal(declaredOnly({ a: "x" }, obj({ a: str })), null);
  assert.equal(declaredOnly({ a: "x", idempotencyKey: "k" }, obj({ a: str })), null);
});

test("a field the action does not name is left out, at the top and further in", () => {
  assert.deepEqual(declaredOnly({ a: "x", b: true }, obj({ a: str })), { a: "x" });
  assert.deepEqual(declaredOnly({ p: { a: "x", b: 1 } }, obj({ p: obj({ a: str }) })), { p: { a: "x" } });
  assert.deepEqual(declaredOnly({ l: [{ a: "x", b: 1 }, { a: "y" }] }, obj({ l: { type: "array", items: obj({ a: str }) } })), { l: [{ a: "x" }, { a: "y" }] });
});

test("a name every object has is still a name the action does not have", () => {
  assert.deepEqual(declaredOnly(JSON.parse('{"a":"x","constructor":1,"__proto__":{"b":1}}'), obj({ a: str })), { a: "x" });
});

test("a part that takes any fields is kept whole, and typed free fields are looked into", () => {
  assert.equal(declaredOnly({ v: { any: { thing: 1 } } }, obj({ v: { type: "object" } })), null);
  assert.equal(declaredOnly({ v: { any: 1 } }, obj({ v: obj({}, { additionalProperties: true }) })), null);
  assert.deepEqual(declaredOnly({ v: { any: { a: "x", b: 1 } } }, obj({ v: { type: "object", additionalProperties: obj({ a: str }) } })), { v: { any: { a: "x" } } });
});

test("with several shapes a field counts when one of them names it", () => {
  const s = obj({ v: { anyOf: [obj({ a: str }), obj({ b: str })] } });
  assert.equal(declaredOnly({ v: { b: "x" } }, s), null);
  assert.deepEqual(declaredOnly({ v: { b: "x", c: 1 } }, s), { v: { b: "x" } });
});

test("shared shapes are followed, and one that is not there throws", () => {
  const defs = { s: obj({ a: str }) };
  assert.deepEqual(declaredOnly({ a: "x", b: 1 }, { $ref: "#/$defs/s" }, defs), { a: "x" });
  assert.throws(() => declaredOnly({ a: "x" }, { $ref: "#/$defs/gone" }, defs));
});

test("what was taken off is told by name with its place, never with its value", () => {
  const lost: string[][] = [];
  const s = obj({ a: str, l: { type: "array", items: obj({ a: str }) } });
  assert.deepEqual(withoutUndeclared({ a: "x", b: "secret", l: [{ c: 1 }, { c: 2 }], idempotencyKey: "k" }, s, undefined, (f) => lost.push(f)), { a: "x", l: [{}, {}], idempotencyKey: "k" });
  assert.deepEqual(lost, [["b", "l[].c"]]);
  withoutUndeclared({ a: "x" }, s, undefined, (f) => lost.push(f));
  assert.equal(lost.length, 1);
});

test("in a test an undeclared detail fails the call and names the action and the detail", () => {
  assert.throws(() => onUndeclared(() => assert.fail("not written down"))("demo.move", ["back", "to.file"]), /demo\.move was sent details it does not declare: back, to\.file/);
});

test("in the running product it is written down once, cut short, and the call goes on", () => {
  const log: { cap: string; fields: string[] }[] = [];
  const told = onUndeclared((f) => log.push(f), false);
  told("demo.move", ["back"]);
  told("demo.move", ["back"]);
  told("demo.move", ["x".repeat(500)]);
  assert.deepEqual(log.map((l) => l.fields.join().length), [4, 80]);
  for (let i = 0; i < 3000; i++) told("demo.move", [`f${i}`]);
  assert.equal(log.length, 1000);
});
