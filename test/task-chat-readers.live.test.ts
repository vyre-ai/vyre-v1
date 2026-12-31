// A task that came from a chat is open to whoever can open the chat, so the card for a change to it names them too, and a yes is not carried out once there are more of them (guard, 27 Dec).
import assert from "node:assert/strict";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

type Any = any;
const W = "Cedar agreed to pay 40 thousand in March.";
let n = 0;
const k = () => `tc-${++n}`;
process.env["VYRE_DEV_LICENSE"] = "1";

withOutsideSpace("an app writes on a task from a chat after reading something closed: the card names who can open the chat", async (s, _olivia, mcp) => {
  const who = "usr_olivia";
  const api = async (cap: string, input: Any) => {
    const r = await s.call(cap, s.signedIn(who), { idempotencyKey: k(), ...input });
    const body = r.body as Any;
    return { status: r.status, data: body?.data ?? body };
  };
  const good = async (cap: string, input: Any) => {
    const r = await api(cap, input);
    assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const app = new Client(mcp, {}, "Cursor");
  const { agentId } = await signIn(s, app, s.signedIn(who));
  await good("schema.apply", { ops: [{ op: "type.create", type: "rt_deal", def: { title: "Deal", plural: "Deals", icon: "invoice", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }] });
  const deal = (await good("records.create", { type: "rt_deal", fields: { name: "Cedar closed" } })).record.id as string;
  await good("access.audience_set", { resource: { type: "record", id: deal }, audience: "added" });
  await good("access.share", { resource: { type: "record", id: deal }, subject: { kind: "agent", id: agentId }, level: "edit" });
  const project = JSON.stringify(await good("projects.create", { type: "project", title: "Open project", members: [{ principal: "usr_noah", role: "member" }] })).match(/prj_[A-Za-z0-9]+/)![0];

  const own = async () => (await good("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
  const add = async (c: string) => void (await good("threads.members.add", { threadId: c, personId: "usr_noah" }));
  const channel = async (name: string, visibility: string, memberIds: string[]) => (await good("channels.create", { name, visibility, memberIds, agentIds: [] })).channel.mainThreadId as string;
  const inProject = async (reach: string) => (await good("threads.start", { kind: "chat", agentIds: [agentId], projectId: project, reach })).thread.threadId as string;
  const chats = {
    mine: await own(),
    noah: await own(),
    late: await own(),
    open: await channel("tc-open", "public", []),
    closed: await channel("tc-closed", "invite", ["usr_noah"]),
    kept: await own(),
    later: await own(),
    project: await inProject("project"),
    opened: await inProject("people"),
  };
  await add(chats.noah);
  const tasks: Record<string, string> = {};
  for (const [name, id] of Object.entries(chats)) tasks[name] = (await good("tasks.create", { kind: "work", title: name, assigned: { kind: "person", id: "usr_mia" }, source: { kind: "chat", id } })).task.id as string;

  const read = await app.tool("use_tool", { name: "records_get", arguments: { type: "rt_deal", recordId: deal } });
  assert.match(JSON.stringify(read.json), /Cedar closed/);

  const holds = () => s.d.db!.all("SELECT task_id, state FROM gate_holds") as Any[];
  const ask = async (name: string) => {
    const before = new Set(holds().map((h) => h.task_id));
    const args = { idempotencyKey: k(), taskId: tasks[name], summary: W };
    const first = (await app.tool("use_tool", { name: "tasks_update", arguments: args })).json as Any;
    if (first.error) await app.tool("tasks_update", args);
    const card = holds().find((h) => !before.has(h.task_id))?.task_id as string;
    assert.ok(card, `${name}: the change waits for a yes`);
    const text = JSON.stringify((await good("tasks.get", { taskId: card })).task);
    return { card, readers: /"Who can read it","([^"]*)"/.exec(text)?.[1] ?? "" };
  };
  const no = async (name: string) => {
    const { card, readers } = await ask(name);
    await good("tasks.act", { taskId: card, action: "reject" });
    return readers;
  };
  const press = async (card: string) => {
    const r = await api("tasks.act", { taskId: card, action: "approve" });
    for (let i = 0; i < 8; i++) await s.d.hooks?.pump?.();
    return { status: r.status, state: holds().find((h) => h.task_id === card)?.state as string };
  };
  const words = async (name: string) => JSON.stringify((await good("tasks.get", { taskId: tasks[name] })).task).includes("40 thousand");

  // handing a task to somebody: the card names them
  tasks["given"] = (await good("tasks.create", { kind: "work", title: "given", assigned: { kind: "person", id: "usr_mia" }, source: { kind: "chat", id: chats.mine } })).task.id as string;
  const given = async () => {
    const before = new Set(holds().map((h) => h.task_id));
    const args = { idempotencyKey: k(), taskId: tasks["given"], slot: "reviewer", to: { kind: "person", id: "usr_noah" } };
    const first = (await app.tool("use_tool", { name: "tasks_assign", arguments: args })).json as Any;
    if (first.error) await app.tool("tasks_assign", args);
    const card = holds().find((h) => !before.has(h.task_id))?.task_id as string;
    assert.ok(card, "handing over waits for a yes");
    const text = JSON.stringify((await good("tasks.get", { taskId: card })).task);
    await good("tasks.act", { taskId: card, action: "reject" });
    return /"Who can read it","([^"]*)"/.exec(text)?.[1] ?? "";
  };
  assert.match(await given(), /Noah Berg/, "the person it is handed to is a reader");

  // the two that change while their card waits go first: only so many cards wait at once
  const late = await ask("late");
  await add(chats.late);
  await press(late.card);
  assert.equal(await words("late"), false, "somebody joined the chat while the card waited: not carried out");

  const opened = await ask("opened");
  const reach = await api("threads.set_reach", { threadId: chats.opened, reach: "project" });
  if (reach.status === 202) await press(reach.data.taskId);
  else assert.equal(reach.status, 200, JSON.stringify(reach.data));
  assert.equal((await good("threads.get", { threadId: chats.opened })).thread.reach, "project");
  await press(opened.card);
  assert.equal(await words("opened"), false, "the chat was opened to the project while the card waited: not carried out");

  assert.doesNotMatch(await no("mine"), /Noah|everyone/, "a chat of one's own adds nobody");
  assert.match(await no("noah"), /Noah Berg/);
  assert.match(await no("open"), /everyone in the Space/);
  assert.match(await no("closed"), /Noah Berg/);
  assert.match(await no("project"), /everyone who can open the project the chat is in/);

  // a yes survives a restart, and so does what the card was asked over. Last, since the app`s own connection does not outlive the server
  const kept = await ask("kept");
  const later = await ask("later");
  await add(chats.later);
  await s.restart();
  assert.deepEqual(await press(kept.card), { status: 200, state: "approved" });
  assert.equal(await words("kept"), true, "a yes after a restart is carried out");
  await press(later.card);
  assert.equal(await words("later"), false, "somebody joined the chat while the card waited, over a restart: not carried out");
}, ["records", "schema", "forum"]);

// Ways into a chat that its member list does not show, and growth that no name shows (guard, 27 Dec).
withOutsideSpace("a chat opened by another way, or opened wider while the card waits: the card names those people and a yes is not carried out for more", async (s, _olivia, mcp) => {
  const who = "usr_olivia";
  const api = async (u: string, cap: string, input: Any) => {
    const r = await s.call(cap, s.signedIn(u), { idempotencyKey: k(), ...input });
    const body = r.body as Any;
    return { status: r.status, data: body?.data ?? body };
  };
  const good = async (cap: string, input: Any, u = who) => {
    const r = await api(u, cap, input);
    assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const app = new Client(mcp, {}, "Cursor");
  const { agentId } = await signIn(s, app, s.signedIn(who));
  await good("schema.apply", { ops: [{ op: "type.create", type: "rt_deal", def: { title: "Deal", plural: "Deals", icon: "invoice", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }] });
  const deal = (await good("records.create", { type: "rt_deal", fields: { name: "Cedar closed" } })).record.id as string;
  await good("access.audience_set", { resource: { type: "record", id: deal }, audience: "added" });
  await good("access.share", { resource: { type: "record", id: deal }, subject: { kind: "agent", id: agentId }, level: "edit" });
  const made = async (title: string, members: Any[]) => JSON.stringify(await good("projects.create", { type: "project", title, members })).match(/prj_[A-Za-z0-9]+/)![0];
  const open = await made("Open project", [{ principal: "usr_noah", role: "member" }]);
  const shut = await made("Shut project", [{ principal: "usr_mia", role: "member" }]);
  const recordOf = async (p: string) => (await good("projects.get", { projectId: p })).project.recordId as string;
  await good("access.audience_set", { resource: { type: "record", id: await recordOf(shut) }, audience: "added" });
  await good("access.share", { resource: { type: "record", id: await recordOf(shut) }, subject: { kind: "agent", id: agentId }, level: "edit" });

  const read = await app.tool("use_tool", { name: "records_get", arguments: { type: "rt_deal", recordId: deal } });
  assert.match(JSON.stringify(read.json), /Cedar closed/);

  const own = async () => (await good("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
  const task = async (title: string, more: Any) => (await good("tasks.create", { kind: "work", title, assigned: { kind: "person", id: "usr_mia" }, ...more })).task.id as string;
  const taskChat = async (taskId: string) => (await good("threads.start", { kind: "chat", agentIds: [agentId], scopeType: "task", scopeId: taskId })).thread.threadId as string;
  const reply = async (threadId: string) => {
    const msg = JSON.stringify(await good("chat.post", { threadId, body: "plain words here" })).match(/msg_[A-Za-z0-9]+/)![0];
    return JSON.stringify(await good("chat.thread", { threadId, messageId: msg })).match(/thr_[A-Za-z0-9]+/)![0];
  };
  const holds = () => s.d.db!.all("SELECT task_id, state FROM gate_holds") as Any[];
  let asked = 0;
  const ask = async (chat: string) => {
    const id = await task("from chat", { source: { kind: "chat", id: chat } });
    const before = new Set(holds().map((h) => h.task_id));
    const args = { idempotencyKey: k(), taskId: id, summary: W };
    const first = (await app.tool("use_tool", { name: "tasks_update", arguments: args })).json as Any;
    if (first.error) await app.tool("tasks_update", args);
    const card = holds().find((h) => !before.has(h.task_id))?.task_id as string;
    assert.ok(card, `the change waits for a yes, ask ${++asked}: ${JSON.stringify(first).slice(0, 600)}`);
    const text = JSON.stringify((await good("tasks.get", { taskId: card })).task);
    return { id, card, readers: /"Who can read it","([^"]*)"/.exec(text)?.[1] ?? "" };
  };
  const names = async (chat: string) => {
    const { card, readers } = await ask(chat);
    await good("tasks.act", { taskId: card, action: "reject" });
    return readers;
  };
  const carried = async (chat: string, grow: () => Promise<unknown>) => {
    const { id, card } = await ask(chat);
    await grow();
    await api(who, "tasks.act", { taskId: card, action: "approve" });
    for (let i = 0; i < 8; i++) await s.d.hooks?.pump?.();
    const done = JSON.stringify((await good("tasks.get", { taskId: id })).task).includes("40 thousand");
    if (!done) await good("tasks.act", { taskId: card, action: "reject" });
    return done;
  };

  assert.match(await names(await taskChat(await task("in project", { recordId: await recordOf(open) }))), /Noah Berg/, "the chat of a task in a project is read by the project");
  const dm = (await good("chat.start", { kind: "chat", agentIds: [], personId: "usr_noah" })).thread.threadId as string;
  assert.match(await names(await reply(dm)), /Noah Berg/, "a reply in a direct message");
  const channel = (await good("channels.create", { name: "tc-reply", visibility: "invite", memberIds: ["usr_noah"], agentIds: [] })).channel.mainThreadId as string;
  assert.match(await names(await reply(channel)), /Noah Berg/, "a reply in a closed channel");

  assert.equal(await carried(await own(), async () => {}), true, "nothing changed: the yes is carried out");

  const project = (await good("threads.start", { kind: "chat", agentIds: [agentId], projectId: shut, reach: "project" })).thread.threadId as string;
  assert.equal(await carried(project, () => good("projects.members.set", { projectId: shut, principal: "usr_noah", role: "member" })), false, "somebody joined the project while the card waited");

}, ["records", "schema", "forum"]);
