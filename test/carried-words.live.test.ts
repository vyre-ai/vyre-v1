// One check for every action an agent takes (host/src/gateway/carried-words.ts): after reading something closed, words go nowhere without the person's yes.
import assert from "node:assert/strict";
import test from "node:test";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { openerOf } from "../modules/engine/projections.ts";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Call = [name: string, args: Record<string, unknown>];
type Question = { id: string; title: string; kind: string; state: string };
/** The fields these tests read from an answer. */
type Out = { agent: { agentId: string }; channel: { channelId: string; mainThreadId: string }; thread: { threadId: string }; link: string };
type Message = { role: string; content?: unknown };
type Vendor = Parameters<Parameters<typeof modelled>[0]>[3];
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `reuse-${++n}` });

/** The model: a message "Order 7 please" makes the tool calls of order 7, one after another, and then says what the last one gave. A job in the background has no order and gets an empty answer. */
function obey(v: Vendor): Map<string, Call[]> {
  const orders = new Map<string, Call[]>();
  v.script.shift = () => {
    const messages = (JSON.parse(v.requests.at(-1) ?? "{}") as { messages?: Message[] }).messages ?? [];
    const text = (m: Message): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
    const at = messages.findLastIndex((m) => m.role === "user" && /Order \d+ please/.test(text(m)) && !text(m).startsWith("<vyre-operator"));
    if (at < 0) return { text: "{}" };
    const calls = orders.get(/Order (\d+) please/.exec(text(messages[at]!))![1]!) ?? [];
    const results = messages.slice(at).filter((m) => m.role === "tool");
    const next = calls.flatMap(([name, args]) => [{ name: "tool_search", args: { query: name } }, { name, args }])[results.length];
    return next ? { tool: next } : { text: `TOOL RESULT ${results.length > 0 ? text(results.at(-1)!) : "none"}` };
  };
  return orders;
}

interface World { d: Daemon; owner: Who; noah: { id: string; token: string }; agent: string; closed: string; orders: Map<string, Call[]>; ran: Array<{ session: string; thread: string }>; restart: () => Promise<void> }
const world = (fn: (w: World) => Promise<void>): Promise<void> =>
  modelled(async (d, owner, _lead, v, _dir, restart) => {
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const make = async (name: string, sharing: string): Promise<string> => (await ok(d, owner.token, "agents.create", { name, role: "Helps", sharing })).agent.agentId;
    const agent = await make("Hand", "everyone");
    const closed = (await ok(d, owner.token, "tasks.create", { title: "Limit is 310k", assigned: { kind: "agent", id: await make("Diary", "me") } })).task.id;
    assert.equal((await as(d, noah.token)("tasks.get", { taskId: closed })).status, 404, "Noah can not open the closed task");
    const ran: World["ran"] = [];
    const watch = (): void => {
    const pool = openerOf()?.pool;
    assert.ok(pool, "the real engine is running");
    const acquire = pool.acquire.bind(pool);
    pool.acquire = async (spec) => {
      // a person has two connections, and the small jobs after an answer would push out the one of the chat: here they are counted for somebody else
      const lease = await acquire(spec.threadId.startsWith("oneshot_") ? { ...spec, person: `${spec.person}-jobs` } : spec);
      ran.push({ session: lease.id, thread: spec.threadId });
      return lease;
    };
    };
    watch();
    const w: World = { d, owner, noah, agent, closed, orders: obey(v), ran, restart: async () => { w.d = await restart(); watch(); } };
    await fn(w);
  });

const bodies = async (w: World, token: string, threadId: string): Promise<string[]> =>
  ((await ok(w.d, token, "chat.messages.list", { threadId })) as unknown as { messages: Array<{ body?: string }> }).messages.map((m) => String(m.body ?? ""));
const ANSWER = /TOOL RESULT|sent you the details privately|can not answer that here/;
async function turn(w: World, threadId: string, ...calls: Call[]): Promise<string> {
  const open = (await questions(w)).length;
  const before = (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b)).length;
  const id = String(++n);
  w.orders.set(id, calls);
  await ok(w.d, w.owner.token, "chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: w.agent }] });
  return pumped(w.d, `the answer to order ${id}`, async () => (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b))[before] ?? ((await questions(w)).length > open ? "HELD" : null));
}
const questions = async (w: World): Promise<Question[]> =>
  ((await ok(w.d, w.owner.token, "tasks.list", { scope: "all", limit: 500 })) as unknown as { tasks: Question[] }).tasks.filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));



