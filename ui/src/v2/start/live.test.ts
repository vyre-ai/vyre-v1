// The live maps of Start: the surface asks for little, and the sign-in is the app's own.
import test from "node:test";
import assert from "node:assert/strict";
import { maps } from "./live.ts";
import { sample, emptyStart } from "./sample.ts";

test("the AI key goes to the one capability that stores it, by the provider its first letters name; the only other actions are the license's", () => {
  assert.deepEqual(Object.keys(maps.act ?? {}), ["start.license-activate", "start.license-install", "start.ai-key-everyone", "start.ai-key"]);
  const m = maps.act!["start.ai-key"]!;
  assert.equal(m.cap, "providers.add");
  assert.deepEqual(m.input!({ key: "sk-ant-SECRET0123", idempotencyKey: "i1" }), { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-SECRET0123", scope: "mine", idempotencyKey: "i1" });
});

test("no sign-in is mapped: a password, a passkey and GitHub are the app's own screens, which the door hands over to", () => {
  assert.ok(!("start.sign-in" in (maps.act ?? {})));
  assert.ok("start.load" in sample && "start.setup" in sample && "start.device" in sample);
});

test("with nothing answered the first minute has its words and no invented people, history or messages", () => {
  const b = emptyStart();
  assert.deepEqual(b.HIST, []);
  assert.deepEqual(b.MSG, []);
  assert.equal(b.PPL.jordan![0], "you");
  assert.ok(b.EXAMPLES.length > 0);
});
