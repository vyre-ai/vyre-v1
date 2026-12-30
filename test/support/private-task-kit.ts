// What the live tests of a private task being filed in a project share: a Space with a private and a shared agent, and a model that makes one planned call for each message.
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir, waitFor } from "../memory-live-kit.ts";
import { okAs, PEOPLE, providerFetch } from "../vault-turn-asker-kit.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";

export type J = Record<string, unknown>;
type Result = { ok: boolean; content: unknown };
export const [noah, owner] = ["usr_noah", "usr_olivia"] as const;

/** The model: what it calls in the turn a message starts, by the words of the message. It finds a tool before it calls it, as a model does. */
const plans = new Map<string, { tool: string; input: J }>();
const answers = new Map<string, Result>();
const engine = (async () => {
  const waiting = new Map<string, (r: Result) => void>();
  return {
    warm: true,
    async *send(input: { trigger?: { body?: string } }) {
      const body = String(input.trigger?.body ?? "").split("\n\n[Attached: ")[0]!;
      const plan = plans.get(body);
      plans.delete(body);
      if (plan) {
        for (const [id, name, args] of [["c0", "tool_search", { query: plan.tool.replaceAll("_", " ") }], ["c1", plan.tool, plan.input]] as const) {
          const got = new Promise<Result>((resolve) => waiting.set(id, resolve));
          yield { type: "tool_call", id, name, input: args };
          const r = await got;
          if (id === "c1") answers.set(body, r);
        }
      }
      // "and tell us": the model repeats what it read, as its answer in the chat
      yield { type: "text", text: body.includes("and tell us") ? JSON.stringify(answers.get(body)?.content ?? null) : "Fine." };
      yield { type: "done" };
    },
    sendToolResult(id: string, r: Result) { waiting.get(id)?.(r); },
    inject() {}, async cancel() {}, async close() {},
  };
}) as never;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
let n = 0;
export const key = (): string => `ptf${++n}`;
export const raw = async (d: Daemon, who: string, cap: string, input: J): Promise<{ status: number; text: string }> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify(input) });
  return { status: r.status, text: await r.text() };
};
export const settle = async (d: Daemon): Promise<void> => {
  for (let k = 0; k < 8; k++) {
    clock.t += 1000;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
};

export async function space() {
  const d = await boot(seededDir(), engine, undefined, { providerFetch, session } as never);
  await connect(d);
  const agent = async (name: string, sharing: string): Promise<string> =>
    (await okAs(d, owner, "agents.create", { name, role: "Helps", sharing, idempotencyKey: key() })).agent.agentId as string;
  const project = async (title: string): Promise<string> =>
    (await okAs(d, owner, "projects.create", { type: "project", title, idempotencyKey: key() })).recordId as string;
  const holds = async (): Promise<J[]> => (await okAs(d, owner, "gate.holds.list", { states: ["held"] })).holds as J[];
  return {
    d, project, holds,
    diary: await agent("Diary", "me"),
    team: await agent("Team", "everyone"),
    garden: await project("Garden"),
    make: async (title: string, to: J, more: J = {}): Promise<string> =>
      (await okAs(d, owner, "tasks.create", { title, assigned: to, ...more, idempotencyKey: key() })).task.id as string,
    filed: (id: string): unknown => (d.db!.all("SELECT record_id AS r FROM tasks_core WHERE id = ?", id) as J[])[0]!["r"],
    opens: async (id: string): Promise<boolean> => (await raw(d, noah, "tasks.get", { taskId: id })).status === 200,
    chat: async (agentId: string, mode: "auto" | "never" = "auto"): Promise<string> => {
      const threadId = (await okAs(d, owner, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: key() })).thread.threadId as string;
      await okAs(d, owner, "threads.set_mode", { threadId, mode, idempotencyKey: key() });
      return threadId;
    },
    /** The owner writes `body`, the agent answers it with one call: its answer, or the hold it waits on. */
    turn: async (threadId: string, agentId: string, body: string, tool: string, input: J, more: J = {}): Promise<{ held: J } | { done: Result }> => {
      const before = new Set((await holds()).map((h) => h["taskId"]));
      plans.set(body, { tool, input: { ...input, idempotencyKey: key() } });
      await okAs(d, owner, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }], ...more, idempotencyKey: key() });
      return waitFor(async () => {
        await d.hooks?.pump?.();
        const held = (await holds()).find((h) => !before.has(h["taskId"]));
        if (held) return { held };
        const done = answers.get(body);
        return done ? { done } : null;
      });
    },
  };
}
export const wasHeld = (r: { held: J } | { done: Result }, why: string): J => {
  assert.ok("held" in r, `${why}: it went through without a person: ${JSON.stringify(r).slice(0, 400)}`);
  return r.held;
};
/** A call over the API that waits for a person: 202, and a hold to answer. */
export const waits = (r: { status: number; text: string }, why: string): void => {
  assert.equal(r.status, 202, `${why}: ${r.status} ${r.text}`);
  assert.equal(JSON.parse(r.text).data.status, "held", `${why}: ${r.text}`);
};
export const wentThrough = (r: { held: J } | { done: Result }, why: string): void => assert.ok("done" in r && r.done.ok, `${why}: ${JSON.stringify(r).slice(0, 400)}`);
