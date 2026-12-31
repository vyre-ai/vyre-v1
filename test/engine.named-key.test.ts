// Only what a person typed themselves can name a key.
import test from "node:test";
import assert from "node:assert/strict";
import { lookNamed } from "../modules/engine/handlers/named.ts";

const look = (by: { person?: boolean; event?: Record<string, unknown>; relayed?: boolean }) =>
  lookNamed(async () => ({ items: [{ id: "vit_law", handle: "#Lawkey" }] }), "use #Lawkey", { person: true, event: { typed: true }, relayed: false, ...by }, (e) => assert.fail(e));

test("a typed message names its key", async () => {
  assert.deepEqual((await look({}))?.give.map((k) => k.id), ["vit_law"]);
});

test("a line posted for the person, a pressed button, another`s words or an agent`s name no key", async () => {
  assert.equal(await look({ event: {} }), undefined);
  assert.equal(await look({ event: { typed: true, pressed: true } }), undefined);
  assert.equal(await look({ relayed: true }), undefined);
  assert.equal(await look({ person: false }), undefined);
});
