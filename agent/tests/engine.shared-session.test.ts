// A warm API session serves every thread and agent of one person's account and model (agent/src/pool/key.ts), so the loop reads each turn as its own: the log it loads and writes, and the agent and thread it
// builds the context for, are the turn's, not those the session was opened for. A helper (the same agent in a chat of its own) must not read the lead's conversation as its own, or lose its brief.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { SessionSpec } from "../src/turn-engine/types.ts";

test("one session serves two threads: each turn reads and writes the log of its own thread and agent, and its context is built for them", async () => {
  const store = createMemoryStore();
  const f = fakeFetch(() => keyWire("anthropic", { text: ["Done."], inputTokens: 10, outputTokens: 2 }));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#K" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const contexts: Array<[string, string]> = [];
  const opened = spec(MODELS.anthropic);
  const session = createLoopSession(
    port,
    { context: (s: SessionSpec) => (contexts.push([s.threadId, s.agent.id]), ctx()), now: () => clock.now(), store },
    opened,
  );
  const run = async (threadId: string, agentId: string, text: string): Promise<void> => {
    const input = turnInput(MODELS.anthropic, [msg(1, "dana", text)], { threadId, turnId: `t_${threadId}`, agent: { ...turnInput(MODELS.anthropic).agent, id: agentId } });
    for await (const e of session.send(input)) void e;
  };
  await run("thr_lead", "agt_a", "LEADASK start a helper");
  await run("thr_helper", "agt_a", "HELPERBRIEF read the tree");
  await run("thr_other", "agt_b", "ANOTHER agent entirely");
  assert.deepEqual([...store.rows.keys()].sort(), ["thr_helper|agt_a|*", "thr_lead|agt_a|*", "thr_other|agt_b|*"], "one log per thread and agent");
  const said = (key: string): string => JSON.stringify(store.rows.get(key));
  assert.ok(said("thr_helper|agt_a|*").includes("HELPERBRIEF") && !said("thr_helper|agt_a|*").includes("LEADASK"), "the helper's log is its brief, not the lead's conversation");
  assert.ok(said("thr_lead|agt_a|*").includes("LEADASK") && !said("thr_lead|agt_a|*").includes("HELPERBRIEF"));
  assert.deepEqual(contexts, [["thr_lead", "agt_a"], ["thr_helper", "agt_a"], ["thr_other", "agt_b"]], "the context is built for the turn's thread and agent");
  // the model saw the brief as the helper's own opening, and the lead's ask never reached it
  const helperRequest = JSON.stringify(f.requests[1]!.body);
  assert.ok(helperRequest.includes("HELPERBRIEF") && !helperRequest.includes("LEADASK"));
});

test("a steering line left unread by one thread's turn is not read into the next turn of another thread on the same session", async () => {
  const store = createMemoryStore();
  const f = fakeFetch(() => keyWire("anthropic", { text: ["Done."], inputTokens: 10, outputTokens: 2 }));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#K" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, spec(MODELS.anthropic));
  const run = async (threadId: string, text: string): Promise<void> => {
    for await (const e of session.send(turnInput(MODELS.anthropic, [msg(1, "dana", text)], { threadId, turnId: `t_${threadId}` }))) void e;
  };
  await run("thr_a", "first in A");
  // somebody's line for chat A arrives while no turn of A is running: it waits for A's next turn
  session.inject({ ...msg(2, "ben", "STEERLINE for chat A only"), threadId: "thr_a" });
  await run("thr_b", "first in B");
  const b = JSON.stringify(f.requests[1]!.body) + JSON.stringify(store.rows.get("thr_b|agent|*") ?? [...store.rows.entries()].filter(([k]) => k.startsWith("thr_b")));
  assert.ok(!b.includes("STEERLINE"), "chat B's turn and log never see chat A's line");
  // and when A's own turn comes next, the line is the chat's to bring (it is in the chat), not carried by the session
  await run("thr_a", "second in A");
  assert.ok(!JSON.stringify(f.requests[2]!.body).includes("STEERLINE"), "it was not carried across: the chat holds it");
});

test("only the effort comes from the session's own agent: a seat flag of the chat it was opened for never reaches another chat's turn", async () => {
  const f = fakeFetch(() => keyWire("anthropic", { text: ["Done."], inputTokens: 10, outputTokens: 2 }));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#K" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const seen: Array<{ effort?: string; watching?: boolean }> = [];
  const opened = spec(MODELS.anthropic);
  opened.agent = { ...opened.agent, effort: "high", watching: true };
  const session = createLoopSession(port, { context: (s: SessionSpec) => (seen.push({ ...(s.agent.effort ? { effort: s.agent.effort } : {}), ...(s.agent.watching ? { watching: true } : {}) }), ctx()), now: () => clock.now() }, opened);
  const base = turnInput(MODELS.anthropic);
  const sameAgent = { ...base.agent, id: opened.agent.id };
  delete (sameAgent as { effort?: string }).effort;
  delete (sameAgent as { watching?: boolean }).watching;
  for await (const e of session.send({ ...base, agent: sameAgent, threadId: "thr_other" })) void e;
  assert.deepEqual(seen, [{ effort: "high" }], "the effort default comes through, the first chat's watching flag does not");
});
