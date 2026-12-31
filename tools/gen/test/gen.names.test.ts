// Generated validators are named from their own contract, so a change to one contract changes only that module file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRegistry } from "../src/build.ts";
import { compileValidators } from "../src/compile.ts";
import { loaded } from "./fixture.ts";

const registry = () => buildRegistry(loaded());
const changed = (a: Map<string, string>, b: Map<string, string>) => [...b].filter(([p, text]) => a.get(p) !== text).map(([p]) => p);

test("a new field with a new kind of value changes only its own module file", () => {
  const before = compileValidators(registry());
  const reg = registry();
  const cap = reg.capabilities.find((c) => c.name === "alpha.create")!;
  cap.input = { ...cap.input, properties: { aaaNew: { type: "string", maxLength: 37 }, extra: { type: "object", properties: { n: { type: "integer", minimum: 3 } } }, ...cap.input.properties } };
  assert.deepEqual(changed(before, compileValidators(reg)), ["validators/alpha.ts"]);
});

test("a new contract at the front of the list changes only its own module file", () => {
  const before = compileValidators(registry());
  const reg = registry();
  const input = { type: "object" as const, properties: { list: { type: "array" as const, items: { type: "string" as const, minLength: 7 } } } };
  reg.capabilities.unshift({ ...reg.capabilities.find((c) => c.name === "alpha.get")!, name: "alpha.aaa", input });
  reg.events.unshift({ ...reg.events[0]!, name: "alpha.aaa_happened", module: "alpha", payload: input });
  assert.deepEqual(changed(before, compileValidators(reg)), ["validators/alpha.ts"]);
});

test("two contracts whose names would generate the same function are refused", () => {
  const reg = registry();
  const cap = reg.capabilities.find((c) => c.name === "alpha.get")!;
  reg.capabilities.push({ ...cap, name: "alpha.a-b" }, { ...cap, name: "alpha.a_b" });
  assert.throws(() => compileValidators(reg), /same generated name/);
});
