// agents: which routines answer in the chat they were set in, and who is told which chat that is.
// @reads /modules/agents/migrations/0001_agents.sql
// @reads /modules/agents/migrations/0002_routine_watch.sql
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostCalls } from "../impl.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Got = { threadId?: string; agent: { agentId: string }; routine: { routineId: string } };
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Got | Promise<Got>>;
let n = 0;
async function setup() {
  const hn = harness();
  const agent = (await h["agents.create"]!(hn.ctx, { name: "Scout", role: "Use me to watch.", idempotencyKey: `a${++n}` })).agent;
  Object.assign(hn.ctx, { thread: "thr_kitchen" });
  const save = async (over: Record<string, unknown>): Promise<string> =>
    (await h["agents.routine.save"]!(hn.ctx, { agentId: agent.agentId, title: "Oven", prompt: "Look.", idempotencyKey: `b${++n}`, ...over })).routine.routineId;
  const setIn = (routineId: string): string | undefined => hostCalls["agents.routine_set_in"](hn.ctx as never, { routineId }).threadId;
  return { hn, save, setIn };
}

test("only the alarm's owner is told the chat it was set in", async () => {
  const { hn, save, setIn } = await setup();
  const id = await save({ at: hn.ctx.now() + 3_600_000 });
  assert.equal(setIn(id), "thr_kitchen");
  hn.ctx.principal = { kind: "person", id: "usr_somebody_else" };
  assert.equal(setIn(id), undefined);
});

test("an alarm made into a repeating routine keeps its own chat from then on", async () => {
  const { hn, save, setIn } = await setup();
  const routineId = await save({ at: hn.ctx.now() + 3_600_000 });
  await save({ routineId, cron: "0 9 * * *" });
  assert.equal(setIn(routineId), undefined);
});

test("a watch on mail or a server answers every time, so it keeps its own chat and not the one it was set in", async () => {
  const { hn, save, setIn } = await setup();
  hn.ctx.mailboxSees = async () => true;
  hn.ctx.healthSees = async () => true;
  assert.equal(setIn(await save({ kind: "watch", watch: { on: "mail", mailboxId: "mbx_support" } })), undefined);
  assert.equal(setIn(await save({ kind: "watch", watch: { on: "health", check: "backups" } })), undefined);
});

test("the list of routines says where an alarm answers, and says nothing for a repeating one", async () => {
  const { hn, save } = await setup();
  const alarm = await save({ at: hn.ctx.now() + 3_600_000 });
  const daily = await save({ cron: "0 9 * * *" });
  const agentId = (hn.ctx.db.all("SELECT agentId FROM agents_routine WHERE id = ?", alarm)[0] as { agentId: string }).agentId;
  const listed = (await h["agents.routines.list"]!(hn.ctx, { agentId })) as unknown as { routines: { routineId: string; answersIn?: string }[] };
  assert.equal(listed.routines.find((r) => r.routineId === alarm)?.answersIn, "thr_kitchen");
  assert.equal(listed.routines.find((r) => r.routineId === daily)?.answersIn, undefined);
});