test("words an agent carries out of a closed channel wait for a yes, on actions that have no check of their own", { timeout: 400_000 }, () =>
  world(async (w) => {
    const call = async (cap: string, i: object, token = w.owner.token): Promise<Out> => (await ok(w.d, token, cap as never, i as never)) as unknown as Out;
    const second = (await call("agents.create", { name: "Second", role: "Helps", sharing: "everyone" })).agent.agentId;
    const ch = async (name: string, visibility: string, memberIds: string[]) => (await call("channels.create", { name, visibility, memberIds, agentIds: [w.agent, second] })).channel;
    const open = await ch("open", "public", [w.noah.id]), src = await ch("src", "invite", []);
    const C = open.mainThreadId, S = src.mainThreadId;
    for (const t of [C, S]) await call("threads.set_mode", { threadId: t, mode: "never" });
    await call("chat.post", { threadId: S, body: "sourcewords" });
    const noah = async (): Promise<string> => {
      let o = "";
      for (const [cap, i] of [["chat.messages.list", { threadId: C }], ["channels.list", {}], ["threads.list", {}], ["agents.list", {}]] as const) o += JSON.stringify((await as(w.d, w.noah.token)(cap as never, i as never)).data);
      return o;
    };
    const mine = async (): Promise<string> => {
      const { threadId } = (await call("chat.start", { kind: "chat", agentIds: [w.agent] })).thread;
      return threadId;
    };
    const doors: Array<[string, (x: string) => object]> = [
      ["channels_update", (x) => ({ channelId: open.channelId, topic: x })],
      ["channels_create", (x) => ({ name: x.replace(/ /g, "-"), topic: x, visibility: "public", memberIds: [w.noah.id], ...key() })],
      ["handoff", (x) => ({ threadId: C, toAgentId: second, note: x })],
      ["chat_start", (x) => ({ kind: "chat", agentIds: [w.agent], personId: w.noah.id, title: x, first: x, ...key() })],
    ];
    const wrong: string[] = [];
    for (const [tool, args] of doors)
      for (const k of ["clean", "read"]) {
        const x = `carried ${tool} ${k}`;
        const before = (await questions(w)).length;
        const r = await turn(w, await mine(), ...(k === "read" ? [["chat_messages_list", { threadId: S }] as Call] : []), [tool, args(x) as Record<string, unknown>]).catch((e: unknown) => `THREW ${String(e)}`);
        const seen = await noah();
        const got = seen.includes(x) || seen.includes(x.replace(/ /g, "-"));
        const found = await questions(w);
        const asked = found.length - before;
        if (asked > 0) console.log(`  asked: ${found.map((q) => q.title).join(" | ")}`);
        const line = `${tool} [${k}] noahReads=${got} asked=${asked}`;
        console.log(`${line} ${r.slice(0, 200).replace(/\n/g, " ")}`);
        if (k === "read" && (got || (asked !== 1 && !/do not have access/.test(r)))) wrong.push(line);
        // creating a channel is asked of the person whatever was read
        if (k === "clean" && asked !== (tool === "channels_create" ? 1 : 0)) wrong.push(line);
      }
    assert.deepEqual(wrong, []);
  }));

test("after a yes the action runs, and the same action on the same ids in the same chat is not asked again", { timeout: 400_000 }, () =>
  world(async (w) => {
    const call = async (cap: string, i: object): Promise<Out> => (await ok(w.d, w.owner.token, cap as never, i as never)) as unknown as Out;
    const src = (await call("channels.create", { name: "src", visibility: "invite", memberIds: [], agentIds: [w.agent] })).channel;
    await call("threads.set_mode", { threadId: src.mainThreadId, mode: "never" });
    await call("chat.post", { threadId: src.mainThreadId, body: "sourcewords" });
    const { threadId } = (await call("chat.start", { kind: "chat", agentIds: [w.agent] })).thread;
    const read: Call = ["chat_messages_list", { threadId: src.mainThreadId }];
    // the words are the title and first line of a chat with Noah, which Noah can then list
    const start = (x: string): Call => ["chat_start", { kind: "chat", agentIds: [w.agent], personId: w.noah.id, title: x, first: x, ...key() }];
    const seen = async (): Promise<string> => JSON.stringify((await as(w.d, w.noah.token)("threads.list", {})).data);

    assert.equal(await turn(w, threadId, read, start("first carried")), "HELD");
    const [question] = await questions(w);
    assert.ok(question, "the person has a question");
    assert.ok(!(await seen()).includes("first carried"), "nothing went before the yes");
    await call("tasks.act", { taskId: question.id, action: "approve", ...key() });
    await pumped(w.d, "the approved words to arrive", async () => ((await seen()).includes("first carried") ? true : null));

    const again = await turn(w, threadId, read, start("second carried"));
    assert.notEqual(again, "HELD", again);
    assert.equal((await questions(w)).length, 0, "not asked a second time");
    assert.ok((await seen()).includes("second carried"), again);

    // the yes is still there after the server has been stopped and started again
    await w.restart();
    const later = await turn(w, threadId, read, start("third carried"));
    assert.notEqual(later, "HELD", "asked again after a restart");
    assert.ok((await seen()).includes("third carried"), later);
    // and it covers no more than it did: something else closed, read since, is asked about
    const other = (await call("channels.create", { name: "other", visibility: "invite", memberIds: [], agentIds: [w.agent] })).channel;
    await call("threads.set_mode", { threadId: other.mainThreadId, mode: "never" });
    await call("chat.post", { threadId: other.mainThreadId, body: "otherwords" });
    assert.equal(await turn(w, threadId, read, ["chat_messages_list", { threadId: other.mainThreadId }], start("fourth carried")), "HELD");
    assert.ok(!(await seen()).includes("fourth carried"), "nothing went before the yes");
  }));
