// A running company for the tests of private words: an owner, Noah who may not open everything, one agent in the real engine, and a model that makes exactly the calls a test orders.
import assert from "node:assert/strict";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import { openerOf } from "../../modules/engine/projections.ts";
import { as, join } from "./people.ts";
import { modelled, ok, pumped } from "./model-space.ts";
import type { Who } from "./model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
export type Call = [name: string, args: Record<string, unknown>];
type Message = { role: string; content?: unknown };
type Vendor = Parameters<Parameters<typeof modelled>[0]>[3];
let n = 0;
export const key = (): { idempotencyKey: string } => ({ idempotencyKey: `reuse-${++n}` });

/** A step of an automation with this prompt answers with all it was given. */
export const REPEAT = "Repeat everything you were given.";
/** The model: a message "Order 7 please" makes the tool calls of order 7, one after another, and then says what the last one gave. A job in the background has no order and gets an empty answer. */
function obey(v: Vendor, gave: Map<string, string>): Map<string, Call[]> {
  const orders = new Map<string, Call[]>();
  v.script.shift = () => {
    const messages = (JSON.parse(v.requests.at(-1) ?? "{}") as { messages?: Message[] }).messages ?? [];
    const text = (m: Message): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
    if (messages.some((m) => m.role === "user" && text(m).includes(REPEAT))) return { text: messages.map(text).join("\n") };
    const at = messages.findLastIndex((m) => m.role === "user" && /Order \d+ please/.test(text(m)));
    if (at < 0) return { text: "{}" };
    const id = /Order (\d+) please/.exec(text(messages[at]!))![1]!;
    const calls = orders.get(id) ?? [];
    // in a channel the notes after a tool result name the order again: count from where it was first given
    const first = messages.findIndex((m) => m.role === "user" && text(m).includes(`Order ${id} please`));
    const results = messages.slice(first).filter((m) => m.role === "tool");
    const next = calls.flatMap(([name, args]) => [
      { name: "tool_search", args: { query: name } },
      { name, args },
    ])[results.length];
    if (!next) gave.set(id, results.map(text).join("\n"));
    return next ? { tool: next } : { text: `TOOL RESULT ${results.length > 0 ? text(results.at(-1)!) : "none"}` };
  };
  return orders;
}

export interface World {
  d: Daemon;
  owner: Who;
  noah: { id: string; token: string };
  agent: string;
  closed: string;
  orders: Map<string, Call[]>;
  /** What the calls of a finished order gave, by its number. */
  gave: Map<string, string>;
  ran: Array<{ session: string; thread: string }>;
}
export const world = (fn: (w: World) => Promise<void>): Promise<void> =>
  modelled(async (d, owner, _lead, v) => {
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const make = async (name: string, sharing: string): Promise<string> =>
      (await ok(d, owner.token, "agents.create", { name, role: "Helps", sharing })).agent.agentId;
    const agent = await make("Hand", "everyone");
    const closed = (
      await ok(d, owner.token, "tasks.create", {
        title: "Limit is 310k",
        assigned: { kind: "agent", id: await make("Diary", "me") },
      })
    ).task.id;
    assert.equal(
      (await as(d, noah.token)("tasks.get", { taskId: closed })).status,
      404,
      "Noah can not open the closed task",
    );
    const pool = openerOf()?.pool;
    assert.ok(pool, "the real engine is running");
    const ran: World["ran"] = [];
    const acquire = pool.acquire.bind(pool);
    pool.acquire = async (spec) => {
      // a person has two connections, and the small jobs after an answer would push out the one of the chat: here they are counted for somebody else
      const lease = await acquire(
        spec.threadId.startsWith("oneshot_") ? { ...spec, person: `${spec.person}-jobs` } : spec,
      );
      ran.push({ session: lease.id, thread: spec.threadId });
      return lease;
    };
    const gave: World["gave"] = new Map();
    await fn({ d, owner, noah, agent, closed, orders: obey(v, gave), gave, ran });
  });

/** Noah comes into a chat. An agent opens nothing closed while he is in it, so what it has to know it reads before. */
export const letIn = async (w: World, threadId: string): Promise<void> =>
  void (await ok(w.d, w.owner.token, "threads.members.add", { threadId, personId: w.noah.id }));
/** A chat of the owner with the agent, where it asks nothing; Noah is in it when it is a room. */
export async function chat(w: World, room = false): Promise<string> {
  const { threadId } = (await ok(w.d, w.owner.token, "chat.start", { kind: "chat", agentIds: [w.agent] })).thread;
  await ok(w.d, w.owner.token, "threads.set_mode", { threadId, mode: "never" });
  if (room) await letIn(w, threadId);
  return threadId;
}
export const bodies = async (w: World, token: string, threadId: string): Promise<string[]> =>
  (
    (await ok(w.d, token, "chat.messages.list", { threadId })) as unknown as { messages: Array<{ body?: string }> }
  ).messages.map((m) => String(m.body ?? ""));
const ANSWER = /TOOL RESULT|sent you the details privately|can not answer that here/;
/** Ask for the calls, and do not wait for the answer. Its number is given back. */
export async function order(w: World, threadId: string, ...calls: Call[]): Promise<string> {
  const id = String(++n);
  w.orders.set(id, calls);
  await ok(w.d, w.owner.token, "chat.post", {
    threadId,
    body: `Order ${id} please`,
    mentions: [{ kind: "agent", id: w.agent }],
  });
  return id;
}
export async function turn(w: World, threadId: string, ...calls: Call[]): Promise<string> {
  const before = (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b)).length;
  const id = await order(w, threadId, ...calls);
  return pumped(
    w.d,
    `the answer to order ${id}`,
    async () => (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b))[before] ?? null,
  );
}
/** The same in a channel, where the answer stands under the message: what the calls gave. */
export async function turnInChannel(w: World, threadId: string, ...calls: Call[]): Promise<string> {
  const id = await order(w, threadId, ...calls);
  return pumped(w.d, `the end of order ${id}`, async () => w.gave.get(id) ?? null);
}
/** The two chats' answers ran on one connection, and the chat named first opened it. */
export function shared(w: World, opener: string, other: string): void {
  const last = w.ran.findLast((r) => r.thread === other);
  assert.ok(last, "the second chat had an answer");
  assert.equal(
    w.ran.find((r) => r.session === last.session)?.thread,
    opener,
    `the second chat did not use the first one's connection: ${JSON.stringify(w.ran)}`,
  );
}
export const forNoah = (w: World, summary: string): Call => [
  "tasks_create",
  { title: "Prepare the call", summary, assigned: { kind: "person", id: w.noah.id }, ...key() },
];
export const noahsTasks = async (w: World): Promise<string> =>
  JSON.stringify((await as(w.d, w.noah.token)("tasks.list", { scope: "all", limit: 500 })).data);
export const NOT_OPEN = /not_open_to_everyone/;
/** An open channel with Noah in it, a closed one without, and the agent in both. */
export async function channels(w: World): Promise<{ open: string; shut: string; read: Call }> {
  const make = async (name: string, visibility: string, memberIds: string[]): Promise<string> =>
    (await ok(w.d, w.owner.token, "channels.create", { name, visibility, memberIds, agentIds: [w.agent] })).channel
      .mainThreadId;
  const [open, closed] = [await make("open", "public", [w.noah.id]), await make("closed", "invite", [])];
  await ok(w.d, w.owner.token, "threads.set_mode", { threadId: open, mode: "never" });
  await ok(w.d, w.owner.token, "chat.post", { threadId: closed, body: "Walk away at 310k" });
  return { open, shut: closed, read: ["chat_messages_list", { threadId: closed }] };
}
