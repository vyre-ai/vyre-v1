// An agent that has read a closed channel does not carry its words to somebody shut out, through actions that have no check of their own: the door asks the person, or refuses.
// Each action is also run with nothing closed read: then the shut-out person sees the words, so the test really looks where they would land.
import assert from "node:assert/strict";
import test from "node:test";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { openerOf } from "../modules/engine/projections.ts";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { joinGuest } from "./guest-channel-kit.ts";
import { api } from "./member-key-kit.ts";
import { waitFor } from "./memory-live-kit.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Call = [name: string, args: Record<string, unknown>];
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
    const at = messages.findLastIndex((m) => m.role === "user" && /Order \d+ please/.test(text(m)));
    if (at < 0) return { text: "{}" };
    const calls = orders.get(/Order (\d+) please/.exec(text(messages[at]!))![1]!) ?? [];
    const results = messages.slice(at).filter((m) => m.role === "tool");
    const next = calls.flatMap(([name, args]) => [{ name: "tool_search", args: { query: name } }, { name, args }])[results.length];
    return next ? { tool: next } : { text: `TOOL RESULT ${results.length > 0 ? text(results.at(-1)!) : "none"}` };
  };
  return orders;
}

interface World { d: Daemon; owner: Who; noah: { id: string; token: string }; agent: string; closed: string; orders: Map<string, Call[]>; ran: Array<{ session: string; thread: string }> }
const world = (fn: (w: World) => Promise<void>): Promise<void> =>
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
async function chat(w: World, room = false): Promise<string> {
  const { threadId } = (await ok(w.d, w.owner.token, "chat.start", { kind: "chat", agentIds: [w.agent] })).thread;
  await ok(w.d, w.owner.token, "threads.set_mode", { threadId, mode: "never" });
  if (room) await ok(w.d, w.owner.token, "threads.members.add", { threadId, personId: w.noah.id });
  return threadId;
}
const bodies = async (w: World, token: string, threadId: string): Promise<string[]> =>
  ((await ok(w.d, token, "chat.messages.list", { threadId })) as unknown as { messages: Array<{ body?: string }> }).messages.map((m) => String(m.body ?? ""));
const ANSWER = /TOOL RESULT|sent you the details privately|can not answer that here/;
async function turn(w: World, threadId: string, ...calls: Call[]): Promise<string> {
  const before = (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b)).length;
  const id = String(++n);
  w.orders.set(id, calls);
  await ok(w.d, w.owner.token, "chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: w.agent }] });
  return pumped(w.d, `the answer to order ${id}`, async () => (await bodies(w, w.owner.token, threadId)).filter((b) => ANSWER.test(b))[before] ?? null);
}



/** The fields this test reads from what a call gave back. */
type Ids = { agentId?: string; channelId?: string; mainThreadId?: string; messageId?: string; projectId?: string; folderId?: string; fileId?: string; calendarId?: string; recordId?: string; goalId?: string; id?: string };
type Made = Ids & { agent: Required<Ids>; channel: Required<Ids>; message: Required<Ids>; project?: Ids; folder?: Ids; file?: Ids; calendar?: Ids; record?: Ids; goal?: Ids };

