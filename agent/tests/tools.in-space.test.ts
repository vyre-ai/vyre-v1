// A tool that a Personal Space refuses says so where the agent reads it, before a person is asked for anything.
import test from "node:test";
import assert from "node:assert/strict";
import { NOT_HERE, inSpace } from "../src/tools/catalog.ts";
import { generatedCatalog } from "../src/tools/generated-catalog.ts";
import { registry } from "../../generated/registry.ts";

const { catalog } = generatedCatalog();
const says = (personal: boolean, name: string) => inSpace(catalog, () => personal).all.find((t) => t.name === name)?.summary ?? "";

test("in a Personal Space publishing a form says it needs a Team Space, and making a draft does not", () => {
  assert.ok(says(true, "forms_publish").startsWith(NOT_HERE));
  assert.ok(!says(true, "forms_create").includes(NOT_HERE));
});

test("in a Team Space nothing is added", () => {
  assert.deepEqual(inSpace(catalog, () => false).all.map((t) => t.summary), catalog.all.map((t) => t.summary));
});

test("exactly the tools the server refuses there say it, and none disappears", () => {
  const refused = new Set((registry.capabilities as unknown as { name: string; teamOnly?: boolean }[]).filter((c) => c.teamOnly).map((c) => c.name));
  const all = inSpace(catalog, () => true).all;
  assert.equal(all.length, catalog.all.length);
  for (const t of all) assert.equal(t.summary.startsWith(NOT_HERE), refused.has(t.cap), t.name);
});
