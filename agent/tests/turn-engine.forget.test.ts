// A message deleted, purged or edited in the chat is forgotten by the open chat's own copy too (review of v2-engine pass 2, H1): the turn after it reads the chat as it now is.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider } from "../src/turn-engine/index.ts";
import { freshTokens } from "../src/engine/loop.ts";

const person = { kind: "person" as const, id: "dana" };

async function rig() {
  const p = scriptedProvider({ script: [{ type: "text", text: "Noted." }, { type: "done" }] });
  const e = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  e.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "a", mode: "lead" }] });
  e.receive({ threadId: "T", author: person, mentions: [], body: "My code is ZEBRA7." });
  await e.idle("T");
  return { e, p };
}
const seenBy = (p: Awaited<ReturnType<typeof rig>>["p"]): string => JSON.stringify(p.sessions.at(-1)!.inputs.at(-1));

test("a deleted message is not in the history of the next turn, end to end through the open chat", async () => {
  const { e, p } = await rig();
  const gone = e.messages("T").find((m) => m.body.includes("ZEBRA7"))!;
  e.receive({ threadId: "T", author: person, mentions: [], body: "A second thing." });
  await e.idle("T");
  assert.ok(seenBy(p).includes("ZEBRA7"), "before the delete the turn read it");
  e.forgetMessage("T", gone.id);
  e.receive({ threadId: "T", author: person, mentions: [], body: "A third thing." });
  await e.idle("T");
  assert.ok(!seenBy(p).includes("ZEBRA7"), "after it the turn does not");
  assert.ok(seenBy(p).includes("A third thing."));
});

test("an edited message reads as edited in the history of the next turn", async () => {
  const { e, p } = await rig();
  const m = e.messages("T").find((x) => x.body.includes("ZEBRA7"))!;
  e.forgetMessage("T", m.id, "My code is changed.");
  e.receive({ threadId: "T", author: person, mentions: [], body: "Again." });
  await e.idle("T");
  assert.ok(seenBy(p).includes("My code is changed.") && !seenBy(p).includes("ZEBRA7"));
});

test("forgetting a message the open chat never had, or in a chat that is not open, is nothing", async () => {
  const { e } = await rig();
  e.forgetMessage("T", "msg_nope");
  e.forgetMessage("T_closed", "msg_nope");
  assert.equal(e.messages("T").length >= 1, true);
});

test("the token ceiling counts what a step newly spends: output plus input not read from the provider's cache", () => {
  const u = { inputTokens: 150_000, cacheReadTokens: 140_000, cacheWriteTokens: 4_000 };
  assert.equal(freshTokens(u, true), 10_000, "a provider whose input count includes the cache: the part that was not read from it");
  assert.equal(freshTokens({ inputTokens: 6_000, cacheReadTokens: 140_000, cacheWriteTokens: 4_000 }, false), 10_000, "a provider whose input count is the rest: it and the cache it wrote");
  assert.equal(freshTokens({ inputTokens: 100, cacheReadTokens: 500, cacheWriteTokens: 0 }, true), 0);
});
