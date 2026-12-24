// An agent asks before it puts something behind a page a guest can open, when the guest may not open the thing itself. The folder is closed to the guest: only the page, on that folder or on one above it, is shared.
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

test("what an agent saves behind a page a guest opens waits for a yes", { timeout: 600_000 }, () =>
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

    const made = await call("projects.create", { title: "Closet", type: "project" });
    const root = (made.folderId ?? made.project?.folderId) as string;
    const folder = async (name: string, parentId: string): Promise<string> => {
      const id = idIn((await call("files.folder.create", { name, parentId })).folder, "fld");
      await share("folder", id, undefined);
      return id;
    };
    const paper = async (name: string, folderId: string, text: string): Promise<string> => {
      const id = idIn((await call("files.create", { folderId, name, content: { text } })).file, "fil");
      await share("file", id, undefined);
      return id;
    };
    const secret = await paper("Closed offer.md", root, "zqsecret price 991");
    await call("documents.mark_template", { fileId: secret, isTemplate: true });
    assert.deepEqual(await guestReads([secret]), [false], "the guest can not open the file");
    // shown: the page is shared with the guest. Own: a page only its owner opens
    const shelf = async (name: string, shown: boolean, below: boolean): Promise<string> => {
      const top = await folder(name, root), into = below ? await folder("sub", top) : top;
      await call("files.create", { folderId: top, name: "index.html", content: { text: "<p>welcome</p>" } });
      const page = idIn(await call("sites.artifact_publish", { title: name, folderId: top }), "sit");
      if (shown) await call("access.share", { resource: { type: "site", id: page }, subject: { kind: "person", id: guest.personId }, level: "view" });
      assert.equal((await g("sites.get", { siteId: page })).status === 200, shown, name);
      assert.notEqual((await g("files.list", { section: "space", folder: into })).status === 200 && JSON.stringify((await g("files.list", { section: "space", folder: into })).data).includes("index.html"), true, "the folder is closed to the guest");
      return into;
    };
    const ways = (into: string, name: string): [string, Call][] => [
      ["fill", ["documents_fill", { templateFileId: secret, intoFolderId: into, name: `${name}-fill`, format: "md", values: {}, ...key() }]],
      ["pdf", ["documents_make_pdf", { fileId: secret, intoFolderId: into, name: `${name}-pdf`, ...key() }]],
      ["copy", ["files_copy", { fileId: secret, toFolderId: into, name: `${name}-copy.md`, ...key() }]],
    ];
    const own = await shelf("Own", false, false), on = await shelf("Shown", true, false), above = await shelf("Above", true, true);
    for (const [way, c] of ways(own, "own")) {
      const t = await turn(c);
      assert.equal(t.asked.length, 0, `a page nobody else opens, ${way}: ${t.said}`);
      assert.equal(files(`own-${way}%`).length, 1, t.said);
    }
    for (const [name, into] of [["on", on], ["above", above]] as const)
      for (const [way, c] of ways(into, name)) {
        const t = await turn(c);
        assert.equal(t.asked.length, 1, `${name}, ${way}: ${t.said}`);
        assert.deepEqual(files(`${name}-${way}%`), [], "not made before the yes");
      }
    // moved there, and typed there after reading it
    const moved = await turn(["files_move", { fileId: secret, toFolderId: on, ...key() }]);
    assert.equal(moved.asked.length, 1, moved.said);
    for (const [name, into] of [["on", on], ["above", above]] as const) {
      const typed = await turn(["files_read", { fileId: secret }], ["files_create", { folderId: into, name: `${name}-typed.md`, content: { text: "zqsecret price 991" }, ...key() }]);
      assert.deepEqual(files(`${name}-typed%`), [], `words it read, typed behind the page: ${typed.said}`);
    }
    const harmless = await turn(["files_create", { folderId: on, name: "hello-typed.md", content: { text: "good morning" }, ...key() }]);
    assert.equal(files("hello-typed%").length, 1, `nothing read, nothing asked: ${harmless.said}`);
  }));
