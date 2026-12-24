// "Pause all AI" on the module's real tables: no request reaches an AI while it is on, what it stopped waits, and goes on by itself, once, when it is lifted.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers, hostSeams } from "../impl.ts";
import { firstTryOf } from "../first-try.ts";
import { pauseAll, resumeAll } from "../handlers/spend.ts";
import { completerOf } from "../runtime.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import { HOUR, THREAD, answer, world } from "../fixtures/wait-world.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";

const AI_PAUSED = "engine.ai_paused";
type W = ReturnType<typeof world>;
const pause = (w: W, reason?: string): unknown => pauseAll(w.h.ctx as never, reason === undefined ? {} : { reason });
const lift = async (w: W): Promise<void> => {
  resumeAll(w.h.ctx as never, {});
  await told(w, "engine.pause_resume", "spend.resumed", {});
};
const told = (w: W, consumer: string, name: string, payload: Record<string, unknown>): Promise<unknown> =>
  (consumers[consumer as keyof typeof consumers] as { run: (c: unknown, e: unknown) => Promise<unknown> }).run(w.h.ctx, { name, payload });
/** The Space's own job asks: a call from inside another call, on an account the Space has. */
const asJob = (w: W): unknown => ({
  ...w.h.ctx,
  depth: 1,
  call: async (cap: string, input: unknown) =>
    cap === "providers.list"
      ? { providers: [{ id: "prv_1", providerKey: "anthropic", name: "Dana", connection: "api_key", scope: "shared", handle: "#Dana", itemId: "vit_aaaaaaaaaaaa", engine: "anthropic", spaceMayUse: true, state: "ok" }] }
      : w.h.ctx.call(cap as never, input as never),
});
const code = (w: W): unknown => w.h.named("turn.failed")[0]?.payload["code"];

test("a message written while AI is paused reaches no AI, says why once, waits through a restart and is answered once when the pause is lifted", async () => {
  const w = world(() => answer);
  const s = await w.boot();
  pause(w, "Costs are too high this week");
  await w.ask(s);
  assert.equal(s.p.sends(), 0, "no request reached the AI");
  assert.equal(code(w), AI_PAUSED);
  await until(() => w.told().length === 1);
  assert.equal(typeof w.told()[0]!.data["waits"], "number");
  assert.match(String(w.told()[0]!.data["detail"]), /AI is paused in this Space.*Costs are too high this week/);
  for (let i = 0; i < 5; i++) await s.look(Number(w.row()[0]!["held_until"]) - w.h.clock.t);
  assert.equal(s.p.sends(), 0, "each later look asks no AI either");
  assert.equal(w.row()[0]!["state"], "queued");
  assert.equal(w.told().length, 1, "the chat heard it once");
  const b = await w.boot();
  await told(w, "engine.budget_resume", "goal.updated", { goalId: "gol_a", fields: ["budget"] });
  await b.look();
  assert.equal(b.p.sends(), 0, "a raised budget lifts no pause");
  await lift(w);
  await told(w, "engine.pause_resume", "spend.resumed", {});
  await b.look();
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  await b.look(HOUR);
  assert.equal(b.p.sends(), 1);
  await until(() => w.posts.filter((p) => p.body === "Done.").length === 1);
  assert.equal(w.row().length, 1, "the same work, no copy of it");
  assert.equal(firstTryOf(w.h.db, String(w.turns().at(-1)!["turn_id"])), w.turns()[0]!["turn_id"], "all tries are one entry in the list of work");
  hostSeams.setEngineHost(null);
});

test("a pause stops an engine that runs its own tools after the step it is on, and the work goes on when the pause is lifted", async () => {
  const steps: DriverEvent[] = [
    { type: "text", text: "Looking. " },
    { type: "block", kind: "tool_result", payload: { id: "t1", ok: true } } as unknown as DriverEvent,
    { type: "text", text: "second request" },
    { type: "done" },
  ];
  let events = 0;
  const w = world(
    (n) => (n === 1 ? steps : answer),
    () => {
      if (++events === 2) pause(w);
    },
  );
  const s = await w.boot();
  await w.ask(s);
  assert.equal(code(w), AI_PAUSED);
  assert.equal(events, 2, "nothing was asked of the AI after the step that ran");
  assert.equal(s.p.sessions[0]!.cancelled, true, "the running engine was stopped");
  assert.equal(w.row()[0]!["state"], "queued");
  await lift(w);
  await s.look();
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  assert.equal(s.p.sends(), 2);
  hostSeams.setEngineHost(null);
});

test("a background job is refused with the pause as its reason, and never reaches the AI", async () => {
  const w = world(() => answer);
  const s = await w.boot();
  pause(w, "Holiday");
  const run = completerOf()!;
  const job = { account: { ref: "#Dana", driver: "claude_code", provider: "anthropic", kind: "subscription", payer: "usr_dana", reason: "starter" }, prompt: "Name this chat", chats: [] };
  await assert.rejects(run(job as never), (e: Error & { code?: string }) => e.code === AI_PAUSED && /Holiday/.test(e.message));
  assert.equal(s.p.sends(), 0);
  await assert.rejects(
    handlers["engine.complete"]!(asJob(w) as never, { accountRef: "#Dana", prompt: "Name this chat", chats: [] } as never) as Promise<unknown>,
    (e: { error?: { code?: string; details?: { reason?: string } } }) => e.error?.details?.reason === "spend_paused",
  );
  await lift(w);
  assert.equal((await run(job as never)).text, "Done.");
  hostSeams.setEngineHost(null);
});
