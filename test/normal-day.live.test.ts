// A normal day in a company with two members and a guest who is in one channel asks nothing extra: after each everyday lookup an agent writes, and the one check for carried words (gateway/carried-words.ts) stays quiet.
import assert from "node:assert/strict";
import test from "node:test";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { joinGuest } from "./guest-channel-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Call = [name: string, args: Record<string, unknown>];
type Message = { role: string; content?: unknown };
type Vendor = Parameters<Parameters<typeof modelled>[0]>[3];
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `day-${++n}` });

/** The model: "Order 7 please" makes the tool calls of order 7, one after another, and then says what every one of them gave. */
function obey(v: Vendor): Map<string, Call[]> {
  const orders = new Map<string, Call[]>();
  v.script.shift = () => {
    const messages = (JSON.parse(v.requests.at(-1) ?? "{}") as { messages?: Message[] }).messages ?? [];
    const text = (m: Message): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
    const at = messages.findLastIndex((m) => m.role === "user" && /^Order \d+ please/.test(text(m)));
    if (at < 0) return { text: "{}" };
    const calls = orders.get(/Order (\d+) please/.exec(text(messages[at]!))![1]!) ?? [];
    const results = messages.slice(at).filter((m) => m.role === "tool");
    const next = calls.flatMap(([name, args]) => [{ name: "tool_search", args: { query: name } }, { name, args }])[results.length];
    return next ? { tool: next } : { text: `TOOL RESULT ${results.filter((_, i) => i % 2 === 1).map((m) => text(m).slice(0, 300)).join(" ## ")}` };
  };
  return orders;
}

test("a normal day with two members and a guest in one channel: no lookup makes a later write wait for a yes", { timeout: 900_000 }, () =>
  modelled(async (d, owner, _lead, v) => {
    const orders = obey(v);
    const call = async (cap: string, i: object = {}, token = owner.token): Promise<Any> => (await ok(d, token, cap as never, i as never)) as Any;
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const agent: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
    const open = (await call("channels.create", { name: "general", visibility: "public", memberIds: [noah.id], agentIds: [agent], ...key() })).channel;
    await call("chat.post", { threadId: open.mainThreadId, body: "Morning all", ...key() });
    await call("chat.post", { threadId: open.mainThreadId, body: "Morning", ...key() }, noah.token);
    const made = await call("records.create", { type: "contact", fields: { name: "Fox Ltd" }, ...key() });
    const recordId: string = made.record.id;
    // nearly every firm has a guest: this one is in one channel and nowhere else
    const partners = (await call("channels.create", { name: "partners", visibility: "public", memberIds: [], agentIds: [agent], ...key() })).channel;
    const link: string = (await call("threads.invite_guest", { threadId: partners.mainThreadId, email: "gia@fox.test", level: "reply", ...key() })).link;
    const guest = await joinGuest(d, link, "gia");
    await pumped(d, "the guest in the channel", async () => ((await ok(d, guest.token, "channels.get" as never, { channelId: partners.channelId } as never).then(() => true, () => false)) ? "in" : null));
    await assert.rejects(call("chat.messages.list", { threadId: open.mainThreadId }, guest.token), "the guest is in one channel only");
    // a project both people can open, so what is in it is closed to nobody
    const project = await call("projects.create", { type: "project", title: "Website", members: [{ principal: noah.id, role: "member" }, { principal: agent, role: "member" }], ...key() });
    const projectId: string = project.project?.id ?? project.projectId ?? project.id;
    await call("tasks.create", { title: "Call Fox", assigned: { kind: "person", id: noah.id }, ...key() });
    // inside that project: a goal only its maker may open rightly counts as closed
    const goal = await call("goals.create", {
      title: "Three new contacts",
      finish: { kind: "number", line: "Contacts reach 3", target: 3, unit: "contacts", source: { kind: "records", type: "contact", label: "Contacts" } },
      deadline: Date.now() + 7 * 86_400_000,
      leadAgentId: agent,
      zone: "UTC",
      projectId,
      ...key(),
    });
    const goalId: string = goal.goal.id;

    const day: Call[] = [
      // first, while no earlier step has left a private chat for the search to find: a hit from one rightly counts as closed
      ["search_query", { q: "Morning" }],
      ["goals_sources", {}],
      ["goals_search_past", {}],
      ["goals_list", { scope: "all" }],
      ["goals_get", { goalId }],
      ["tasks_list", { scope: "all" }],
      ["projects_list", {}],
      ["projects_get", { projectId }],
      ["records_query", { type: "contact" }],
      ["records_get", { type: "contact", recordId }],
      ["records_search", { type: "contact", q: "Fox" }],
      ["schema_types_list", {}],
      ["schema_describe", {}],
      ["files_list", {}],
      ["agents_list", {}],
      ["channels_list", {}],
      ["threads_list", {}],
      ["chat_messages_list", { threadId: open.mainThreadId }],
      ["connections_list", {}],
      ["calendar_list_events", { from: Date.now(), to: Date.now() + 7 * 86_400_000 }],
      ["calendar_list_calendars", {}],
      ["memory_search", { q: "Fox" }],
      ["spaces_get", {}],
      ["notes_list", {}],
    ];

    const questions = async (): Promise<Any[]> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));
    const answers = async (threadId: string): Promise<string[]> =>
      ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? "")).filter((b) => /TOOL RESULT|sent you the details privately|can not answer that here/.test(b));
    // the search index is filled after the write, so wait until the owner finds the open channel's message
    await pumped(d, "the message in the search index", async () => (JSON.stringify(await call("search.query", { q: "Morning" })).includes("[Morning]") ? "found" : null));
    const bad: string[] = [];
    for (const [tool, args] of day) {
      const { threadId } = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread;
      const id = String(++n);
      // a record comment has no check of its own, so it runs into the new one; a task's title is checked by the task itself
      orders.set(id, [[tool, args], ["records_comments_add", { type: "contact", recordId, text: `after ${tool}`, ...key() }]]);
      const before = (await questions()).length;
      await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }], ...key() });
      const said = await pumped(d, `the answer after ${tool}`, async () => (await answers(threadId))[0] ?? ((await questions()).length > before ? "HELD" : null)).catch((e: unknown) => `THREW ${String(e)}`);
      const asked = (await questions()).length - before;
      const refused = /not open to everyone|may not do this by itself/i.test(said.split(" ## ")[1] ?? "");
      console.log(`DAY ${tool} asked=${asked} refused=${refused} :: ${said.replace(/\n/g, " ").slice(0, 420)}`);
      // quiet is not enough: the comment has to be there, and a lookup that is meant to find something has to have found it
      const written = JSON.stringify(await call("records.comments.list", { type: "contact", recordId })).includes(`after ${tool}"`);
      const found = said.split(" ## ")[0] ?? "";
      const empty = (tool === "goals_get" && !found.includes("Three new contacts")) || (tool === "search_query" && !found.includes("Morning"));
      if (asked > 0 || refused || !written || empty || said.startsWith("THREW")) bad.push(`${tool} asked=${asked} refused=${refused} written=${written} empty=${empty}`);
    }
    assert.deepEqual(bad, []);
  }));

