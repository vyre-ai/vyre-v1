// The memory question names a chat. For somebody who is not in it, that chat does not exist, and asking leaves no trace in it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../handlers/index.ts";
import type { MemCtx } from "../projections.ts";
import { asPerson, harness, seedFact } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const FACT = "Refunds above 500 dollars need a second approver";
const ask = (h: Harness, threadId: string, over: Record<string, unknown> = {}) =>
  handlers["memory.pointer"]({ ...h.ctx, ...over } as MemCtx, { threadId, agentId: "agt_intake", text: FACT, sinceIdx: 7 });
const refusal = (h: Harness, threadId: string, over: Record<string, unknown> = {}) =>
  ask(h, threadId, over).then(
    (out) => assert.fail(`answered ${JSON.stringify(out)}`),
    (e: { error?: { code?: string; message?: string } }) => [e.error?.code, e.error?.message],
  );
const notYours = { "threads.get": () => { throw { error: { code: "validation.not_found" } }; } };
const world = () => {
  const owner = harness({ respond: { "threads.get": () => ({ thread: { threadId: "thr_private", kind: "chat", agents: [] } }) } });
  seedFact(owner, { id: "fct_1", layer: "space", text: FACT });
  return { owner, eve: asPerson(owner, { kind: "person", id: "usr_eve" }, { respond: notYours }) };
};

test("a stranger who has the id hears the same as for a chat that never was, and the people in it are still told", async () => {
  const { owner, eve } = world();
  assert.deepEqual(await refusal(eve, "thr_private"), ["validation.not_found", "There is no such chat."]);
  assert.deepEqual(await refusal(eve, "thr_private"), await refusal(eve, "thr_never"));
  const told = await ask(owner, "thr_private");
  assert.deepEqual(told.lines.map((l) => l.ref), ["fct_1"], JSON.stringify(told));
  // still refused once the chat has something to give away
  assert.deepEqual(await refusal(eve, "thr_private"), await refusal(eve, "thr_never"));
});

test("only the engine is let through without being asked: not a call passed on for a stranger, nor one made from inside for them", async () => {
  const { eve } = world();
  for (const over of [{ depth: 1 }, { depth: 1, forwarded: true }, { origin: "engine", depth: 1 }, { origin: "mcp" }])
    assert.equal((await refusal(eve, "thr_private", over))[0], "validation.not_found", JSON.stringify(over));
  assert.equal((await ask(eve, "thr_private", { origin: "engine", depth: 0 })).lines.length, 1);
});
