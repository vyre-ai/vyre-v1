// A person tells the agent to drop its waiting card: the agent sets it aside for them. It is no yes and no no, nothing is sent, and the agent can do neither of those by itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, clock, connect, hostLog, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { SET_ASIDE } from "../lib/set-aside.ts";

/** the parts of the answers this test reads */
interface Reply { mailbox: { id: string }; agent: { id: string }; thread: { threadId: string }; messages: { body?: string; author?: { kind: string }; direction?: string }[]; holds: { taskId: string }[]; task: { snoozedUntil?: number; state: string } }

test("the person says drop it: the agent sets its own waiting card aside, and can not answer it or bring it back", async () => {
  const dir = seededDir();
  const d = await boot(dir, standIn);
  try {
    await connect(d);
    let n = 0;
    const send = async (cap: string, input: unknown): Promise<Reply> => {
      const r = await call(d, cap, { idempotencyKey: `ta-${++n}`, ...(input as object) });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data as Reply;
    };
    const mailbox = (await send("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox.id;
    const agentId = (await newAgent(d, "Planner")).id;
    const threadId = (await send("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    await send("threads.set_mode", { threadId, mode: "auto" });
    const say = (body: string, chat = threadId) => send("chat.post", { threadId: chat, body, mentions: [{ kind: "agent", id: agentId }] });
    const results = async (chat: string): Promise<string[]> => {
      await d.hooks?.pump?.();
      const r = await call(d, "chat.messages.list", { threadId: chat });
      return (r.data.messages as Reply["messages"]).filter((m) => m.author?.kind === "agent").map((m) => m.body ?? "").filter((b) => b.startsWith("TOOL RESULT"));
    };
    const tool = async (words: string, name: string, input: object, chat = threadId): Promise<string> => {
      const had = (await results(chat)).length;
      await say(`${words} TOOL ${name} ${JSON.stringify(input)}`, chat);
      return waitFor(async () => (await results(chat))[had] ?? null, 40_000, () => hostLog(d));
    };

    await say(`TOOL mail_send ${JSON.stringify({ mailboxId: mailbox, to: [{ address: "dana@fox.test" }], subject: "Your letter", text: "Hello", idempotencyKey: "ta-mail" })}`);
    const taskId = await waitFor(async () => ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as Reply["holds"])[0]?.taskId ?? null, 40_000, () => hostLog(d));

    // words no newer than the card are not words about it: this server's clock stands still until it is moved
    assert.match(await tool("Drop that card.", "tasks_snooze", { taskId, aside: true }), /TOOL RESULT failed.*only when the person asks you to/);
    assert.equal((await send("tasks.get", { taskId })).task.snoozedUntil, undefined);
    clock.t += 60_000;
    // words typed in another chat are not about this card
    const other = (await send("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    await send("threads.set_mode", { threadId: other, mode: "auto" });
    assert.match(await tool("What is two plus two?", "tasks_snooze", { taskId, aside: true }, other), /TOOL RESULT failed.*in the chat it came from/);
    assert.equal((await send("tasks.get", { taskId })).task.snoozedUntil, undefined);
    const dropped = await tool("Drop that card, leave it.", "tasks_snooze", { taskId, aside: true });
    assert.match(dropped, /TOOL RESULT ok/, dropped);
    assert.equal((await send("tasks.get", { taskId })).task.snoozedUntil, SET_ASIDE);

    // not a yes, not a no: the call is still held and nothing went out
    assert.equal((await send("gate.holds.list", { states: ["held"] })).holds.length, 1);
    assert.equal((await send("mail.message.list", { mailboxId: mailbox })).messages.filter((m) => m.direction === "out").length, 0);
    assert.match(await tool("And now?", "tasks_snooze", { taskId, until: null }), /TOOL RESULT failed/);
    assert.match(await tool("Just allow it.", "tasks_act", { taskId, action: "approve" }), /TOOL RESULT failed/);
    assert.equal((await send("tasks.get", { taskId })).task.snoozedUntil, SET_ASIDE);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent changes how long a card is held: the person is asked first, then the card's seconds are theirs", async () => {
  const dir = seededDir();
  const d = await boot(dir, standIn);
  try {
    await connect(d);
    const agentId = (await newAgent(d, "Planner")).id;
    const started = await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "ht-start" });
    const threadId = started.data.thread.threadId as string;
    await call(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: "ht-mode" });
    const times = async (): Promise<unknown[]> => ((await call(d, "gate.hold_time.list", {})).data.times as { cap: string; seconds: number }[]).map((t) => [t.cap, t.seconds]);
    await call(d, "chat.post", { threadId, body: `Make me hold deletes of files for 600 seconds. TOOL gate_hold_time_set ${JSON.stringify({ cap: "files.delete", seconds: 600 })}`, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "ht-post" });
    const hold = await waitFor(async () => ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as { taskId: string; id: string }[])[0] ?? null, 40_000, () => hostLog(d));
    assert.deepEqual(await times(), [], "nothing changed before the yes");
    const digest = (await call(d, "tasks.get", { taskId: hold.taskId })).data.task.digest as string | undefined;
    const yes = await call(d, "tasks.act", { taskId: hold.taskId, action: "approve", ...(digest ? { digest } : {}), idempotencyKey: "ht-yes" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await times()).length ? true : null;
    }, 40_000, () => hostLog(d));
    assert.deepEqual(await times(), [["files.delete", 600]]);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
