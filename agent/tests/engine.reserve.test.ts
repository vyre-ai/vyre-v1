// Money held for each model step (K9): the loop asks for a reservation before a step, settles it with the step's usage, releases it when the model wrote nothing, and stops the turn with one plain line
// when the door refuses (nothing is sent to the provider then).
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep } from "../src/engine/testing/fake-model.ts";
import type { Reserve, StepSpend, StepUsage } from "../src/engine/reserve.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { DriverEvent } from "../src/turn-engine/types.ts";

const ANSWER: FakeStep = { text: ["Two leads."], inputTokens: 120, outputTokens: 4 };
const NOTHING: FakeStep = { text: [], inputTokens: 120, outputTokens: 0 };

async function run(step: FakeStep, reserve: Reserve): Promise<{ events: DriverEvent[]; sent: number }> {
  const f = fakeFetch(() => keyWire("anthropic", step));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#K" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), reserve }, spec(MODELS.anthropic));
  const events: DriverEvent[] = [];
  for await (const e of session.send(turnInput(MODELS.anthropic, [msg(1, "ana", "Who are the new leads?")]))) events.push(e);
  return { events, sent: f.requests.length };
}

test("a step reserves before it runs and settles with what it used", async () => {
  const seen: { spend?: StepSpend; settled?: StepUsage; released: number } = { released: 0 };
  const out = await run(ANSWER, (s) => {
    seen.spend = s;
    return { ok: true, settle: (u) => void (seen.settled = u), release: () => void (seen.released += 1) };
  });
  assert.equal(out.sent, 1);
  assert.equal(seen.spend?.model, MODELS.anthropic);
  assert.ok(seen.spend?.stepId && seen.spend.turnId, "a step carries its own id and its turn");
  assert.ok((seen.spend?.maxOutputTokens ?? 0) > 0);
  assert.ok((seen.spend?.promptTokens ?? 0) > 0);
  assert.deepEqual([seen.settled?.inputTokens, seen.settled?.outputTokens], [120, 4]);
  assert.equal(seen.released, 0);
});

test("a step that wrote nothing is released, not settled", async () => {
  let settled = 0;
  let released = 0;
  await run(NOTHING, () => ({ ok: true, settle: () => void (settled += 1), release: () => void (released += 1) }));
  assert.deepEqual([settled, released], [0, 1]);
});

test("a refusal ends the turn with one plain line and nothing reaches the provider", async () => {
  const out = await run(ANSWER, () => ({ ok: false, message: "This project's budget is used up." }));
  assert.equal(out.sent, 0);
  const err = out.events.find((e) => e.type === "error") as { code?: string; message?: string } | undefined;
  assert.equal(err?.code, "engine.budget");
  assert.equal(err?.message, "This project's budget is used up.");
});

test("a door that fails to settle never fails the step", async () => {
  const out = await run(ANSWER, () => ({ ok: true, settle: () => Promise.reject(new Error("door down")), release: () => {} }));
  assert.ok(out.events.some((e) => e.type === "text"));
});

test("a refusal that names its own reason keeps it, so a goal's budget can be told from the Space's limit", async () => {
  const out = await run(ANSWER, () => ({ ok: false, message: "This project's budget is used up.", code: "engine.goal_budget" }));
  assert.equal((out.events.find((e) => e.type === "error") as { code?: string } | undefined)?.code, "engine.goal_budget");
});

test("one open session that answers two chats reserves each step for its own chat, person and agent", async () => {
  const f = fakeFetch(() => keyWire("anthropic", ANSWER));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#K" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const seen: string[][] = [];
  const reserve: Reserve = (s) => {
    seen.push([s.threadId, s.asker, s.agentId]);
    return s.threadId === "thr_project" ? { ok: false, message: "This project's budget is used up." } : { ok: true, settle: () => {}, release: () => {} };
  };
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), reserve }, spec(MODELS.anthropic));
  const send = async (threadId: string, asker: string, agentId: string): Promise<DriverEvent[]> => {
    const input = turnInput(MODELS.anthropic, [msg(1, asker, "Who are the new leads?")]);
    const events: DriverEvent[] = [];
    for await (const e of session.send({ ...input, threadId, asker, agent: { ...input.agent, id: agentId } })) events.push(e);
    return events;
  };
  assert.ok((await send("thr_private", "usr_ana", "agt_max")).some((e) => e.type === "text"));
  assert.equal(((await send("thr_project", "usr_ben", "agt_ada")).find((e) => e.type === "error") as { code?: string } | undefined)?.code, "engine.budget");
  assert.ok((await send("thr_private", "usr_ana", "agt_max")).some((e) => e.type === "text"), "the project's refusal does not follow the session into the other chat");
  assert.deepEqual(seen, [["thr_private", "usr_ana", "agt_max"], ["thr_project", "usr_ben", "agt_ada"], ["thr_private", "usr_ana", "agt_max"]]);
  assert.equal(f.requests.length, 2, "nothing was sent for the refused chat");
});
