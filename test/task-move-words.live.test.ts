// A change to a task that waits for a yes runs as the person, so the tasks module never looks at its words. The card does: it warns, says who can read the task, and what the words were made from stays with it (guard, 27 Dec).
import assert from "node:assert/strict";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

type Any = any;
const W = "Cedar agreed to pay 40 thousand in March.";
let n = 0;
const k = () => `tm-${++n}`;
process.env["VYRE_DEV_LICENSE"] = "1";

withOutsideSpace("an app moves or changes a task after reading something closed: the card warns and names who will read it", async (s, _olivia, mcp) => {
  const who = "usr_olivia";
  const good = async (cap: string, input: Any) => {
    const r = await s.call(cap, s.signedIn(who), { idempotencyKey: k(), ...input });
    const body = r.body as Any;
    assert.equal(r.status, 200, `${cap} ${JSON.stringify(body)}`);
    return body.data ?? body;
  };
  const app = new Client(mcp, {}, "Cursor");
  const { agentId } = await signIn(s, app, s.signedIn(who));
  await good("schema.apply", { ops: [{ op: "type.create", type: "rt_deal", def: { title: "Deal", plural: "Deals", icon: "invoice", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }] });
  const deal = (await good("records.create", { type: "rt_deal", fields: { name: "Cedar closed" } })).record.id as string;
  await good("access.audience_set", { resource: { type: "record", id: deal }, audience: "added" });
  await good("access.share", { resource: { type: "record", id: deal }, subject: { kind: "agent", id: agentId }, level: "edit" });
  const project = JSON.stringify(await good("projects.create", { type: "project", title: "Open project", members: [{ principal: "usr_noah", role: "member" }] })).match(/prj_[A-Za-z0-9]+/)![0];
  const chat = (await good("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
  const make = async (title: string) => (await good("tasks.create", { kind: "work", title, assigned: { kind: "person", id: "usr_mia" }, source: { kind: "chat", id: chat } })).task.id as string;
  const moved = await make("Paint the door");
  const shared = await make("Clean the shelves");
  await good("access.share", { resource: { type: "task", id: shared }, subject: { kind: "person", id: "usr_noah" }, level: "view" });
  const read = await app.tool("use_tool", { name: "records_get", arguments: { type: "rt_deal", recordId: deal } });
  assert.match(JSON.stringify(read.json), /Cedar closed/);

  const holds = () => s.d.db!.all("SELECT task_id FROM gate_holds").map((h: Any) => h.task_id as string);
  const change = async (args: Any) => {
    const before = new Set(holds());
    const args2 = { idempotencyKey: k(), summary: W, ...args };
    const first = (await app.tool("use_tool", { name: "tasks_update", arguments: args2 })).json as Any;
    if (first.error) await app.tool("tasks_update", args2);
    const card = holds().find((id) => !before.has(id));
    assert.ok(card, "the change waits for a yes");
    const text = JSON.stringify((await good("tasks.get", { taskId: card })).task);
    assert.match(text, /not everyone|may not open|not all/i, "the card warns");
    const readers = /"Who can read it","([^"]*)"/.exec(text)?.[1] ?? "";
    await good("tasks.act", { taskId: card, action: "approve" });
    for (let i = 0; i < 8; i++) await s.d.hooks?.pump?.();
    return readers;
  };
  const keptFrom = (taskId: string) => s.d.db!.all("SELECT resource_id FROM tasks_read WHERE task_id = ?", taskId).map((r: Any) => r.resource_id);

  const onMove = await change({ taskId: moved, fields: { project } });
  assert.match(onMove, /Mia Chen/);
  assert.match(onMove, /everyone who can open the place it moves to/);
  assert.ok(keptFrom(moved).includes(deal), "what the words were made from is kept with the task after the yes");

  assert.match(await change({ taskId: shared }), /Noah Berg/, "somebody the task was shared with is a reader too");
}, ["records", "schema", "forum"]);
