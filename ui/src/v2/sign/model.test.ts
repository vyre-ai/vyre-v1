import assert from "node:assert/strict";
import test from "node:test";
import { envelopeOf, sentOf } from "./model.ts";

test("a signer keeps the number a reminder goes by, whatever their place in the list", () => {
  const e = envelopeOf({ envelopeId: "env_1", status: "sent", signers: [{ index: 1, name: "Andrea", status: "sent", order: 1 }, { index: 0, name: "Ilian", status: "sent", order: 2 }] });
  assert.deepEqual(e?.signers.map((s) => [s.name, s.index]), [["Andrea", 1], ["Ilian", 0]]);
});

test("a provider that sends no number falls back to the place in the list", () => {
  const e = envelopeOf({ envelopeId: "env_1", status: "sent", signers: [{ name: "Andrea", status: "sent" }, { name: "Ilian", status: "sent" }] });
  assert.deepEqual(e?.signers.map((s) => s.index), [0, 1]);
});

test("a reminder that was emailed says who got it; one that was not says why", () => {
  const link = { index: 1, name: "Andrea", email: "andrea@example.com", path: "/s/abc" };
  assert.deepEqual(sentOf({ link, emailed: true }, "https://space.example")?.emailed, ["andrea@example.com"]);
  const not = sentOf({ link, emailed: false, notice: "The email could not be sent." }, "https://space.example");
  assert.deepEqual([not?.emailed, not?.notice, not?.links[0]?.url], [[], "The email could not be sent.", "https://space.example/s/abc"]);
});
