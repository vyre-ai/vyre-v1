// The card fingerprint (lib/chrome-card-digest.ts): the same card gives the same fingerprint wherever it is made, and any change of the words a person reads changes it.
import test from "node:test";
import assert from "node:assert/strict";
import { cardDigest } from "../chrome-card-digest.ts";

const card = (over: Record<string, unknown> = {}) => ({
  kind: "send",
  summary: "Mira's press on a.test is about to send 1 request",
  requests: [{ method: "POST", host: "a.test", path: "/cart", other: false }],
  ...over,
});

test("a card's digest follows what a person reads: the kind, the words and every request line, and nothing that is not shown", async () => {
  const base = await cardDigest(card());
  assert.equal(await cardDigest(card({ body: "card=1", agent: { id: "x" }, expires: 5, other: "never shown" })), base, "what is not on the card is not in it");
  assert.equal(await cardDigest(card({ kind: "weird" })), base, "an unknown kind reads as send, as the panel shows it");
  assert.notEqual(await cardDigest(card({ kind: "payment" })), base);
  assert.notEqual(await cardDigest(card({ summary: "Mira's press on a.test is about to send 2 requests" })), base);
  assert.notEqual(await cardDigest(card({ requests: [...card().requests, { method: "PUT", host: "b.test", path: "/x", other: true }] })), base, "one more request");
  assert.notEqual(await cardDigest(card({ requests: [{ method: "POST", host: "a.test", path: "/other", other: false }] })), base, "another path");
  assert.notEqual(await cardDigest(card({ requests: [{ method: "POST", host: "a.test", path: "/cart", other: true }] })), base, "another site");
  assert.match(base, /^[A-Za-z0-9_-]{43}$/);
});
