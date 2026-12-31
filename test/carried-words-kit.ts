// The world of the live carried-words tests: a stand-in model that obeys numbered orders, a closed channel, and Noah who is shut out of it.
import assert from "node:assert/strict";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { openerOf } from "../modules/engine/projections.ts";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
export type Call = [name: string, args: Record<string, unknown>];
export type Task = { id: string; kind: string; state: string; title: string };
export type Opened = { task: { threadId: string; blocks: Array<{ data?: { cap?: string } }> } };
export type Channel = { channelId: string; mainThreadId: string };
type Message = { role: string; content?: unknown };
type Vendor = Parameters<Parameters<typeof modelled>[0]>[3];
let n = 0;
/** A new order number. */
export const nextOrder = (): string => String(++n);
export const key = (): { idempotencyKey: string } => ({ idempotencyKey: `reuse-${++n}` });

/** An order the model never finishes answering: the turn runs until somebody stops it. */
export const HELD: Call = ["held", {}];
/** The model: a message "Order 7 please" makes the tool calls of order 7, one after another, and then says what the last one gave. A job in the background has no order and gets an empty answer. */
export function obey(v: Vendor): Map<string, Call[]> {
  const orders = new Map<string, Call[]>();
  v.script.shift = () => {
    const messages = (JSON.parse(v.requests.at(-1) ?? "{}") as { messages?: Message[] }).messages ?? [];
    const text = (m: Message): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
    const mine = (m: Message): boolean => m.role === "user" && /Order \d+ please/.test(text(m));
    const plain = messages.findLastIndex((m) => mine(m) && !text(m).startsWith("<vyre-operator"));
    const last = plain >= 0 ? plain : messages.findLastIndex(mine);
    const at = last < 0 ? -1 : messages.findIndex((m) => mine(m) && text(m).includes(/Order \d+ please/.exec(text(messages[last]!))![0]));
    if (at < 0) return { text: "{}" };
    const calls = orders.get(/Order (\d+) please/.exec(text(messages[at]!))![1]!) ?? [];
    if (calls[0] === HELD) return { hold: true };
    const results = messages.slice(at).filter((m) => m.role === "tool");
    const next = calls.flatMap(([name, args]) => [{ name: "tool_search", args: { query: name } }, { name, args }])[results.length];
    // "$ME" in an order is the id of the chat the model is in, as its instructions say it
    const me = /threadId (thr_[0-9a-f]+)\. This is/.exec(messages.map(text).join(" "))?.[1] ?? "";
    if (next) next.args = JSON.parse(JSON.stringify(next.args).replaceAll("$ME", me)) as Record<string, unknown>;
    return next ? { tool: next } : { text: `TOOL RESULT ${results.length > 0 ? text(results.at(-1)!) : "none"}` };
  };
  return orders;
}

export interface World { d: Daemon; owner: Who; noah: { id: string; token: string }; agent: string; closed: string; orders: Map<string, Call[]>; ran: Array<{ session: string; thread: string }> }
export const world = (fn: (w: World) => Promise<void>): Promise<void> =>
  modelled(async (d, owner, _lead, v) => {
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const make = async (name: string, sharing: string): Promise<string> => (await ok(d, owner.token, "agents.create", { name, role: "Helps", sharing })).agent.agentId;
    const agent = await make("Hand", "everyone");
    const closed = (await ok(d, owner.token, "tasks.create", { title: "Limit is 310k", assigned: { kind: "agent", id: await make("Diary", "me") } })).task.id;
    assert.equal((await as(d, noah.token)("tasks.get", { taskId: closed })).status, 404, "Noah can not open the closed task");
    const pool = openerOf()?.pool;
    assert.ok(pool, "the real engine is running");
    const ran: World["ran"] = [];
    const acquire = pool.acquire.bind(pool);
    pool.acquire = async (spec) => {
      // a person has two connections, and the small jobs after an answer would push out the one of the chat: here they are counted for somebody else
      const lease = await acquire(spec.threadId.startsWith("oneshot_") ? { ...spec, person: `${spec.person}-jobs` } : spec);
      ran.push({ session: lease.id, thread: spec.threadId });
      return lease;
    };
    await fn({ d, owner, noah, agent, closed, orders: obey(v), ran });
  });

