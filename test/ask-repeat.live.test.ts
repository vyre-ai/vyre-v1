// The same message asked again changes the request that waits; once that one is set aside, new words ask on their own, so they are seen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, hostLog, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";


/** the parts of the answers this test reads */
interface Reply { mailbox: { id: string }; agent: { id: string }; thread: { threadId: string }; task: { digest: string }; messages: unknown; holds: unknown }

test("an agent asking again changes the waiting request, but not one that was set aside", async () => {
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

    type Row = { id: string; taskId: string; payloadHash: string };
    const held = async (): Promise<Row[]> => (await call(d, "gate.holds.list", { states: ["held"] })).data.holds as Row[];
    const ask = async (text: string, key: string, done: (now: Row[]) => boolean): Promise<Row[]> => {
      await say(`TOOL mail_send ${JSON.stringify({ mailboxId: mailbox, to: [{ address: "dana@fox.test" }], subject: "Your letter", text, idempotencyKey: key })}`);
      return waitFor(async () => {
        const now = await held();
        return done(now) ? now : null;
      }, 40_000, () => `after "${text}" the requests did not look as expected`);
    };
    const [first] = await ask("First words", "r-1", (now) => now.length === 1);
    const [second] = await ask("Second words", "r-2", (now) => now[0]?.payloadHash !== first!.payloadHash);
    assert.equal(second!.id, first!.id, "the request that waits took the new words");
    assert.equal((await held()).length, 1);
    await send("tasks.snooze", { taskId: first!.taskId, aside: true });
    const both = await ask("Third words", "r-3", (now) => now.length === 2);
    assert.equal(both.find((h) => h.id === first!.id)!.payloadHash, second!.payloadHash, "the one set aside is as the person left it");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
