// A refused hand-in ends a run only for the agent who holds the task: nobody else's refusal may stop somebody's automation (guard, 24 Dec).
import test from "node:test";
import assert from "node:assert/strict";
import { hostLog, newAgent, waitFor } from "./memory-live-kit.ts";
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../agent/src/turn-engine/types.ts";
import { ok, okAs, webhookWorld } from "./vault-turn-asker-kit.ts";

for (const [name, person, holder, inTaskChat] of [
  ["another agent of the same person", "usr_olivia", false, false],
  ["a colleague's agent", "usr_noah", false, false],
  ["the holding agent, asked in a private chat", "usr_olivia", true, false],
  ["another agent called into the task's own chat", "usr_olivia", false, true],
] as const) {
  test(`a refused hand-in by ${name} leaves the automation running`, async () => {
    const results: string[] = [];
    let privateChat = "";
    let victim = "";
    let sent = false;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    const open: OpenSession = async () => {
      const waiting = new Map<string, (r: { ok: boolean; content: unknown }) => void>();
      let n = 0;
      return {
        warm: true,
        async *send(input: TurnInput): AsyncGenerator<DriverEvent> {
          const call = async function* (tool: string, i: Record<string, unknown>): AsyncGenerator<DriverEvent, unknown> {
            const id = `h${++n}`;
            const p = new Promise<{ ok: boolean; content: unknown }>((r) => waiting.set(id, r));
            yield { type: "tool_call", id, name: tool, input: i };
            return await p;
          };
          const section = input.context?.sections.find((x) => x.id === "task")?.text ?? "";
          const mine = /taskId (tsk_[a-z0-9]+)/.exec(section)?.[1];
          const go = /GO (tsk_[a-z0-9]+)/.exec(JSON.stringify(input))?.[1];
          if (mine && /it is your turn/.test(section) && !go) {
            victim = mine;
            await held;
          } else if (go && !sent) {
            sent = true;
            yield* call("tool_search", { query: "chat_search" });
            yield* call("chat_search", { q: "Words" });
            // open it too: a search alone may leave the private words out
            yield* call("tool_search", { query: "threads_get" });
            yield* call("threads_get", { threadId: privateChat });
            yield* call("tool_search", { query: "task_submit" });
            results.push(JSON.stringify(yield* call("task_submit", { taskId: go, outputs: { note: "Looked" }, summary: "Looked" })));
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
      } as EngineSession;
    };
    const x = await webhookWorld(open);
    try {
      const agentId = holder
        ? x.agent.id
        : person === "usr_olivia"
          ? (await newAgent(x.d, "Other Helper")).id
          : String((await okAs(x.d, person, "agents.create", { name: "Noah helper", role: "You help." })).agent.agentId);
      const chat = await okAs(x.d, person, "chat.start", { kind: "chat", agentIds: [agentId], title: "Only mine" });
      await okAs(x.d, person, "chat.post", { threadId: chat.thread.threadId, body: "Words only I may read." });
      privateChat = String(chat.thread.threadId);
      const run = await x.fire("A new lead wrote in.", "hook-r");
      await waitFor(async () => victim || null, 60_000, () => hostLog(x.d));
      const askedIn = inTaskChat ? (await ok(x.d, "tasks.get", { taskId: victim })).task.threadId : chat.thread.threadId;
      await okAs(x.d, person, "chat.post", { threadId: askedIn, body: `GO ${victim}`, mentions: [{ kind: "agent", id: agentId }] });
      await waitFor(async () => results[0] ?? null, 90_000, () => hostLog(x.d));
      assert.match(results[0]!, /not open to everyone/, "refused for what it read");
      assert.notEqual(await x.status(run), "failed", "the run goes on");
      assert.equal((await ok(x.d, "tasks.get", { taskId: victim })).task.state, "doing", "the task stays with its agent");
      assert.doesNotMatch(await x.cards(), /could not hand in/, "no card");
    } finally {
      release();
      await x.w.stop();
    }
  });
}