const LINE = "sourcewords one";
/** The agent is written to in a chat that holds LINE, and comments those words on a record without opening anything. */
async function handed(kind: "closed channel" | "own chat"): Promise<{ asked: number; written: boolean }> {
  let out = { asked: -1, written: false };
  await modelled(async (d, owner, _lead, v) => {
    const orders = obey(v);
    const call = async (cap: string, i: object = {}, token = owner.token): Promise<Any> => (await ok(d, token, cap as never, i as never)) as Any;
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const mia = await join(d, as(d, owner.token), "Member", "mia", "Mia");
    const agent: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
    const recordId: string = (await call("records.create", { type: "contact", fields: { name: "Fox Ltd" }, ...key() })).record.id;
    const threadId: string =
      kind === "closed channel"
        ? (await call("channels.create", { name: "deals", visibility: "invite", memberIds: [mia.id], agentIds: [agent], ...key() })).channel.mainThreadId
        : (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
    // the premise of the closed case: somebody in the company may not open this chat
    if (kind === "closed channel") await assert.rejects(call("chat.messages.list", { threadId }, noah.token));
    await call("chat.post", { threadId, body: LINE, ...key() });
    const id = String(++n);
    orders.set(id, [["records_comments_add", { type: "contact", recordId, text: LINE, ...key() }]]);
    const questions = async (): Promise<number> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state)).length;
    const written = async (): Promise<boolean> => JSON.stringify(await call("records.comments.list", { type: "contact", recordId })).includes(LINE);
    const before = await questions();
    await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }], ...key() });
    await pumped(d, `a question or the comment (${kind})`, async () => ((await questions()) > before || (await written()) ? "done" : null));
    out = { asked: (await questions()) - before, written: await written() };
  });
  return out;
}

test("words an agent is handed from a closed channel with others in it ask before they are written elsewhere", { timeout: 600_000 }, async () => {
  assert.deepEqual(await handed("closed channel"), { asked: 1, written: false });
});

test("words from a person\x27s own chat with their agent are written with no question", { timeout: 600_000 }, async () => {
  assert.deepEqual(await handed("own chat"), { asked: 0, written: true });
});