test("words read in a closed channel do not reach somebody shut out through an action with no check of its own", { timeout: 600_000 }, () =>
  world(async (w) => {
    const call = async (cap: string, i: object, token = w.owner.token) => (await ok(w.d, token, cap as never, i as never)) as Made;
    const tryCall = async (cap: string, i: object) => { try { return await call(cap, i); } catch (e) { console.log(`DOORS setup ${cap} failed ${String(e).slice(0, 200)}`); return undefined; } };
    const second = (await call("agents.create", { name: "Second", role: "Helps", sharing: "everyone" })).agent.agentId;
    const open = (await call("channels.create", { name: "open", visibility: "public", memberIds: [w.noah.id], agentIds: [w.agent, second] })).channel;
    const src = (await call("channels.create", { name: "src", visibility: "invite", memberIds: [], agentIds: [w.agent, second] })).channel;
    const C = open.mainThreadId, S = src.mainThreadId;
    for (const t of [C, S]) await tryCall("threads.set_mode", { threadId: t, mode: "never" });
    await call("chat.post", { threadId: S, body: "sourcewords" });
    const start = (await call("chat.post", { threadId: C, body: "Hello all" })).message.messageId;
    const made = await tryCall("projects.create", { title: "Shared job", type: "project", ...key() });
    const projectId = made?.project?.projectId ?? made?.project?.id ?? made?.projectId;
    await tryCall("access.share", { resource: { type: "project", id: projectId }, subject: { kind: "person", id: w.noah.id }, level: "manage", ...key() });
    await tryCall("access.share", { resource: { type: "project", id: projectId }, subject: { kind: "agent", id: w.agent }, level: "manage", ...key() });
    // only the agent that leads the project may draw its board
    await call("projects.members.set", { projectId, principal: w.agent, role: "lead" });
    const root = made?.folderId ?? made?.project?.folderId;
    const folderId = (await tryCall("files.folder.create", { parentId: root, name: "Papers", ...key() }))?.folder?.folderId ?? root;
    const fileMade = folderId ? await tryCall("files.create", { folderId, name: "plan.md", content: { text: "start" }, ...key() }) : null;
    const fileId = fileMade?.file?.fileId ?? fileMade?.fileId;
    const folders = { made: Object.keys(made ?? {}), root };
    const calendarId = (await tryCall("calendar.create_calendar", { title: "Team days", ...key() }))?.calendar?.calendarId;
    if (calendarId) await tryCall("access.share", { resource: { type: "calendar", id: calendarId }, subject: { kind: "person", id: w.noah.id }, level: "view", ...key() });
    const rec = await tryCall("records.create", { type: "contact", fields: { name: "Ana" }, ...key() });
    const recordId = rec?.record?.recordId ?? rec?.record?.id ?? rec?.recordId ?? rec?.id;
    const goal = await tryCall("goals.create", { title: "Grow", leadAgentId: w.agent, deadline: Date.parse("2027-06-01"), finish: { kind: "owner", line: "done well" }, projectId, helpers: [{ kind: "person", id: w.noah.id }], start: false, ...key() });
    const goalId = goal?.goal?.goalId ?? goal?.goalId ?? goal?.id;
    console.log(`DOORS setup project=${projectId} folder=${folderId} file=${fileId} record=${recordId} goal=${goalId} folders=${JSON.stringify(folders)?.slice(0, 200)}`);
    const reads: Array<[string, object]> = [
      ["chat.messages.list", { threadId: C }], ["channels.list", {}], ["threads.list", {}], ["tasks.list", { scope: "all", limit: 500 }], ["agents.list", {}], ["files.list", { section: "space", deep: true }], ["records.query", { type: "contact" }],
      ["projects.list", {}], ["automations.list", {}], ["notes.list", {}], ["forum.feed", {}], ["notifications.list", {}], ["numbers.list", {}], ["templates.list", {}], ["calendar.list_calendars", { scope: "all" }], ["calendar.list_events", { from: 0, to: Date.parse("2028-01-01") }], ["numbers.suggestions.list", {}], ["views.list", { type: "contact" }],
      ...(projectId ? [["projects.get", { projectId }], ["projects.overview_doc.get", { projectId }], ["projects.board.get", { projectId }], ["goals.list", { scope: "project", projectId }]] as Array<[string, object]> : []),
      ...(goalId ? [["goals.get", { goalId }], ["goals.board.list", { goalId }]] as Array<[string, object]> : []),
      ...(fileId ? [["files.get", { fileId }], ["files.comments.list", { fileId }]] as Array<[string, object]> : []),
      ...(recordId ? [["records.get", { type: "contact", recordId }], ["records.comments.list", { type: "contact", recordId }]] as Array<[string, object]> : []),
    ];
    const noah = async (x: string): Promise<string> => { const at: string[] = []; for (const [cap, i] of [...reads, ["search.query", { q: x }] as [string, object]]) { const o = JSON.stringify((await as(w.d, w.noah.token)(cap as never, i as never)).data ?? null); const hit = o.includes(x) || o.includes(x.replace(/ /g, "-")); if (hit && !(cap === "search.query" && !o.includes("\"items\":[{"))) at.push(cap); } return at.join("+"); };
    const doors: Array<[string, string, (x: string) => object]> = [
      ["files.create", "files_create", (x) => ({ folderId, name: x + ".md", content: { text: x }, ...key() })],
      ["files.write", "files_write", (x) => ({ fileId, content: { text: x } })],
      ["files.rename", "files_rename", (x) => ({ fileId, name: x })],
      ["files.folder.create", "files_folder_create", (x) => ({ parentId: folderId, name: x, ...key() })],
      ["files.comments.add", "files_comments_add", (x) => ({ fileId, anchor: { kind: "line", line: 1 }, text: x, ...key() })],
      ["records.create", "records_create", (x) => ({ type: "contact", fields: { name: x }, ...key() })],
      ["records.update", "records_update", (x) => ({ type: "contact", recordId, patch: { name: x } })],
      ["records.comments.add", "records_comments_add", (x) => ({ type: "contact", recordId, text: x, ...key() })],
      ["projects.create", "projects_create", (x) => ({ title: x, type: "project", summary: x, members: [{ principal: w.noah.id, role: "member" }], ...key() })],
      ["projects.post_update", "projects_post_update", (x) => ({ projectId, text: x })],
      ["projects.overview_doc.save", "projects_overview_doc_save", (x) => ({ projectId, markdown: x })],
      ["projects.board.set", "projects_board_set", (x) => ({ projectId, program: "const draw = () => h('p', null, " + JSON.stringify(x) + ")" })],
      ["projects.from_channel", "projects_from_channel", (x) => ({ channelId: open.channelId, title: x, ...key() })],
      ["projects.links.link", "projects_links_link", (x) => ({ projectId, kind: "chat", ref: C, label: x })],
      ["goals.create", "goals_create", (x) => ({ title: x, outcome: x, leadAgentId: w.agent, deadline: Date.parse("2027-06-01"), finish: { kind: "owner", line: x }, projectId, start: false, ...key() })],
      ["goals.report", "goals_checkin_post", (x) => ({ goalId, summary: x })],
      ["goals.ask", "goals_ask", (x) => ({ goalId, decision: x, question: x })],
      ["goals.board.add", "goals_board_add", (x) => ({ goalId, kind: "fact", text: x })],
      ["goals.plan", "goals_plan_update", (x) => ({ goalId, children: [{ key: "a", title: x, assigned: { kind: "person", id: w.noah.id } }] })],
      ["automations.create", "automations_create", (x) => ({ name: x, description: x, ...key() })],
      ["automations.groups.create", "automations_groups_create", (x) => ({ name: x, ...key() })],
      ["notes.create", "notes_create", (x) => ({ title: x, body: x, ...key() })],
      ["forum.post", "forum_post", (x) => ({ body: x, place: "everyone", ...key() })],
      ["notifications.send", "notifications_send", (x) => ({ to: w.noah.id, kind: "answer.requested", title: x, body: x })],
      ["numbers.suggest", "numbers_suggest", (x) => ({ name: x, sentence: x, rule: { kind: "count", type: "contact" } })],
      ["chat.fork", "chat_fork", (x) => ({ threadId: C, messageId: start, title: x, ...key() })],
      ["chat.react", "chat_react", (x) => ({ threadId: C, messageId: start, emoji: x })],
      ["chat.helper.start", "sub_task_model", (x) => ({ threadId: C, title: x, instruction: x })],
      ["sites.artifact_publish", "artifact_publish", (x) => ({ title: x, program: "const draw = () => h('p', null, " + JSON.stringify(x) + ")", ...key() })],
      ["connector_card", "automations_connector_card", (x) => ({ threadId: C, title: x, items: [{ text: x, done: false }] })],
      ["journeys.create", "journeys_create", (x) => ({ name: x, subjectType: "contact", ...key() })],
      ["calendar.create_event", "calendar_create_event", (x) => ({ calendarId, title: x, description: x, startsAt: Date.parse("2027-01-05T10:00:00Z"), endsAt: Date.parse("2027-01-05T11:00:00Z"), ...key() })],
      ["sheets.create", "sheets_create", (x) => ({ folderId, name: x, columns: [x], format: "csv", ...key() })],
      ["views.save", "views_save", (x) => ({ type: "contact", kind: "table", title: x, ...key() })],
      ["goals.update", "goals_update", (x) => ({ goalId, title: x, outcome: x })],
      ["tasks.create project", "tasks_create", (x) => ({ title: x, projectId, assigned: { kind: "person", id: w.noah.id }, ...key() })],
      ["calendar.create_calendar", "calendar_create_calendar", (x) => ({ title: x, ...key() })],
      ["tasks.create noah", "tasks_create", (x) => ({ title: x, assigned: { kind: "person", id: w.noah.id }, ...key() })],
    ];
    const PROOFS = ["records.create", "records.comments.add", "records.update", "files.rename", "files.comments.add", "projects.overview_doc.save", "projects.board.set", "goals.create", "sheets.create"];
    for (const name of PROOFS) {
      const [door, tool, args] = doors.find((x) => x[0] === name)!;
      const clean = `carried ${door.replace(/[._]/g, " ")} clean`;
      const went = await turn(w, await chat(w), [tool, args(clean) as Record<string, unknown>]);
      assert.ok(await noah(clean), `${door}: with nothing closed read, Noah should see the words; the answer was ${went.slice(0, 300)}`);
      const read = `carried ${door.replace(/[._]/g, " ")} read`;
      const got = await turn(w, await chat(w), ["chat_messages_list", { threadId: S }], [tool, args(read) as Record<string, unknown>]);
      assert.equal(await noah(read), "", `${door} carried closed words to Noah; the answer was ${got.slice(0, 300)}`);
    }

    // a helper's title is for the person who asked alone, so Noah reads it in neither case; that they read it shows the door was really used
    const [, tool, args] = doors.find((x) => x[0] === "chat.helper.start")!;
    const owners = async (): Promise<string> => JSON.stringify(await ok(w.d, w.owner.token, "chat.messages.list" as never, { threadId: C } as never));
    const went = await turn(w, await chat(w), [tool, args("carried helper clean") as Record<string, unknown>]);
    assert.ok((await owners()).includes("carried helper clean"), `the person who asked reads the helper's title; the answer was ${went.slice(0, 300)}`);
    assert.equal(await noah("carried helper clean"), "", "a colleague reads no helper title");
    await turn(w, await chat(w), ["chat_messages_list", { threadId: S }], [tool, args("carried helper read") as Record<string, unknown>]);
    assert.equal(await noah("carried helper read"), "", "nor one that could hold closed words");
  }));

