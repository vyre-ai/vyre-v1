// An agent asks before it brings something back from the Trash where a guest, somebody through a page, or somebody it was shared with since can read it. Everything else comes back without a question.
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

test("an agent brings a file or a folder back: asked when somebody new could read it there", { timeout: 600_000 }, () =>
  modelled(async (d, owner, _lead, v) => {
    const orders = obey(v);
    const call = async (cap: string, i: object = {}): Promise<Any> => (await ok(d, owner.token, cap as never, { ...key(), ...i } as never)) as Any;
    const idIn = (x: unknown, prefix: string): string => new RegExp(`${prefix}_[A-Za-z0-9-]+`).exec(JSON.stringify(x ?? ""))?.[0] ?? "";
    const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
    const agent: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
    const partners = (await call("channels.create", { name: "partners", visibility: "public", memberIds: [noah.id], agentIds: [agent] })).channel;
    const inv = await call("threads.invite_guest", { threadId: partners.mainThreadId, email: "gwen@example.com", level: "reply" });
    const guest = await joinGuest(d, inv.link, "gwen", "Gwen");
    const share = (type: string, id: string, kind: string, who: string, level = "view"): Promise<Any> => call("access.share", { resource: { type, id }, subject: { kind, id: who }, level });
    const approvals = async (): Promise<Any[]> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));
    const turn = async (c: Call): Promise<{ said: string; asked: number }> => {
      const { threadId } = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread;
      const id = String(++n), before = new Set((await approvals()).map((t) => t.taskId ?? t.id));
      orders.set(id, [c]);
      const fresh = async (): Promise<number> => (await approvals()).filter((t) => !before.has(t.taskId ?? t.id)).length;
      await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }] });
      const said = await pumped(d, `order ${id}`, async () =>
        ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? "")).find((b) => b.includes("TOOL RESULT")) ?? ((await fresh()) > 0 ? "HELD" : null));
      return { said, asked: await fresh() };
    };
    const made = await call("projects.create", { title: "Closet", type: "project" });
    const root = (made.folderId ?? made.project?.folderId) as string;
    const folder = async (name: string, parentId = root): Promise<string> => {
      const id = idIn((await call("files.folder.create", { name, parentId })).folder, "fld");
      await share("folder", id, "agent", agent, "manage");
      return id;
    };
    const paper = async (name: string, folderId: string): Promise<string> => {
      const id = idIn((await call("files.create", { folderId, name, content: { text: "zqsecret price 991" } })).file, "fil");
      await share("file", id, "agent", agent, "manage");
      return id;
    };
    const page = async (folderId: string): Promise<void> => {
      await call("files.create", { folderId, name: "index.html", content: { text: "<p>welcome</p>" } });
      const site = idIn(await call("sites.artifact_publish", { title: `page ${folderId}`, folderId }), "sit");
      await share("site", site, "person", guest.personId);
    };
    const inTrash = (kind: "file" | "folder", id: string): boolean => (d.db!.all(`SELECT deleted_at AS at FROM files_${kind} WHERE id = ?`, id) as Any[])[0].at !== null;
    const wrong: string[] = [];
    const back = async (why: string, kind: "file" | "folder", id: string, asks: boolean, toFolderId?: string): Promise<void> => {
      const t = await turn(kind === "file" ? ["files_restore", { fileId: id, ...(toFolderId ? { toFolderId } : {}), ...key() }] : ["files_folder_restore", { folderId: id, ...key() }]);
      if (t.asked !== (asks ? 1 : 0) || inTrash(kind, id) !== asks) wrong.push(`${why}: asked ${t.asked}, still in the Trash ${inTrash(kind, id)}: ${t.said}`);
    };
    const drop = (kind: "file" | "folder", id: string): Promise<Any> => (kind === "file" ? call("files.delete", { fileId: id }) : call("files.folder.delete", { folderId: id }));

    // nobody new: no question
    const plain = await folder("Plain");
    await share("folder", plain, "person", noah.id);
    const note = await paper("note.md", plain), other = await paper("other.md", plain);
    await drop("file", note);
    await back("a file, for the people who had it", "file", note, false);
    await drop("folder", plain);
    await back("a folder, for the people who had it", "folder", plain, false);

    // a page the guest opens: the file in place, into it from elsewhere, the folder in place, and the page on a folder inside
    const shown = await folder("Shown");
    await page(shown);
    const offer = await paper("offer.md", shown);
    await drop("file", offer);
    await back("a file behind a page", "file", offer, true);
    await drop("file", other);
    await back("a file from elsewhere, to behind a page", "file", other, true, shown);
    await drop("folder", shown);
    await back("a folder with a page", "folder", shown, true);
    const outer = await folder("Outer"), inner = await folder("Inner", outer);
    await page(inner);
    await drop("folder", outer);
    await back("a folder with a page on a folder inside", "folder", outer, true);

    // no page: a guest on the folder, on a file inside, and a member it was shared with since
    const joint = await folder("Joint");
    await share("folder", joint, "person", guest.personId);
    const deal = await paper("deal.md", joint);
    await drop("file", deal);
    await back("a file in a folder the guest opens", "file", deal, true);
    const mixed = await folder("Mixed"), one = await paper("one.md", mixed);
    await share("file", one, "person", guest.personId);
    await drop("folder", mixed);
    await back("a folder with a file the guest opens", "folder", mixed, true);
    const later = await folder("Later"), draft = await paper("draft.md", later);
    await drop("file", draft);
    await share("folder", later, "person", noah.id);
    await back("a file in a folder shared since", "file", draft, true);

    // a project: its folder comes back with it. Bringing records back is a right an agent gets on purpose
    const base = ((await call("access.roles.list")).roles as Any[]).find((x) => x.name === "Member");
    const role = (await call("access.roles.create", { name: "Record hand", cloneFrom: base.id })).role;
    const roleId = role.id ?? role.roleId, permissions = [...new Set([...(role.permissions ?? base.permissions ?? []), "records.delete"])];
    await call("access.roles.apply", { roleId, permissions, previewHash: (await call("access.roles.preview", { roleId, permissions })).previewHash });
    await call("access.roles.assign", { subject: { kind: "agent", id: agent }, roleId });
    // an agent that empties the folder box, or points it elsewhere, before the delete changes nothing: the server brings back the project's own folder
    const harmless = await folder("Harmless");
    for (const [title, shows, box] of [["Quiet job", false], ["Shown job", true], ["Emptied job", true, ""], ["Pointed job", true, harmless]] as [string, boolean, string?][]) {
      const made = await call("projects.create", { title, type: "project" });
      const top = (made.folderId ?? made.project?.folderId) as string, id = idIn(made, "prj");
      const at = (d.db!.all(`SELECT type, "recordId" FROM projects_project WHERE "projectId" = ?`, id) as { type: string; recordId: string }[])[0]!;
      await share("record", at.recordId, "agent", agent, "manage");
      if (shows) await page(top);
      if (box !== undefined) assert.equal((await turn(["records_update", { ...at, patch: { folder: box }, ...key() }])).asked, 0, `${title}: the edit`);
      await call("records.delete", { ...at });
      for (let k = 0; k < 6; k++) await d.hooks?.pump?.();
      if (!inTrash("folder", top)) await drop("folder", top);
      const t = await turn(["records_restore", { ...at, ...key() }]);
      for (let k = 0; k < 6; k++) await d.hooks?.pump?.();
      if (t.asked !== (shows ? 1 : 0) || inTrash("folder", top) !== shows) wrong.push(`${title}: asked ${t.asked}, folder still in the Trash ${inTrash("folder", top)}: ${t.said}`);
    }
    assert.deepEqual(wrong, []);

    // a person is never asked
    await call("files.restore", { fileId: draft });
    assert.equal(inTrash("file", draft), false);
  }));
