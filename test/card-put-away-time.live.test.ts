// A put-away card stays put away while time passes: the agent cannot hide its own plan from the person, and a held send that reaches its time limit is not dropped.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, hostLog, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { holdOf } from "../ui/src/v2/room/away.ts";
import { openAsks } from "../ui/src/v2/room/model.ts";
import type { Message, ThreadView } from "../ui/src/v2/room/queries.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** the parts of the answers this test reads */
interface Reply { mailbox: { id: string }; agent: { id: string }; thread: { threadId: string }; task: { digest: string }; messages: unknown; holds: unknown }

test("time passing drops nothing that was put away, and an agent cannot put away what waits for a person", async () => {
  const dir = seededDir();
  // every time the agent is woken, counted at the model
  const woken: { thread: string; body: string }[] = [];
  let threadId = "";
  const turns = (): string[] => woken.filter((w) => w.thread === threadId).map((w) => w.body.slice(0, 20));
  const d = await boot(dir, async (...args) => {
    const session = await standIn(...args);
    const send = session.send.bind(session);
    session.send = (input: TurnInput) => (woken.push({ thread: String(input.threadId), body: String(input.trigger?.body ?? "") }), send(input));
    return session;
  });
  try {
    await connect(d);
    let n = 0;
    const send = async (cap: string, input: unknown): Promise<Reply> => {
      const r = await call(d, cap, { idempotencyKey: `cp-${++n}`, ...(input as object) });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data as Reply;
    };
    const mailbox = (await send("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox.id as string;
    const agentId = (await newAgent(d, "Planner")).id;
    threadId = (await send("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await send("threads.set_mode", { threadId, mode: "auto" });
    const say = (body: string) => send("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }] });

    const computer = createLiveProvider({ call: send }, roomMaps, createTestClock());
    const view = async (): Promise<Message[]> => ((await computer.get("room.thread", { thread: threadId })) as ThreadView).messages;
    const card = (): Promise<Ask> => waitFor(async () => openAsks(await view())[0] ?? null, 40_000, () => `no card, woken: ${JSON.stringify(turns())}`);
    const said = (text: string): Promise<true> =>
      waitFor(async () => ((await view()).some((m) => m.k === "m" && !String(m.by).startsWith("usr_") && JSON.stringify(m).includes(text)) ? true : null), 40_000, () => `no answer with "${text}", woken: ${JSON.stringify(turns())}`);
    const task = async (id: string): Promise<{ state: string; snoozedUntil?: number }> => (await call(d, "tasks.get", { taskId: id })).data.task;
    const needs = async (): Promise<string[]> => ((await call(d, "tasks.needs_you", {})).data.items as { task: { id: string } }[]).map((i) => i.task.id);
    const sentOut = async (): Promise<number> => ((await send("mail.message.list", { mailboxId: mailbox })) as { messages: { direction: string }[] }).messages.filter((m) => m.direction === "out").length;

    // the agent cannot put away its own plan: it would look as if the person had
    await say(`TOOL plan_propose ${JSON.stringify({ threadId, title: "Send the letters", steps: [{ text: "Write it" }] })}`);
    const plan = holdOf(await card())!;
    await said("TOOL RESULT ok");
    await say(`TOOL tasks_snooze ${JSON.stringify({ taskId: plan, until: Date.UTC(2100, 0, 1), idempotencyKey: "cp-agent" })}`);
    await said("Only a person");
    assert.equal((await task(plan)).snoozedUntil, undefined);
    assert.ok((await needs()).includes(plan), "it still waits for the person");
    await computer.act("room.hold.put_away", { task: plan });

    // a held send that is put away, past its time limit
    await say(`TOOL mail_send ${JSON.stringify({ mailboxId: mailbox, to: [{ address: "dana@fox.test" }], subject: "Your letter", text: "Attached.", idempotencyKey: "cp-send" })}`);
    const hold = await waitFor(async () => {
      await d.hooks?.pump?.();
      return ((await send("gate.holds.list", { states: ["held"] })).holds as { capName: string; taskId: string }[]).find((h) => h.capName === "mail.send") ?? null;
    }, 40_000, () => hostLog(d));
    await waitFor(async () => ((await view()).some((m) => m.k === "ask" && holdOf(m) === hold.taskId) ? true : null), 40_000, () => "no card for the held send");
    await computer.act("room.hold.put_away", { task: hold.taskId });
    const host = d as unknown as { schedule: { db: { all(sql: string, ...v: unknown[]): Record<string, number | string>[]; run(sql: string, ...v: unknown[]): void }; tick(): Promise<unknown> } };
    const row = () => host.schedule.db.all("SELECT * FROM gate_holds WHERE task_id = ?", hold.taskId)[0]!;
    const before = turns().length;
    const timer = row()["expire_schedule"];
    host.schedule.db.run("UPDATE gate_holds SET expires_at = 1 WHERE task_id = ?", hold.taskId);
    host.schedule.db.run("UPDATE host_schedule SET run_at = 1 WHERE id = ?", timer);
    await host.schedule.tick();
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return Number(row()["expires_at"]) > 1 ? true : null;
    }, 40_000, () => `the time limit was not handled: ${JSON.stringify(row())}\n${hostLog(d)}`);
    assert.equal(row()["state"], "held", "not dropped while put away");
    assert.ok(Number(row()["expires_at"]) > Date.now(), "it has its time again");
    assert.notEqual(row()["expire_schedule"], timer, "with a new timer");
    assert.equal(turns().length, before, "nobody was woken");
    // brought back just before its limit: it gets its full time again, so it does not run out while being read
    host.schedule.db.run("UPDATE gate_holds SET expires_at = ? WHERE task_id = ?", Date.now() + 60_000, hold.taskId);
    await computer.act("room.hold.bring_back", { task: hold.taskId });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return Number(row()["expires_at"]) > Date.now() + 23 * 3_600_000 ? true : null;
    }, 40_000, () => `brought back, still on the old limit: ${JSON.stringify(row())}\n${hostLog(d)}`);
    assert.ok((await needs()).includes(hold.taskId));
    const yes = await call(d, "tasks.act", { taskId: hold.taskId, action: "approve", digest: (await send("tasks.get", { taskId: hold.taskId })).task.digest, idempotencyKey: "cp-yes" });
    assert.match(JSON.stringify(yes.data), /sending domain/i, "it can still be answered");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
