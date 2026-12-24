// The panel's copy of the card digest must equal the Space's (lib/chrome-card-digest.ts, which decideOwn recomputes). Skips where that file is not on this branch.
import assert from "node:assert/strict";
import test from "node:test";
import { cardDigest } from "./card-digest.ts";

const lib: any = await import("../../../../lib/chrome-card-digest.ts").catch(() => null); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: another branch's file

const cards = [
  { kind: "send", summary: "Mira's press on a.test is about to send 2 requests", requests: [{ method: "POST", host: "a.test", path: "/cart", other: false }, { method: "PUT", host: "b.test", path: "/x", other: true }] },
  { kind: "payment", summary: "Pay $40", requests: [] },
  { kind: "weird", summary: "x".repeat(400), requests: [{ method: "POST", host: "h".repeat(300), path: "/p", other: false }] },
  { kind: "delete", summary: "Delete it" },
];

test("the digest changes with the card's words, kind and every request line", async () => {
  const a = await cardDigest(cards[0]!);
  assert.notEqual(a, await cardDigest({ ...cards[0]!, summary: "other" }));
  assert.notEqual(a, await cardDigest({ ...cards[0]!, kind: "payment" }));
  assert.notEqual(a, await cardDigest({ ...cards[0]!, requests: cards[0]!.requests.slice(0, 1) }));
  assert.equal(a, await cardDigest({ ...cards[0]!, why: "not part of it" } as never));
});

test("it equals the Space's digest for the same card", { skip: !lib && "lib/chrome-card-digest.ts is not on this branch" }, async () => {
  for (const c of cards) assert.equal(await cardDigest(c), await lib.cardDigest(c));
});
