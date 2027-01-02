// A card says who asks once: in its title, or in the line under it when the title does not.
import test from "node:test";
import assert from "node:assert/strict";
import { vak } from "./vak.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const line = (title: string, name: string): boolean => JSON.stringify(vak(h("div", null, h("div", { cls: "askby" }, h("i", null)), h("div", null, h("b", null, title))) as VNode, "ag_1", name)).includes(`"cls":"s"`);

test("the name under a card title is dropped when the title has it", () => {
  assert.equal(line("Mira needs the Stripe key", "Mira"), false);
  assert.equal(line("Let Mira run a command?", "Mira Research"), false);
  assert.equal(line("Send this email?", "Mira"), true);
  assert.equal(line("Admiral wants a yes", "Mira"), true);
});