/** A chat of the owner with the agent, where it asks nothing; Noah is in it when it is a room. */
export async function chat(w: World, room = false): Promise<string> {
  const { threadId } = (await ok(w.d, w.owner.token, "chat.start", { kind: "chat", agentIds: [w.agent] })).thread;
  await ok(w.d, w.owner.token, "threads.set_mode", { threadId, mode: "never" });
  if (room) await ok(w.d, w.owner.token, "threads.members.add", { threadId, personId: w.noah.id });
  return threadId;
}
export const bodies = async (w: World, token: string, threadId: string): Promise<string[]> =>
  ((await ok(w.d, token, "chat.messages.list", { threadId })) as unknown as { messages: Array<{ body?: string }> }).messages.map((m) => String(m.body ?? ""));
export const ANSWER = /TOOL RESULT|sent you the details privately|can not answer that here/;
export async function turn(w: World, threadId: string, ...calls: Call[]): Promise<string> {
  const open0 = (await qs(w)).length;
  const before = (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b)).length;
  const id = String(++n);
  w.orders.set(id, calls);
  await ok(w.d, w.owner.token, "chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: w.agent }] });
  return pumped(w.d, `the answer to order ${id}`, async () => (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b))[before] ?? ((await qs(w)).length > open0 ? 'HELD' : null));
}



/** The open questions as one person sees them: a question is read by whoever it was put to and whoever caused it, so by default the owner's own. */
export const qs = async (w: World, token = w.owner.token): Promise<Task[]> => ((await ok(w.d, token, "tasks.list", { scope: "all", limit: 500 })) as unknown as { tasks: Task[] }).tasks.filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));
/** What each open question would do, if allowed. */
export const asked = async (w: World, token = w.owner.token): Promise<string[]> =>
  Promise.all((await qs(w, token)).map(async (t) => String(((await ok(w.d, token, "tasks.get" as never, { taskId: t.id } as never)) as unknown as Opened).task.blocks[0]?.data?.cap)));
export async function setup(w: World) {
  const call = async <T = unknown>(cap: string, i: object, token = w.owner.token): Promise<T> => (await ok(w.d, token, cap as never, i as never)) as unknown as T;
  const mia = await join(w.d, as(w.d, w.owner.token), "Member", "mia", "Mia");
  const ch = async (name: string, visibility: string, memberIds: string[]) => (await call<{ channel: Channel }>("channels.create", { name, visibility, memberIds, agentIds: [w.agent] })).channel;
  const open = await ch("open", "public", [w.noah.id]);
  const src = await ch("src", "invite", [mia.id]);
  const src2 = await ch("srctwo", "invite", [mia.id]);
  const secret = (await call<{ message: { messageId: string } }>("chat.post", { threadId: src.mainThreadId, body: "sourcewords one" }, w.owner.token)).message.messageId;
  await call("chat.post", { threadId: src2.mainThreadId, body: "sourcewords two" }, w.owner.token);
  assert.notEqual((await as(w.d, w.noah.token)("chat.messages.list", { threadId: src.mainThreadId })).status, 200, "Noah is shut out of the source");
  const noah = async (): Promise<string> => {
    let o = "";
    for (const [cap, i] of [["chat.messages.list", { threadId: open.mainThreadId }], ["chat.messages.list", { threadId: src.mainThreadId }], ["channels.list", {}], ["threads.list", {}], ["agents.list", {}]] as const) o += JSON.stringify((await as(w.d, w.noah.token)(cap as never, i as never)).data ?? null);
    return o;
  };
  return { call, mia, open, src, src2, secret, noah };
}
export const carry = (w: World, x: string): Call => ["chat_start", { kind: "chat", agentIds: [w.agent], personId: w.noah.id, title: x, first: x, ...key() }];
export const fresh = async (w: World): Promise<string> => (await ok(w.d, w.owner.token, "chat.start", { kind: "chat", agentIds: [w.agent] })).thread.threadId;

export const helperOf = async (w: World, c: string): Promise<Array<{ threadId: string }>> => ((await ok(w.d, w.owner.token, "chat.helpers.list" as never, { threadId: c } as never)) as unknown as { helpers?: Array<{ threadId: string }> }).helpers ?? [];
export const start = (c: string, order: string, extra = ""): Call => ["sub_task_model", { threadId: c, title: `helper ${order}`, instruction: `Order ${order} please ${extra}`, ...key() }];
export const settle = (w: World, what: string, f: () => Promise<boolean>): Promise<unknown> => pumped(w.d, what, async () => ((await f()) ? true : null));