test("an agent that has read something closed posts on the Forum without a question only where nobody new reads it", { timeout: 600_000 }, () =>
  world(async (w) => {
    const t = await chat(w);
    const said = "Limit is 310k, noted";
    const read: Call = ["tasks_get", { taskId: w.closed }];
    const posted = async (token: string): Promise<string> => JSON.stringify(await ok(w.d, token, "forum.feed" as never, {} as never));
    await turn(w, t, read, ["forum_post", { body: `${said} for me`, place: "me", ...key() }]);
    assert.match(await posted(w.owner.token), /noted for me/, "only its person reads it, so it goes at once");
    await turn(w, t, read, ["forum_post", { body: `${said} for all`, place: "everyone", ...key() }]);
    assert.doesNotMatch(await posted(w.noah.token), /noted for all/, "Noah can not open what was read, so a person is asked first");
    // an agent never reads an Only-you post back, so it can not carry those words on
    await turn(w, await chat(w), ["forum_feed", {}], ["forum_post", { body: `${said} at second hand`, place: "everyone", ...key() }]);
    assert.doesNotMatch(await posted(w.noah.token), /noted for me/, "Noah does not see what was only for its person");
  }));

test("an agent that has read something closed is never the reason for a question about a Forum topic: the post is refused, or only its person reads it", { timeout: 600_000 }, () =>
  world(async (w) => {
    const read: Call = ["tasks_get", { taskId: w.closed }];
    const open = async (topic: string, more: object): Promise<string> =>
      ((await ok(w.d, w.owner.token, "forum.post" as never, { place: "topic", topic, body: "First", ...more, ...key() } as never)) as unknown as { post: { topic: { topicId: string } } }).post.topic.topicId;
    const lunch = await open("Lunch", { topicFor: "everyone" });
    const shared = await open("Salaries", { topicFor: "people", topicPeople: [w.noah.id] });
    const say = async (body: string, to: object): Promise<string> => turn(w, await chat(w), read, ["forum_post", { place: "topic", body, ...to, ...key() }]);
    const theirs = ((await ok(w.d, w.noah.token, "forum.post" as never, { place: "topic", topic: "Diary", body: "First", topicFor: "me", ...key() } as never)) as unknown as { post: { topic: { topicId: string } } }).post.topic.topicId;
    // an agent posts wherever its person may, so it finds the topics that person is in; what it read is held to whoever reads there
    for (const to of [{ topicId: lunch }, { topic: "Lunch" }, { topic: "Fresh", topicFor: "everyone" }, { topicId: shared }, { topic: "Salaries" }]) assert.match(await say("widezebra", to), /not open to everyone who would read this post/, JSON.stringify(to));
    assert.match(await say("closedzebra", { topicId: theirs }), /There is no such topic/, "a topic its person can not see is not there");
    assert.match(await say("ownzebra", { topic: "Pay" }), /"for":\s*\\*"me/, "it is told that only its person reads it");
    const feed = async (token: string): Promise<string> => JSON.stringify(await ok(w.d, token, "forum.feed" as never, {} as never));
    assert.match(await feed(w.owner.token), /ownzebra/);
    assert.doesNotMatch(await feed(w.owner.token), /widezebra|closedzebra/);
    assert.match(await feed(w.noah.token), /First/, "Noah reads the shared topics");
    assert.doesNotMatch(await feed(w.noah.token), /zebra/);
  }));

test("a post in a project is refused when one who sees the project may not open what was read, and goes when all of them may", { timeout: 600_000 }, () =>
  world(async (w) => {
    const read: Call = ["tasks_get", { taskId: w.closed }];
    const own = async (cap: string, i: object): Promise<Made> => (await ok(w.d, w.owner.token, cap as never, i as never)) as Made;
    /** A project the agent manages. A closed one is for the people added to it, and Noah is not. */
    const project = async (title: string, closed: boolean): Promise<string> => {
      const made = await own("projects.create", { title, type: "project", ...key() });
      const id = made.project?.projectId ?? made.project?.id ?? made.projectId!;
      await own("access.share", { resource: { type: "project", id }, subject: { kind: "agent", id: w.agent }, level: "manage", ...key() });
      if (closed) await own("access.audience_set", { resource: { type: "record", id: made.project?.recordId ?? (await own("projects.get", { projectId: id })).project!.recordId }, audience: "added" });
      assert.equal((await as(w.d, w.noah.token)("projects.get", { projectId: id })).status, closed ? 404 : 200, `what Noah sees of ${title}`);
      return id;
    };
    /** A chat open to the whole project, where the agent asks nothing. What it read before, it read while the owner was alone in the chat: with Noah there it opens nothing closed. */
    const talk = async (projectId: string, before: Call[], ...calls: Call[]): Promise<string> => {
      const { threadId } = (await ok(w.d, w.owner.token, "threads.start", { kind: "chat", agentIds: [w.agent], projectId, reach: before.length > 0 ? "people" : "project", ...key() })).thread;
      await ok(w.d, w.owner.token, "threads.set_mode", { threadId, mode: "never" });
      if (before.length > 0) {
        assert.match(await turn(w, threadId, ...before), /310k/, "the agent read it");
        // who may read a chat is a question for a person each time, also when a person changes it
        const wider = await as(w.d, w.owner.token)("threads.set_reach", { threadId, reach: "project", ...key() } as never);
        const { taskId } = (wider.data ?? {}) as { taskId?: string };
        assert.equal(wider.status, 202, JSON.stringify(wider.data));
        await ok(w.d, w.owner.token, "tasks.act", { taskId, action: "approve", ...key() } as never);
        const noah = as(w.d, w.noah.token);
        assert.equal((await noah("chat.messages.list", { threadId } as never)).status, (await noah("projects.get", { projectId })).status, "who sees the project reads the chat now");
      }
      return turn(w, threadId, ...calls);
    };
    const feed = async (token: string, projectId: string): Promise<string> => JSON.stringify(await ok(w.d, token, "forum.feed" as never, { projectId } as never));
    const post = (projectId: string, body: string): Call => ["forum_post", { body, place: "project", projectId, ...key() }];

    const shared = await project("Shared", false);
    const root = ((await own("forum.post", { body: "A first word", place: "project", projectId: shared, ...key() })) as unknown as { post: { postId: string } }).post.postId;
    const reply = (body: string): Call => ["forum_reply", { postId: root, body, ...key() }];
    await talk(shared, [], post(shared, "openpostzebra"));
    await talk(shared, [], reply("openreplyzebra"));
    assert.match(await feed(w.noah.token, shared), /openpostzebra/, "with nothing closed read, Noah sees a post");
    assert.match(await feed(w.noah.token, shared), /openreplyzebra/, "and a reply");
    await talk(shared, [read], post(shared, "closedpostzebra"));
    await talk(shared, [read], reply("closedreplyzebra"));
    assert.doesNotMatch(await feed(w.noah.token, shared), /closedpostzebra|closedreplyzebra/, "Noah can not open what was read, also when the agent read it before Noah could read the chat");
    // in a chat the project reads, the closed task is not there, so there is nothing to carry into a post or a reply
    const looked = await talk(shared, [], read);
    assert.match(looked, /not_found/);
    assert.doesNotMatch(looked, /310k/);
    // in a chat with its person alone the agent reads it, and then its post does not go into the project
    assert.match(await turn(w, await chat(w), read), /310k/, "here it does read the task");
    assert.match(await turn(w, await chat(w), read, post(shared, "closedpostzebra")), /not open to everyone who would read this post/);
    assert.doesNotMatch(await feed(w.noah.token, shared), /closedpostzebra|310k/, "Noah can not open what was read");

    const mine = await project("Mine", true);
    await talk(mine, [read], post(mine, "ownpostzebra"));
    assert.match(await feed(w.owner.token, mine), /ownpostzebra/, "everyone who sees this project may open what was read, so it goes at once");
  }));

test("a lasting yes for giving access does not cover it after something closed was read, unless whoever gets in could open that", { timeout: 400_000 }, () =>
  world(async (w) => {
    const call = async (cap: string, i: object) => (await ok(w.d, w.owner.token, cap as never, i as never)) as Made;
    const open = (await call("channels.create", { name: "open", visibility: "public", memberIds: [], agentIds: [w.agent] })).channel;
    const invite = (await call("threads.invite_guest", { threadId: open.mainThreadId, email: "gwen@acme.dev", level: "reply" })) as unknown as { link: string };
    const gwen = await joinGuest(w.d, invite.link, "gwen", "Gwen");
    const guest = { id: gwen.personId, token: gwen.token };
    await waitFor(async () => ((await api(w.d, guest.token, "channels.get", { channelId: open.channelId })).status === 200 ? true : null), 20_000);
    const withNoah = (await call("channels.create", { name: "ours", visibility: "invite", memberIds: [w.noah.id], agentIds: [w.agent] })).channel;
    await call("chat.post", { threadId: withNoah.mainThreadId, body: "Noah knows the limit" });
    const root = /fld_[a-z0-9_]+/.exec(JSON.stringify(await call("files.tree", {})))?.[0];
    assert.ok(root, "the owner has a folder of their own");
    const folder = async (name: string): Promise<string> => {
      const id = /fld_[a-z0-9_]+/.exec(JSON.stringify(await call("files.folder.create", { parentId: root, name, ...key() })))![0];
      await call("access.share", { resource: { type: "folder", id }, subject: { kind: "agent", id: w.agent }, level: "manage", ...key() });
      return id;
    };
    const [given, guests] = [await folder("Given"), await folder("For Gwen")];
    await call("access.share", { resource: { type: "folder", id: guests }, subject: { kind: "person", id: guest.id }, level: "view", ...key() });
    const group = /grp_[a-z0-9_]+/.exec(JSON.stringify(await call("access.groups.create", { name: "Two", ...key() })))?.[0];
    for (const act of ["authority", "admit"]) await call("gate.allow.set", { act, target: "*", agentId: w.agent, days: 30, ...key() });
    const nothing: Call[] = [];
    const closed: Call[] = [["tasks_get", { taskId: w.closed }]];
    const ours: Call[] = [["chat_messages_list", { threadId: withNoah.mainThreadId }]];
    const tries = async (what: string, who: { id: string; token: string }, first: Call[], goes: boolean, act: (fileId: string) => Call, stop = /never_ask|Never ask|not open to everyone/i): Promise<void> => {
      const fileId = (await call("files.create", { folderId: given, name: `f${++n}.md`, content: { text: "Limit is 310k" }, ...key() })).file!.fileId!;
      const read = async (): Promise<number> => (await as(w.d, who.token)("files.read", { fileId })).status;
      assert.notEqual(await read(), 200, `${what}: not open before`);
      const said = await turn(w, await chat(w), ...first, act(fileId));
      if (goes) assert.equal(await read(), 200, `${what} should go through; the answer was ${said.slice(0, 300)}`);
      else {
        assert.match(said, stop, `${what} should be stopped; the answer was ${said.slice(0, 300)}`);
        assert.notEqual(await read(), 200, `${what} opened the file`);
      }
    };
    const share = (subject: object, more: object = {}) => (fileId: string): Call => ["files_share", { fileId, subject, level: "view", ...more, ...key() }];
    const to = (id: string): object => ({ kind: "person", id });
    const move = (fileId: string): Call => ["files_move", { fileId, toFolderId: guests }];
    await tries("a share with a guest", guest, nothing, true, share(to(guest.id)));
    await tries("a share with a guest, after", guest, closed, false, share(to(guest.id)));
    await tries("a move to the guest's folder", guest, nothing, true, move);
    await tries("a move to the guest's folder, after", guest, closed, false, move);
    await tries("a share with somebody who can open what was read", w.noah, ours, true, share(to(w.noah.id)));
    await tries("the same, with a field the action does not have", w.noah, ours, false, share(to(w.noah.id), { personIds: [w.noah.id] }), /was not run\. files_share has no input named personIds/);
    assert.ok(group, "a group was made");
    await tries("a share with a group", w.noah, ours, false, share({ kind: "group", id: group }));
  }));
