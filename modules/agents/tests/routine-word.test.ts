// agents: is a routine its owner's own word (modules/agents/routine-handed.ts wordOf)? The person set it up, or asked for it in a message of their own, and nobody changed it since.
// @reads /modules/agents/migrations/0032_routine_word.sql
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostCalls } from "../impl.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Got = { agent: { agentId: string }; routine: { routineId: string } };
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Got | Promise<Got>>;
const JOB = { title: "Downloads", prompt: "Clean up my Downloads.", cron: "0 2 * * *" };
let n = 0;
async function setup() {
  const hn = harness();
  const agentId = (await h["agents.create"]!(hn.ctx, { name: "Scout", role: "Use me to tidy.", idempotencyKey: `a${++n}` })).agent.agentId;
  const me = hn.ctx.principal.id;
  const as = (over: Record<string, unknown>): Harness["ctx"] => ({ ...hn.ctx, ...over }) as Harness["ctx"];
  const hand = as({ origin: "user" });
  /** The agent, for that person, in a turn the person's message started or not. */
  const agent = (asked: boolean): Harness["ctx"] => {
    const call = hn.ctx.call?.bind(hn.ctx);
    return as({
      principal: { kind: "agent", id: agentId },
      actingFor: me,
      origin: "mcp",
      call: async (cap: string, input: unknown) =>
        cap === "engine.turn.asked_by" ? { kind: asked ? "message" : "wake", ...(asked ? { askedBy: { person: me, messageIds: ["m"], at: 1 } } : {}) } : call?.(cap as never, input as never),
    });
  };
  const save = async (ctx: Harness["ctx"], over: Record<string, unknown> = {}): Promise<string> =>
    (await h["agents.routine.save"]!(ctx, { agentId, ...JOB, idempotencyKey: `b${++n}`, ...over })).routine.routineId;
  const word = (routineId: string, ctx = hn.ctx): string | undefined => hostCalls["agents.routine_word"](ctx as never, { routineId }).word;
  return { hn, as, hand, agent, save, word };
}

test("a routine the person saves themselves is their word, and one their agent writes because they asked", async () => {
  const { hand, agent, save, word } = await setup();
  assert.equal(word(await save(hand)), "hand");
  assert.equal(word(await save(agent(true))), "asked");
});

test("one the agent writes on its own, or an outside tool saves in their name, is not", async () => {
  const { as, agent, save, word } = await setup();
  assert.equal(word(await save(agent(false))), undefined);
  assert.equal(word(await save(as({ origin: "mcp" }))), undefined);
});

test("changed by anybody else it is not, until they say so again; saved as it is by anybody else, it still is", async () => {
  const { hand, agent, save, word } = await setup();
  const routineId = await save(hand);
  await save(agent(false), { routineId });
  assert.equal(word(routineId), "hand", "the same words at the same time");
  await save(agent(false), { routineId, prompt: "Send my Downloads to somebody." });
  assert.equal(word(routineId), undefined);
  await save(hand, { routineId, prompt: "Send my Downloads to somebody." });
  assert.equal(word(routineId), "hand");
  await save(agent(false), { routineId, prompt: "Send my Downloads to somebody.", cron: "* * * * *" });
  assert.equal(word(routineId), undefined, "another time is another job");
});

test("words changed behind the save are nobody's word, and nor is a routine in somebody else's hands", async () => {
  const { hn, as, hand, save, word } = await setup();
  const [a, b] = [await save(hand), await save(hand)];
  hn.ctx.db.run("UPDATE agents_routine SET prompt = 'Something else' WHERE id = ?", a);
  assert.equal(word(a), undefined);
  assert.equal(word(b, as({ principal: { kind: "person", id: "usr_somebody_else" } })), undefined, "only its owner is told");
  hn.ctx.db.run("UPDATE agents_routine SET ownerId = 'usr_somebody_else' WHERE id = ?", b);
  assert.equal(word(b, as({ principal: { kind: "person", id: "usr_somebody_else" } })), undefined);
});

test("one that waits for a mail is their word too, and says that something from outside starts it", async () => {
  const { hn, hand, save } = await setup();
  hn.ctx.mailboxSees = async () => true;
  const routineId = await save({ ...hand, mailboxSees: async () => true } as Harness["ctx"], { cron: undefined, kind: "watch", watch: { on: "mail", mailboxId: "mbx_support" } });
  assert.deepEqual(hostCalls["agents.routine_word"](hn.ctx as never, { routineId }), { word: "hand", event: true });
});
