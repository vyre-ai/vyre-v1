// A card put away is not an answer: the agent gets no turn, what it asked to do does not happen, and the card can be brought back and answered later.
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

test("a plan and a held send that are put away wake nobody, do nothing, and can still be answered", async () => {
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

    // the plan
    await say(`TOOL plan_propose ${JSON.stringify({ threadId, title: "Send the letters", steps: [{ text: "Write it" }] })}`);
    const plan = holdOf(await card())!;
    assert.ok(plan, "the plan card stands for a request");
    await said("TOOL RESULT ok");
    const before = await task(plan);
    await computer.act("room.hold.put_away", { task: plan });
    assert.ok((await task(plan)).snoozedUntil! > Date.now());
    assert.equal((await task(plan)).state, before.state, "neither a yes nor a no");
    assert.ok(!(await needs()).includes(plan), "it no longer waits for them");
    // a later message is the next thing the agent hears: no turn came from the putting away
    await say("Anything else?");
    await said("Anything else?");
    assert.equal(turns().length, 2, `woken by the two messages only: ${JSON.stringify(woken.map((w) => [w.thread === threadId, w.body.slice(0, 60)]))} ${JSON.stringify((await view()).map((m) => JSON.stringify(m).slice(0, 200)))}`);

    // a permission
    await say(`TOOL mail_send ${JSON.stringify({ mailboxId: mailbox, to: [{ address: "dana@fox.test" }], subject: "Your letter", text: "Attached.", idempotencyKey: "cp-send" })}`);
    const hold = await waitFor(async () => {
      await d.hooks?.pump?.();
      return ((await send("gate.holds.list", { states: ["held"] })).holds as { capName: string; taskId: string }[]).find((h) => h.capName === "mail.send") ?? null;
    }, 40_000, () => hostLog(d));
    await waitFor(async () => ((await view()).some((m) => m.k === "ask" && holdOf(m) === hold.taskId) ? true : null), 40_000, () => "no card for the held send");
    await said("mail");
    const before3 = turns().length;
    await computer.act("room.hold.put_away", { task: hold.taskId });
    await say("And now?");
    await said("And now?");
    assert.equal(turns().length, before3 + 1, `only the message woke it: ${JSON.stringify(turns())}`);
    assert.equal(await sentOut(), 0, "the act did not happen");
    assert.equal(((await send("gate.holds.list", { states: ["held"] })).holds as unknown[]).length, 1, "it is still held");

    // found again and answered: this server has no sending domain, so a yes that gets as far as sending says so
    await computer.act("room.hold.bring_back", { task: hold.taskId });
    assert.ok((await needs()).includes(hold.taskId));
    const yes = await call(d, "tasks.act", { taskId: hold.taskId, action: "approve", digest: (await send("tasks.get", { taskId: hold.taskId })).task.digest, idempotencyKey: "cp-yes" });
    assert.match(JSON.stringify(yes.data), /sending domain/i);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
