// On a booted server: an agent asks to be woken later and ends its turn. When what it waited for comes, its next turn starts by itself in the same chat, once, with the result and the note it left itself.
// Nothing is written in the name of the person it works for.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

interface Turn {
  threadId: string;
  body: string;
  notice: string;
  asker: string;
}
/** What the calls of this test give back, as far as it reads them. */
interface Out {
  thread: { threadId: string };
  channel: { mainThreadId: string };
  runId: string;
  messages: Array<{ author: { kind: string }; body?: string }>;
}
const waits = (d: Daemon): Array<{ id: string; status: string }> =>
  d.db!.all("SELECT id, status, summary, thread_id, started_by FROM runs_items WHERE kind = ? ORDER BY started_at DESC, id DESC", "wait") as never;

test("an agent that waits starts again in its chat when the thing happens, with its note, once", async () => {
  const dir = seededDir();
  const turns: Turn[] = [];
  const answers: unknown[] = [];
  const d = await boot(
    dir,
    scriptedModel(async function* (input: TurnInput, run: RunTool) {
      const body = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
      turns.push({ threadId: input.threadId, body, notice: input.notice ?? "", asker: String(input.asker ?? "") });
      const want = /^wait (\{.*\})$/.exec(body);
      if (want && !input.notice) {
        yield* run("tool_search", { query: "wait_for" });
        answers.push(yield* run("wait_for", JSON.parse(want[1]!)));
        yield { type: "text", text: "I wait." };
        return;
      }
      yield { type: "text", text: "Here I am." };
    }),
  );
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Out> => {
    const r = await call(d, cap, { idempotencyKey: `ww-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data as Out;
  };
  try {
    await connect(d);
    const agent = await makeAgent(d, "Waiter");
    const chat = async (): Promise<string> => (await ok("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
    const lines = async (threadId: string): Promise<Array<{ author: { kind: string }; body?: string }>> =>
      (await ok("chat.messages.list", { threadId })).messages;
    const quiet = (await ok("channels.create", { name: "supplier-news", visibility: "invite" })).channel;
    const look = async (): Promise<void> => {
      await d.hooks!.pump();
      await d.hooks!.runPeriodic("runs.sweep_waits");
      await d.hooks!.pump();
    };
    const ask = async (threadId: string, input: Record<string, unknown>): Promise<void> => {
      const before = waits(d).length;
      await ok("threads.set_mode", { threadId, mode: "auto" });
      await ok("chat.post", { threadId, body: `wait ${JSON.stringify(input)}` });
      await waitFor(
        async () => (waits(d).length > before && (await lines(threadId)).some((m) => m.body === "I wait.") ? true : null),
        20_000,
        () => `${JSON.stringify(answers)}\n${hostLog(d).slice(-2000)}`,
      );
    };
    const woke = (threadId: string): Turn[] => turns.filter((t) => t.threadId === threadId).slice(1);

    const forNews = await chat();
    const forJob = await chat();
    const forTime = await chat();
    await ask(forNews, { on: { event: "message.received", filter: { threadId: quiet.mainThreadId } }, note: "Send Olivia the total" });
    const job = String((await ok("runs.wait_for", { on: { event: "never.happens" }, threadId: quiet.mainThreadId })).runId);
    await ask(forJob, { on: { run: job }, note: "Read the result" });
    await ask(forTime, { on: { at: Date.now() + 1_500 }, note: "Water the plants" });
    assert.deepEqual([woke(forNews).length, woke(forJob).length], [0, 0], "nothing happened yet, so nobody starts");

    await ok("chat.post", { threadId: quiet.mainThreadId, body: "The parts are here" });
    await ok("runs.stop", { runId: job });
    const due: Array<[string, string]> = [
      [forNews, "Send Olivia the total"],
      [forJob, "Read the result"],
      [forTime, "Water the plants"],
    ];
    for (const [threadId, note] of due) {
      const t = await waitFor(
        async () => {
          await look();
          return woke(threadId)[0] ?? null;
        },
        20_000,
        () => `not woken for: ${note}\n${JSON.stringify({ chat: threadId, waits: waits(d) }, null, 1)}`,
      );
      assert.match(t.notice, new RegExp(note), "it is given the note it left itself");
      assert.equal(t.asker, "usr_olivia", "it goes on for the person it worked for");
      assert.doesNotMatch(t.notice, /The parts are here/, "it is told that a message came, not what it says");
    }
    await look();
    await look();
    assert.deepEqual([forNews, forJob, forTime].map((t) => woke(t).length), [1, 1, 1], "once");
    const people = (await lines(forNews)).filter((m) => m.author.kind === "person");
    assert.equal(people.length, 1, "nothing is written in the name of a person");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a wait that ends as the server stops starts the agent after the next start, once; a person's stop and a closed chat start nobody", async () => {
  const dir = seededDir();
  const turns: Turn[] = [];
  const model = scriptedModel(async function* (input: TurnInput, run: RunTool) {
    const body = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
    turns.push({ threadId: input.threadId, body, notice: input.notice ?? "", asker: String(input.asker ?? "") });
    const want = /^wait (\{.*\})$/.exec(body);
    if (want && !input.notice) {
      yield* run("tool_search", { query: "wait_for" });
      yield* run("wait_for", JSON.parse(want[1]!));
      yield { type: "text", text: "I wait." };
      return;
    }
    yield { type: "text", text: "Here I am." };
  });
  let d = await boot(dir, model);
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Out> => {
    const r = await call(d, cap, { idempotencyKey: `wx-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data as Out;
  };
  try {
    await connect(d);
    const agent = await makeAgent(d, "Waiter");
    const ask = async (input: Record<string, unknown>): Promise<{ threadId: string; runId: string }> => {
      const { threadId } = (await ok("chat.start", { kind: "chat", agentIds: [agent] })).thread;
      await ok("threads.set_mode", { threadId, mode: "auto" });
      const before = waits(d).length;
      await ok("chat.post", { threadId, body: `wait ${JSON.stringify(input)}` });
      await waitFor(
        async () =>
          waits(d).length > before && (await ok("chat.messages.list", { threadId })).messages.some((m) => m.body === "I wait.") ? true : null,
        20_000,
        () => hostLog(d).slice(-2000),
      );
      return { threadId, runId: waits(d).find((w) => (w as unknown as { thread_id: string }).thread_id === threadId)!.id };
    };
    const woke = (threadId: string): Turn[] => turns.filter((t) => t.threadId === threadId).slice(1);
    const soon = { on: { at: Date.now() + 4_000 } };
    const kept = await ask({ ...soon, note: "Go on after the restart" });
    const left = await ask({ ...soon, note: "The agent is gone from here" });
    const dropped = await ask({ on: { event: "never.happens" }, note: "Nobody wants this" });
    await ok("threads.remove_agent", { threadId: left.threadId, agentId: agent });
    await ok("runs.stop", { runId: dropped.runId });
    await waitFor(async () => (Date.now() > soon.on.at ? true : null));
    await d.hooks!.runPeriodic("runs.sweep_waits");
    const state = (id: string) => waits(d).find((w) => w.id === id)!.status;
    assert.deepEqual([state(kept.runId), state(left.runId), state(dropped.runId)], ["succeeded", "succeeded", "stopped"]);
    await d.stop();

    d = await boot(dir, model);
    const t = await waitFor(
      async () => {
        await d.hooks!.pump();
        return woke(kept.threadId)[0] ?? null;
      },
      20_000,
      () => hostLog(d).slice(-3000),
    );
    assert.match(t.notice, /Go on after the restart/);
    await d.stop();
    d = await boot(dir, model); // and one more start does not wake it again
    await d.hooks!.pump();
    await d.hooks!.pump();
    assert.equal(woke(kept.threadId).length, 1, "once");
    assert.equal(woke(left.threadId).length, 0, "the agent was taken out of that chat");
    assert.equal(woke(dropped.threadId).length, 0, "a person stopped that wait");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
