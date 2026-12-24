// A turn whose own AI key use is held for a person's approval (code engine.key_held, with the Gate task that decides it) waits for the answer, and says so: later messages fold into the one waiting turn, an approval
// runs it again once, a refusal leaves it as it failed. It is not a bad key, so no other account is tried and no "sign in again" is said.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider } from "../src/turn-engine/index.ts";
import type { OpenThread, ResolvedAccount } from "../src/turn-engine/index.ts";

const person = { kind: "person" as const, id: "dana" };
const thread = (): OpenThread => ({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
const account = (): ResolvedAccount => ({ ref: "#A", driver: "anthropic", provider: "anthropic", kind: "api_key", payer: "dana", reason: "starter", itemId: "vit_1" });
const say = [{ type: "text" as const, text: "Hi." }, { type: "usage" as const, inputTokens: 10, outputTokens: 4 }, { type: "done" as const }];
const held = [{ type: "error" as const, code: "engine.key_held", message: "Waiting for approval.", taskId: "tsk_hold" }];

function rig(approvedSoon: () => boolean) {
  const p = scriptedProvider({ script: () => (approvedSoon() ? say : held) });
  const seen: Array<{ type: string; code?: string }> = [];
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, resolveAccount: async () => account() });
  engine.subscribe((e) => {
    if (e.type === "turn.failed") seen.push({ type: e.type, code: e.code });
    else if (e.type === "turn.completed") seen.push({ type: e.type });
  });
  engine.openThread(thread());
  return { p, engine, seen };
}

test("a held key parks the turn on its task once; later messages start nothing; the approval runs it again and it answers once", async () => {
  let approved = false;
  const { p, engine, seen } = rig(() => approved);
  engine.receive({ threadId: "T", author: person, body: "first" });
  await engine.idle("T");
  assert.equal(p.sessions.length, 1);
  assert.equal(engine.parkedOn("tsk_hold"), true);
  assert.equal(engine.parkedOn("tsk_other"), false);
  assert.deepEqual(seen, [{ type: "turn.failed", code: "engine.key_held" }], "it says what it is waiting for, not that the sign-in failed");
  for (const body of ["m2", "m3"]) {
    engine.receive({ threadId: "T", author: person, body });
    await engine.idle("T");
  }
  assert.equal(p.sessions.length, 1, "the later messages fold into the waiting turn");
  assert.equal(engine.resume("tsk_other", { approved: true }), null, "an answer to some other task does nothing");
  approved = true;
  const queued = engine.resume("tsk_hold", { approved: true });
  assert.equal(typeof queued, "number");
  await engine.idle("T");
  assert.equal(p.sessions.length, 2, "the approved turn ran once more, and only once");
  assert.deepEqual(engine.turns("T").map((t) => t.state), ["failed", "completed"]);
  assert.equal(engine.parkedOn("tsk_hold"), false);
  assert.equal(engine.resume("tsk_hold", { approved: true }), null, "the answer is spent");
});

test("a refusal leaves the turn as it failed: nothing runs", async () => {
  const { p, engine } = rig(() => false);
  engine.receive({ threadId: "T", author: person, body: "first" });
  await engine.idle("T");
  assert.equal(engine.resume("tsk_hold", { approved: false }), null);
  await engine.idle("T");
  assert.equal(p.sessions.length, 1);
  assert.equal(engine.parkedOn("tsk_hold"), false);
});
