// A person who answers an agent's message (slide to answer on the phone) speaks to that agent: it gets the turn, not the lead, unless the person tagged somebody or spoke to everyone.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addMember, agentsOf, insertMessage, threadBy } from "../projections.ts";
import { DRAFTER, INTAKE, MAYA, assertEventsConform, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";
import { route } from "../../../lib/route.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `a${++n}`;

/** Intake leads, Drafter listens, and Drafter wrote something. */
async function room(calls: Record<string, (i: Record<string, unknown>) => unknown> = {}) {
  const hn = harness({ calls });
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE, DRAFTER], idempotencyKey: k() });
  const id = thread.threadId as string;
  const draft = insertMessage(hn.ctx, id, { author: DRAFTER, kind: "agent", body: "Here is the draft." });
  hn.clear();
  return { hn, id, draft };
}
const told = (hn: Harness): Loose => hn.named("message.received").at(-1)!.payload as Loose;
/** Who gets the turn, worked out from what the engine is told. */
async function wakes(hn: Harness, id: string, input: Loose): Promise<string[]> {
  await h["chat.post"]!(hn.ctx, { threadId: id, idempotencyKey: k(), ...input });
  const agents = agentsOf(hn.db, id).map((a) => ({ id: a.agentId, mode: a.mode, ...(a.quiet ? { quiet: true } : {}) }));
  assert.deepEqual(assertEventsConform(hn), []);
  return route({ agents, kind: threadBy(hn.db, id)!.kind }, { author: told(hn).author, mentions: told(hn).mentions, text: input.body }).responders;
}

test("an answer to a listening agent goes to that agent, and without the answer the lead has it", async () => {
  const { hn, id, draft } = await room();
  assert.deepEqual(await wakes(hn, id, { body: "Shorter please", replyTo: draft.id }), [DRAFTER]);
  assert.deepEqual(await wakes(hn, id, { body: "Shorter please" }), [INTAKE]);
});

test("a tag wins over the message that is answered", async () => {
  const { hn, id, draft } = await room();
  assert.deepEqual(await wakes(hn, id, { body: "@Intake is this right?", replyTo: draft.id, mentions: [{ kind: "agent", id: INTAKE }] }), [INTAKE]);
});

test("words to everyone still reach everyone", async () => {
  const { hn, id, draft } = await room();
  assert.deepEqual((await wakes(hn, id, { body: "What do both of you think?", replyTo: draft.id })).sort(), [DRAFTER, INTAKE].sort());
});

test("everybody in the words is no call to all agents where only one can answer", async () => {
  const { hn, id, draft } = await room();
  hn.raw.run("UPDATE chat_thread_agent SET quiet = 1 WHERE agentId = ?", INTAKE);
  assert.deepEqual(await wakes(hn, id, { body: "Everybody liked it, make it shorter", replyTo: draft.id }), [DRAFTER]);
});

test("an answer to a person names no agent", async () => {
  const { hn, id } = await room();
  addMember(hn.ctx, id, MAYA);
  const fine = insertMessage(hn.ctx, id, { author: MAYA, kind: "text", body: "Fine by me" });
  await h["chat.post"]!(hn.ctx, { threadId: id, body: "Thanks", replyTo: fine.id, idempotencyKey: k() });
  assert.deepEqual(told(hn).mentions, []);
});

test("an agent that left or only listens does not get the turn by an answer", async () => {
  for (const change of ["deleted_at = 1", "quiet = 1"]) {
    const { hn, id, draft } = await room();
    hn.raw.run(`UPDATE chat_thread_agent SET ${change} WHERE agentId = ?`, DRAFTER);
    assert.deepEqual(await wakes(hn, id, { body: "Shorter", replyTo: draft.id }), [INTAKE], change);
  }
});

test("another person's own agent does not get the turn by an answer", async () => {
  let asked = 0;
  let closed = false;
  const { hn, id, draft } = await room({
    "agents.get": (i) => {
      if (!closed || i["agentId"] !== DRAFTER) return { agent: { agentId: i["agentId"] } };
      asked++;
      throw Object.assign(new Error("no"), { code: "validation.not_found", details: { reason: "private" } });
    },
  });
  closed = true;
  assert.deepEqual(await wakes(hn, id, { body: "Shorter", replyTo: draft.id }), [INTAKE]);
  assert.ok(asked > 0, "the agents module was asked");
});

test("what an agent posts, or fills in for a person, names nobody by itself", async () => {
  const { hn, id, draft } = await room();
  for (const ctx of [hn.agent(INTAKE), { ...hn.ctx, byAgent: INTAKE } as Harness["ctx"], { ...hn.ctx, typedBy: INTAKE } as Harness["ctx"]]) {
    await h["chat.post"]!(ctx, { threadId: id, body: "Agreed", replyTo: draft.id, idempotencyKey: k() });
    assert.deepEqual(told(hn).mentions, []);
  }
});

test("a guest's answer picks no agent, a member's does", async () => {
  const { hn, id, draft } = await room();
  for (const [sees, named] of [["deny", []], ["allow", [{ kind: "agent", id: DRAFTER }]]] as const) {
    const ctx = { ...hn.ctx, authorize: () => ({ effect: sees }) } as Harness["ctx"];
    await h["chat.post"]!(ctx, { threadId: id, body: "Shorter", replyTo: draft.id, idempotencyKey: k() });
    assert.deepEqual(told(hn).mentions, named);
  }
});
