// On a booted server: the three times an agent's wait ends and the agent must not simply start. It is paused (it starts when it is turned on again, once), its channel was archived (nobody starts there), or a
// message of the person already started it and that same message ended the wait (it does not start a second time).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";

interface Turn {
  threadId: string;
  body: string;
  notice: string;
  asker: string;
}
interface Out {
  thread: { threadId: string };
  channel: { channelId: string; mainThreadId: string };
}

test("a wait that ends for a paused agent, in an archived channel, or by a message that already started the agent", async () => {
  const dir = seededDir();
  const turns: Turn[] = [];
  const d = await boot(
    dir,
    scriptedModel(async function* (input: TurnInput, run: RunTool) {
      const body = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
      turns.push({ threadId: input.threadId, body, notice: input.notice ?? "", asker: String(input.asker ?? "") });
      const want = /wait (\{.*\})$/.exec(body);
      if (want && !input.notice) {
        yield* run("tool_search", { query: "wait_for" });
        yield* run("wait_for", JSON.parse(want[1]!));
        yield { type: "text", text: "I wait." };
        return;
      }
      yield { type: "text", text: "Here I am." };
    }),
  );
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Out> => {
    const r = await call(d, cap, { idempotencyKey: `wh-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data as Out;
  };
  const waits = (): Array<{ status: string }> =>
    d.db!.all("SELECT status FROM runs_items WHERE kind = ?", "wait") as never;
  const look = async (): Promise<void> => {
    await d.hooks!.pump();
    await d.hooks!.runPeriodic("runs.sweep_waits");
    await d.hooks!.pump();
  };
  const settled = async (): Promise<void> => {
    await look();
    await waitFor(
      async () => {
        await look();
        const busy = d.db!.all("SELECT 1 FROM engine_thread_queue WHERE state IN ('queued', 'running', 'stopping')");
        return busy.length === 0 ? true : null;
      },
      20_000,
      () => hostLog(d).slice(-2000),
    );
  };
  const of = (threadId: string): Turn[] => turns.filter((t) => t.threadId === threadId);
  const ask = async (threadId: string, agentId: string, input: Record<string, unknown>): Promise<void> => {
    const before = waits().length;
    await ok("threads.set_mode", { threadId, mode: "auto" });
    await ok("chat.post", {
      threadId,
      body: `wait ${JSON.stringify(input)}`,
      mentions: [{ kind: "agent", id: agentId }],
    });
    await waitFor(
      async () => (waits().length > before ? true : null),
      20_000,
      () => `${JSON.stringify(turns)}\n${hostLog(d).slice(-2000)}`,
    );
    await settled();
  };
  const chat = async (agent: string): Promise<string> =>
    (await ok("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
  try {
    await connect(d);
    const news = (await ok("channels.create", { name: "supplier-news", visibility: "invite" })).channel.mainThreadId;
    const onNews = { event: "message.received", filter: { threadId: news } };

    // paused: two waits of one chat end while it sleeps
    const sleeper = await makeAgent(d, "Sleeper");
    const asleep = await chat(sleeper);
    await ask(asleep, sleeper, { on: onNews, note: "Send Olivia the total" });
    await ask(asleep, sleeper, { on: onNews, note: "Water the plants" });
    await ok("agents.pause", { agentId: sleeper, reason: "Holiday" });

    // archived
    const crier = await makeAgent(d, "Crier");
    const old = (await ok("channels.create", { name: "old-orders", visibility: "invite", agentIds: [crier] })).channel;
    await ask(old.mainThreadId, crier, { on: onNews, note: "Tell the channel" });
    await ok("channels.archive", { channelId: old.channelId });

    const before = [of(asleep).length, of(old.mainThreadId).length];
    await ok("chat.post", { threadId: news, body: "The parts are here" });
    await settled();
    assert.equal(waits().filter((w) => w.status === "succeeded").length, 3, "all three waits ended");
    assert.deepEqual(
      [of(asleep).length, of(old.mainThreadId).length],
      before,
      "nobody starts while paused or archived",
    );

    await ok("agents.resume", { agentId: sleeper });
    const back = await waitFor(
      async () => {
        await look();
        return of(asleep)[before[0]!] ?? null;
      },
      20_000,
      () => `turned on again, but the agent never started\n${hostLog(d).slice(-2000)}`,
    );
    await settled();
    assert.match(back.notice, /Send Olivia the total/, "it is given the note it left itself");
    assert.match(back.notice, /Water the plants/, "and that of the other wait");
    assert.equal(back.asker, "usr_olivia");
    assert.equal(of(asleep).length, before[0]! + 1, "two waits, one start");
    await ok("agents.pause", { agentId: sleeper });
    await ok("agents.resume", { agentId: sleeper });
    await settled();
    assert.equal(of(asleep).length, before[0]! + 1, "paused and turned on once more: nothing is left to start");
    assert.equal(of(old.mainThreadId).length, before[1], "still nobody in the archived channel");

    // the message that ends the wait is also the one the agent answers
    const helper = await makeAgent(d, "Buyer");
    const own = await chat(helper);
    await ask(own, helper, { on: { event: "message.received", filter: { threadId: own } }, note: "Order the parts" });
    const had = of(own).length;
    await ok("chat.post", { threadId: own, body: "Yes, go on", mentions: [{ kind: "agent", id: helper }] });
    await settled();
    assert.equal(waits().filter((w) => w.status === "succeeded").length, 4, "the message ended the wait");
    await settled();
    assert.deepEqual(
      of(own)
        .slice(had)
        .map((t) => t.body),
      ["Yes, go on"],
      "one message, one turn",
    );
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
