// An agent asks before what only the company may read lands where a guest reads it: a document made for a client's record, an export of the memory graph, a file on a goal's task. The person's yes then does it.
import assert from "node:assert/strict";
import test from "node:test";
import { joinGuest } from "./guest-channel-kit.ts";
import { as, join } from "./support/people.ts";
import { modelled, ok, pumped } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Call = [name: string, args: Record<string, unknown>];
type Message = { role: string; content?: unknown };
type Vendor = Parameters<Parameters<typeof modelled>[0]>[3];
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `save-${++n}` });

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
    return next ? { tool: next } : { text: `TOOL RESULT ${results.filter((_, i) => i % 2 === 1).map((m) => text(m).slice(0, 260)).join(" ## ")}` };
  };
  return orders;
}

test("a document for a client's record, a memory export and a goal's file reach a guest only after a yes", { timeout: 600_000 }, () =>
  modelled(async (d, owner, _lead, v) => {
    const orders = obey(v);
    const call = async (cap: string, i: object = {}): Promise<Any> => (await ok(d, owner.token, cap as never, { ...key(), ...i } as never)) as Any;
    const idIn = (x: unknown, prefix: string): string => new RegExp(`${prefix}_[A-Za-z0-9-]+`).exec(JSON.stringify(x ?? ""))?.[0] ?? "";
    const q = (sql: string, ...x: unknown[]): Any[] => d.db!.all(sql, ...(x as never[])) as Any[];
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const agent: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
    const partners = (await call("channels.create", { name: "partners", visibility: "public", memberIds: [noah.id], agentIds: [agent] })).channel;
    const inv = await call("threads.invite_guest", { threadId: partners.mainThreadId, email: "gwen@example.com", level: "reply" });
    const guest = await joinGuest(d, inv.link, "gwen", "Gwen");
    const g = as(d, guest.token);
    const share = async (type: string, id: string, person: string | undefined): Promise<void> => {
      if (person) await call("access.share", { resource: { type, id }, subject: { kind: "person", id: person }, level: "view" });
      await call("access.share", { resource: { type, id }, subject: { kind: "agent", id: agent }, level: "manage" });
    };
    const project = async (title: string, person: string): Promise<{ id: string; root: string }> => {
      const made = await call("projects.create", { title, type: "project" });
      const at = { id: idIn(made, "prj"), root: (made.folderId ?? made.project?.folderId) as string };
      await share("folder", at.root, person);
      return at;
    };
    const house = await project("House", noah.id), joint = await project("Joint job", guest.personId);
    await call("projects.members.set", { projectId: joint.id, principal: guest.personId, role: "guest" });
    const paper = async (name: string): Promise<string> => idIn((await call("files.create", { folderId: house.root, name: `${name}.md`, content: { text: `# ${name}\ninside the house` } })).file, "fil");
    const client = async (name: string, person?: string): Promise<string> => {
      const id = idIn((await call("records.create", { type: "contact", fields: { name } })).record, "rec");
      await share("record", id, person);
      // the person opens the record's files once, so it has its folder
      const folder = idIn(await call("projects.files_folder", { type: "contact", recordId: id }), "fld");
      await call("access.share", { resource: { type: "folder", id: folder }, subject: { kind: "agent", id: agent }, level: "edit" });
      return id;
    };
    const approvals = async (): Promise<Any[]> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));
    const turn = async (...calls: Call[]): Promise<{ said: string; asked: Any[] }> => {
      const { threadId } = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread;
      const id = String(++n), before = new Set((await approvals()).map((t) => t.taskId ?? t.id));
      orders.set(id, calls);
      const fresh = async (): Promise<Any[]> => (await approvals()).filter((t) => !before.has(t.taskId ?? t.id));
      await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }] });
      const said = await pumped(d, `order ${id}`, async () =>
        ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? "")).find((b) => b.includes("TOOL RESULT")) ?? ((await fresh()).length > 0 ? "HELD" : null));
      return { said, asked: await fresh() };
    };
    const files = (like: string): string[] => q("SELECT id FROM files_file WHERE deleted_at IS NULL AND name LIKE ?", like).map((r) => String(r.id));
    const guestReads = async (ids: string[]): Promise<boolean[]> => Promise.all(ids.map(async (fileId) => (await g("files.read", { fileId })).status === 200));

    // a document for a record the guest can open, from a template the guest can not open
    const template = await paper("Service offer");
    await call("documents.mark_template", { fileId: template, isTemplate: true });
    const shared = await client("Ana", guest.personId), own = await client("Ben");
    assert.equal((await g("records.get", { type: "contact", recordId: shared })).status, 200, "the guest opens the record");
    assert.deepEqual(await guestReads([template]), [false], "and not the template");
    const make = (recordId: string, name: string): Call => ["documents_make", { template: "Service offer", recordId, name, format: "md" }];
    const quiet = await turn(make(own, "For Ben"));
    assert.equal(quiet.asked.length, 0, `nobody new reads it, nothing is asked: ${quiet.said}`);
    assert.equal(files("For Ben%").length, 1, quiet.said);
    const held = await turn(make(shared, "For Ana"));
    assert.equal(held.asked.length, 1, held.said);
    assert.equal(files("For Ana%").length, 0, "not made before the yes");
    await call("tasks.act", { taskId: held.asked[0].taskId ?? held.asked[0].id, action: "approve" });
    await pumped(d, "the document after the yes", async () => (files("For Ana%").length === 1 ? "made" : null));

    // a record the guest may open can hide a field from them, or name a record that is closed to them: the document may not say it to them
    const type = "deal_x", field = (k: string): object => ({ key: k, type: "text", title: k });
    await call("schema.apply", { ops: [{ op: "type.create", type, def: { title: "Deal", plural: "Deals", icon: "table", titleField: "name", fields: [field("name"), field("inside")] } }] });
    await call("schema.apply", { ops: [{ op: "relation.add", type, field: "parent", def: { to: type, inverse: "children" } }] });
    const deal = async (name: string, inside: string, open: boolean, hiddenFields?: string[]): Promise<string> => {
      const id = idIn((await call("records.create", { type, fields: { name, inside } })).record, "rec");
      if (open) await call("access.share", { resource: { type: "record", id }, subject: { kind: "person", id: guest.personId }, level: "view", ...(hiddenFields ? { conditions: { hiddenFields } } : {}) });
      await share("record", id, undefined);
      const folder = idIn(await call("projects.files_folder", { type, recordId: id }), "fld");
      await call("access.share", { resource: { type: "folder", id: folder }, subject: { kind: "agent", id: agent }, level: "edit" });
      return id;
    };
    const form = async (name: string, text: string): Promise<string> => {
      const id = idIn((await call("files.create", { folderId: joint.root, name: `${name}.md`, content: { text } })).file, "fil");
      await call("documents.mark_template", { fileId: id, isTemplate: true });
      return id;
    };
    const closed = await deal("Closed", "zqclosed", false), hides = await deal("Hides", "zqhidden", true, ["inside"]), leads = await deal("Leads", closed, true);
    const linked = await deal("Linked", "plain", true);
    await call("records.relate", { type, recordId: linked, field: "parent", toId: closed });
    const names = await form("Name only", "Deal {name}"), prints = await form("Prints inside", "Deal {name} says {inside}"), through = await form("Prints through", "Deal {name} says {inside.inside}");
    await form("Prints linked", "Deal {name} says {parent.inside}");
    const fill = (templateFileId: string, recordId: string, name: string, more: object = {}): Call => ["documents_fill", { templateFileId, recordId, intoFolderId: joint.root, name, format: "md", ...more, ...key() }];
    const makes = (template: string, recordId: string, name: string): Call => ["documents_make", { template, recordId, name, format: "md" }];
    for (const [i, c] of [fill(names, hides, "Q0"), makes("Name only", hides, "Q1")].entries()) {
      const t = await turn(c);
      assert.equal(t.asked.length, 0, `the hidden field is not printed, nothing is asked: ${t.said}`);
      assert.deepEqual(await guestReads(files(`Q${i}%`)), [true], t.said);
    }
    const asksFirst: Call[] = [fill(prints, hides, "S0"), makes("Prints inside", hides, "S1"), fill(names, hides, "S2", { mapping: { name: "inside" } }), fill(through, leads, "S3"), makes("Prints through", leads, "S4")];
    for (const [i, c] of asksFirst.entries()) {
      const t = await turn(c);
      assert.equal(t.asked.length, 1, `S${i}: ${t.said}`);
      assert.deepEqual(files(`S${i}%`), [], "not made before the yes");
    }
    // a real link is not followed by a document yet: asked or refused, the closed words do not come out
    await turn(makes("Prints linked", linked, "S9"));
    assert.deepEqual(files("S9%"), []);

    // an export of the memory graph lands in a folder others read
    const graph = await turn(["memory_graph_export", { scope: "space" }]);
    assert.equal(graph.asked.length, 1, graph.said);
    assert.equal(files("memory-graph%").length, 0);

    // a closed file on a goal's task: when the task is done the goal keeps its files in its folder, which the guest reads; this one is not kept there
    const goalId = idIn(await call("goals.create", { title: "Grow", outcome: "Grow", leadAgentId: agent, deadline: Date.parse("2027-06-01"), finish: { kind: "owner", line: "done" }, projectId: joint.id, start: true }), "gol");
    const { root_task_id: rootTask, folder_id: goalFolder } = q("SELECT * FROM goals_goal WHERE id = ?", goalId)[0];
    const secret = await paper("House numbers");
    const t = await turn(["tasks_create", { title: "Count", kind: "work", parentTaskId: rootTask, fileIds: [secret], ...key() }]);
    const taskId = idIn(t.said, "tsk");
    assert.ok(taskId, t.said);
    for (const to of ["doing", "done"]) await call("tasks.transition", { taskId, to });
    await pumped(d, "the goal saw the task done", async () => (q("SELECT text FROM goals_activity WHERE goal_id = ?", goalId).some((r) => String(r.text).includes("Count is done")) ? "yes" : null));
    for (let i = 0; i < 20; i++) await pumped(d, "a moment more", async () => "yes");
    const open = idIn((await call("files.create", { folderId: goalFolder, name: "Open.md", content: { text: "open" } })).file, "fil");
    assert.deepEqual(await guestReads([open]), [true], "the guest reads the goal's folder");
    assert.deepEqual(files("House numbers%"), [secret], "no copy of the closed file");
    assert.deepEqual(await guestReads([secret]), [false]);
  }));
