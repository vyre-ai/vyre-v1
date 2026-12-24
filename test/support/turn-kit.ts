// One agent, one tool, on a running Vyre: ask it to run a tool in its chat, and get its answer or the question a person has to answer.
import assert from "node:assert/strict";
import { call, waitFor } from "../memory-live-kit.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";

let n = 0;
export async function ok<T>(d: Daemon, cap: string, input: Record<string, unknown>): Promise<T> {
  const r = await call(d, cap, { idempotencyKey: `tk-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
  return r.data as T;
}
export interface Hold {
  taskId: string;
  capName: string;
}
interface Msg {
  author?: { kind?: string };
  body?: string;
}
export const holds = async (d: Daemon): Promise<Hold[]> =>
  (await ok<{ holds: Hold[] }>(d, "gate.holds.list", { states: ["held"] })).holds;
export async function chat(d: Daemon, agentId: string, mode: string): Promise<string> {
  const { thread } = await ok<{ thread: { threadId: string } }>(d, "chat.start", { kind: "chat", agentIds: [agentId] });
  await ok(d, "threads.set_mode", { threadId: thread.threadId, mode });
  return thread.threadId;
}
/** One tool, and what came of it: the agent's answer, or the question a person has to answer. */
export async function turn(d: Daemon, threadId: string, id: string, tool: string, input: unknown): Promise<string | Hold> {
  const said = async (): Promise<string[]> =>
    (await ok<{ messages: Msg[] }>(d, "chat.messages.list", { threadId })).messages
      .filter((m) => m.author?.kind === "agent" && m.body?.startsWith("TOOL RESULT"))
      .map((m) => m.body ?? "");
  const before = (await said()).length;
  // an older question may still stand in the list: only a new one is the answer to this turn
  const waiting = new Set((await holds(d)).map((h) => h.taskId));
  await ok(d, "chat.post", { threadId, body: `TOOL ${tool} ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id }] });
  return waitFor(async () => {
    await d.hooks?.pump?.();
    const s = await said();
    if (s.length > before) return s.at(-1) ?? null;
    return (await holds(d)).find((h) => !waiting.has(h.taskId)) ?? null;
  });
}
