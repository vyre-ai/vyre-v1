// An automation whose agent may not hand its work in must not hang: the run ends failed at once, with the reason, and the person it runs for gets a card (lead, 24 Dec).
import test from "node:test";
import assert from "node:assert/strict";
import { hostLog, waitFor } from "./memory-live-kit.ts";
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../agent/src/turn-engine/types.ts";
import { ok, webhookWorld } from "./vault-turn-asker-kit.ts";

test("a refused hand-in ends the run as failed at once, and the owner is told why", async () => {
  const waiting = new Map<string, (r: { ok: boolean; content: unknown }) => void>();
  const results: string[] = [];
  let privateChat = "";
  const open: OpenSession = async () =>
    ({
      warm: true,
      async *send(input: TurnInput): AsyncGenerator<DriverEvent> {
        let n = 0;
        const call = async function* (name: string, i: Record<string, unknown>): AsyncGenerator<DriverEvent, unknown> {
          const id = `h${++n}`;
          const p = new Promise<{ ok: boolean; content: unknown }>((r) => waiting.set(id, r));
          yield { type: "tool_call", id, name, input: i };
          return await p;
        };
        const section = input.context?.sections.find((x) => x.id === "task")?.text ?? "";
        const taskId = /taskId (tsk_[a-z0-9]+)/.exec(section)?.[1];
        if (taskId && /it is your turn/.test(section) && /Triage/.test(section)) {
          yield* call("tool_search", { query: "chat_search" });
          results.push(JSON.stringify(yield* call("chat_search", { q: "Words" })).slice(0, 300));
          // open it too: a search alone may leave the private words out
          yield* call("tool_search", { query: "threads_get" });
          yield* call("threads_get", { threadId: privateChat });
          results.push(JSON.stringify(yield* call("task_submit", { taskId, outputs: { note: "Looked" }, summary: "Looked" })).slice(0, 300));
        }
        yield { type: "text", text: "Done." };
        yield { type: "done" };
      },
      sendToolResult(callId: string, result: { ok: boolean; content: unknown }) {
        waiting.get(callId)?.(result);
      },
      inject() {},
      async cancel() {},
      async close() {},
    }) as EngineSession;
  const x = await webhookWorld(open);
  try {
    const chat = await ok(x.d, "chat.start", { kind: "chat", agentIds: [x.agent.id], title: "Only mine" });
    await ok(x.d, "chat.post", { threadId: String(chat.thread.threadId), body: "Words only I may read." });
    privateChat = String(chat.thread.threadId);
    const run = await x.fire("A new lead wrote in.", "hook-r");
    await waitFor(
      async () => ((await x.status(run)) === "failed" ? true : null),
      60_000,
      () => `${hostLog(x.d)} ${results.join(" / ")}`,
    );
    const got = (await ok(x.d, "runs.get", { runId: run })).run as { waitReason?: string };
    assert.equal(got.waitReason, undefined, "nothing is waited for");
    const cards = await waitFor(
      async () => {
        const s = await x.cards();
        return /could not hand in/.test(s) ? s : null;
      },
      20_000,
      () => hostLog(x.d),
    );
    assert.match(cards, /not everyone/, "the card says why");
    // the run is failed first and its task taken back just after, so wait for that
    type Listed = Array<{ kind: string; state: string }>;
    let tasks: Listed = [];
    await waitFor(
      async () => {
        tasks = (await ok(x.d, "tasks.list", { scope: "run", runId: run })).tasks as Listed;
        return tasks.every((t) => t.kind !== "work" || t.state !== "doing") ? true : null;
      },
      10_000,
      () => `no task stays as being worked on: ${JSON.stringify(tasks)} ${hostLog(x.d)}`,
    );
    assert.ok(tasks.some((t) => t.kind === "work"), "the run's own task is in the list");
  } finally {
    await x.w.stop();
  }
});
