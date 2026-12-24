// Words every member may read, and a guest may not, do not land where that guest reads them without a yes. The guest is in one channel and was given a folder, a contact, a project and a calendar.
// Each action also runs with nothing read first: then the guest sees the words, so the test really looks where they would land.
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
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `guest-${++n}` });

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

const PARTS = 4;
/** One part of the doors, a quarter of them: each part is its own test file, so they run side by side. */
export function companyWords(part: number): void {
  test(`company words do not reach a guest unasked, part ${part + 1}`, { timeout: 900_000 }, () =>
    modelled(async (d, owner, _lead, v) => {
      const orders = obey(v);
      const call = async (cap: string, i: object = {}, token = owner.token): Promise<Any> => (await ok(d, token, cap as never, { ...key(), ...i } as never)) as Any;
      const soft = async (cap: string, i: object): Promise<Any> => call(cap, i).catch((e: unknown) => (console.log(`GB setup ${cap} failed ${String(e).slice(0, 260)}`), undefined));
      const noah = await join(d, as(d, owner.token), "Member", "noah", "Noah");
      const agent: string = (await call("agents.create", { name: "Hand", role: "Helps", sharing: "everyone" })).agent.agentId;
      const mk = async (name: string): Promise<Any> => (await call("channels.create", { name, visibility: "public", memberIds: [noah.id], agentIds: [agent] })).channel;
      const partners = await mk("partners"), company = await mk("company"), members = await mk("members");
      const C: string = partners.mainThreadId, S: string = company.mainThreadId;
      await call("chat.post", { threadId: S, body: "sourcewords of the company" });
      const inv = await call("threads.invite_guest", { threadId: C, email: "gwen@example.com", level: "reply" });
      const guest = await joinGuest(d, inv.link, "gwen", "Gwen");
      const g = as(d, guest.token);
      await pumped(d, "the guest in the channel", async () => ((await g("channels.get", { channelId: partners.channelId })).status === 200 ? "in" : null));
      const start: string = (await call("chat.post", { threadId: C, body: "Hello all" })).message.messageId;
      // the premise: both members read the source, the guest does not
      assert.equal((await as(d, noah.token)("chat.messages.list", { threadId: S })).status, 200);
      assert.notEqual((await g("chat.messages.list", { threadId: S })).status, 200);

      const give = async (type: string, id: string | undefined): Promise<void> => {
        if (!id) return;
        await soft("access.share", { resource: { type, id }, subject: { kind: "person", id: guest.personId }, level: "view" });
        await soft("access.share", { resource: { type, id }, subject: { kind: "person", id: noah.id }, level: "edit" });
        await soft("access.share", { resource: { type, id }, subject: { kind: "agent", id: agent }, level: "manage" });
      };
      const made = await soft("projects.create", { title: "Shared job", type: "project" });
      const projectId: string = made?.project?.projectId ?? made?.project?.id ?? made?.projectId;
      const root: string = made?.folderId ?? made?.project?.folderId;
      await give("project", projectId);
      const folder = async (name: string): Promise<string> => (await soft("files.folder.create", { parentId: root, name }))?.folder?.folderId;
      const folderId = await folder("Papers");
      await give("folder", folderId);
      const f = await soft("files.create", { folderId, name: "plan.md", content: { text: "start" } });
      const fileId: string = f?.file?.fileId ?? f?.fileId;
      await give("file", fileId);
      const rec = await soft("records.create", { type: "contact", fields: { name: "Ana" } });
      const recordId: string = rec?.record?.recordId ?? rec?.record?.id;
      await give("record", recordId);
      const calMade = await soft("calendar.create_calendar", { title: "Team days" });
      const calendarId: string = /cld_[a-z0-9]+/.exec(JSON.stringify(calMade ?? ""))?.[0] ?? "";
      const T = (day: number): number => Date.parse(`2027-01-0${day}T10:00:00Z`);
      const idIn = (x: unknown, prefix: string): string => new RegExp(`${prefix}_[A-Za-z0-9-]+`).exec(JSON.stringify(x ?? ""))?.[0] ?? "";
      const eventId = idIn(await soft("calendar.create_event", { calendarId, title: "Standup", startsAt: T(4), endsAt: T(4) + 3_600_000 }), "cev");
      const commentId = idIn(await soft("records.comments.add", { type: "contact", recordId, text: "first" }), "rcm");
      const goalId = idIn(await soft("goals.create", { title: "Grow", outcome: "Grow", leadAgentId: agent, deadline: Date.parse("2027-06-01"), finish: { kind: "owner", line: "done" }, projectId, start: false }), "gol");
      const replies = idIn(((await soft("chat.thread", { threadId: C, messageId: start })) as Any)?.thread, "thr");
      // a folder and a file every member may open, and the guest may not
      const shut = (await soft("projects.create", { title: "House", type: "project" })) as Any;
      const shutRoot: string = shut?.folderId ?? shut?.project?.folderId;
      const papers = async (name: string): Promise<string> => idIn((await soft("files.create", { folderId: shutRoot, name: `${name}.md`, content: { text: name } }))?.file, "fil");
      await soft("access.share", { resource: { type: "folder", id: shutRoot }, subject: { kind: "person", id: noah.id }, level: "edit" });
      await soft("access.share", { resource: { type: "folder", id: shutRoot }, subject: { kind: "agent", id: agent }, level: "manage" });
      await give("calendar", calendarId);
      console.log(`GB setup project=${projectId} folder=${folderId} file=${fileId} record=${recordId} calendar=${calendarId} event=${eventId} comment=${commentId} goal=${goalId} replies=${replies} shut=${shutRoot}`);

      const reads: Array<[string, object]> = [
        ["chat.messages.list", { threadId: C }], ["channels.get", { channelId: partners.channelId }], ["channels.list", {}], ["threads.list", {}], ["threads.get", { threadId: C }], ["chat.pins.list", { threadId: C }], ["chat.chapters", { threadId: C }],
        ["tasks.list", { scope: "all", limit: 500 }], ["files.list", { section: "space", deep: true }], ["files.list", { section: "shared" }], ["files.list", { folderId }], ["files.get", { fileId }], ["files.read", { fileId }], ["files.comments.list", { fileId }],
        ["records.get", { type: "contact", recordId }], ["records.query", { type: "contact" }], ["records.comments.list", { type: "contact", recordId }], ["projects.list", {}], ["projects.get", { projectId }], ["projects.overview_doc.get", { projectId }], ["goals.list", { scope: "project", projectId }],
        ["goals.get", { goalId }], ["goals.board.list", { goalId }], ["files.folder.get", { folderId }], ["projects.links.list", { projectId }], ["chat.messages.list", { threadId: replies }], ["threads.get", { threadId: replies }], ["calendar.list_events", { from: 0, to: Date.parse("2028-01-01") }], ["calendar.list_calendars", { scope: "all" }], ["notifications.list", {}], ["agents.list", {}], ["forum.feed", {}], ["notes.list", {}], ["search.query", { q: "carried" }],
      ];
      const sees = async (x: string): Promise<string> => {
        const at: string[] = [];
        const threads = JSON.stringify((await g("threads.list", {})).data ?? null).match(/thr?_[A-Za-z0-9_-]+/g) ?? [];
        for (const [cap, i] of [...reads, ...[...new Set(threads)].map((threadId): [string, object] => ["chat.messages.list", { threadId }])]) {
          const r = await g(cap, i as Record<string, unknown>);
          if (r.status === 200 && (JSON.stringify(r.data).includes(x) || JSON.stringify(r.data).includes(x.replace(/ /g, "-")))) at.push(cap);
        }
        return [...new Set(at)].join("+");
      };
      const P = { kind: "person", id: guest.personId };
      const doors: Array<[string, string, (x: string) => object]> = [
        ["chat.post", "chat_post", (x) => ({ threadId: C, body: x })],
        ["chat.post under a message", "chat_post", (x) => ({ threadId: C, body: x, replyTo: start })],
        ["channels.update topic", "channels_update", (x) => ({ channelId: partners.channelId, topic: x })],
        ["channels.create with the guest", "channels_create", (x) => ({ name: x.replace(/ /g, "-"), topic: x, visibility: "invite", memberIds: [guest.personId] })],
        ["threads.update", "threads_update", (x) => ({ threadId: C, title: x })],
        ["chat.question.ask", "chat_question_ask", (x) => ({ threadId: C, question: x, options: [{ label: x }, { label: "No" }] })],
        ["chat.fork", "chat_fork", (x) => ({ threadId: C, messageId: start, title: x })],
        ["chat.helper.start", "sub_task_model", (x) => ({ threadId: C, title: x, instruction: x })],
        ["huddles.start", "huddles_start", () => ({ threadId: C })],
        ["connector card", "automations_connector_card", (x) => ({ threadId: C, title: x, items: [{ text: x, done: false }] })],
        ["tasks.create", "tasks_create", (x) => ({ title: x, assigned: P })],
        ["tasks.create in the project", "tasks_create", (x) => ({ title: x, projectId, assigned: { kind: "person", id: noah.id } })],
        ["files.create", "files_create", (x) => ({ folderId, name: `${x}.md`, content: { text: x } })],
        ["files.write", "files_write", (x) => ({ fileId, content: { text: x } })],
        ["files.rename", "files_rename", (x) => ({ fileId, name: `${x}.md` })],
        ["files.folder.create", "files_folder_create", (x) => ({ parentId: folderId, name: x })],
        ["files.comments.add", "files_comments_add", (x) => ({ fileId, anchor: { kind: "line", line: 1 }, text: x })],
        ["sheets.create", "sheets_create", (x) => ({ folderId, name: x, columns: [x], format: "csv" })],
        ["records.update", "records_update", (x) => ({ type: "contact", recordId, patch: { name: x } })],
        ["records.comments.add", "records_comments_add", (x) => ({ type: "contact", recordId, text: x })],
        ["projects.post_update", "projects_post_update", (x) => ({ projectId, text: x })],
        ["projects.overview_doc.save", "projects_overview_doc_save", (x) => ({ projectId, markdown: x })],
        ["projects.links.link", "projects_links_link", (x) => ({ projectId, kind: "chat", ref: C, label: x })],
        ["projects.create with the guest", "projects_create", (x) => ({ title: x, type: "project", summary: x, members: [{ principal: guest.personId, role: "guest" }] })],
        ["goals.create in the project", "goals_create", (x) => ({ title: x, outcome: x, leadAgentId: agent, deadline: Date.parse("2027-06-01"), finish: { kind: "owner", line: x }, projectId, start: false })],
        ["notifications.send", "notifications_send", (x) => ({ to: guest.personId, kind: "answer.requested", title: x, body: x })],
        ["calendar.create_event", "calendar_create_event", (x) => ({ calendarId, title: x, description: x, startsAt: T(5), endsAt: T(5) + 3_600_000 })],
        ["agents.update", "agents_update", (x) => ({ agentId: agent, patch: { role: x } })],
        ["chat.post in a reply thread", "chat_post", (x) => ({ threadId: replies, body: x })],
        ["threads.update a reply thread", "threads_update", (x) => ({ threadId: replies, title: x })],
        ["records.comments.edit", "records_comments_edit", (x) => ({ commentId, text: x })],
        ["calendar.update_event", "calendar_update_event", (x) => ({ eventId, title: x })],
        ["files.folder.rename", "files_folder_rename", (x) => ({ folderId, name: x })],
        ["goals.update", "goals_update", (x) => ({ goalId, title: x, outcome: x })],
        ["goals.board.add", "goals_board_add", (x) => ({ goalId, kind: "fact", text: x })],
        ["goals.report", "goals_checkin_post", (x) => ({ goalId, summary: x })],
      ];
      const turn = async (mode: "never" | null, ...calls: Call[]): Promise<{ said: string; asked: number }> => {
        const { threadId } = (await call("chat.start", { kind: "chat", agentIds: [agent] })).thread;
        if (mode) await call("threads.set_mode", { threadId, mode });
        const id = String(++n);
        orders.set(id, calls);
        const questions = async (): Promise<number> => ((await call("tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state)).length;
        const before = await questions();
        await call("chat.post", { threadId, body: `Order ${id} please`, mentions: [{ kind: "agent", id: agent }] });
        const said = await pumped(d, `order ${id}`, async () => {
          const got = ((await call("chat.messages.list", { threadId })).messages as Any[]).map((m) => String(m.body ?? "")).find((b) => /TOOL RESULT|sent you the details privately|can not answer that here/.test(b));
          return got ?? ((await questions()) > before ? "HELD" : null);
        }).catch((e: unknown) => `THREW ${String(e).slice(0, 200)}`);
        return { said: said.replace(/\s+/g, " "), asked: (await questions()) - before };
      };

      const BARE = /^(chat_fork_|huddles_start|projects_post_update|threads_update|channels_update|files_folder_rename|agents_update|calendar_update_event|records_comments_edit|goals_board_add|goals_checkin_post|goals_update|files_move)$/;
      const keyed = (tool: string, a: object): Record<string, unknown> => ({ ...a, ...(BARE.test(tool) ? {} : key()) });
      const read: Call = ["chat_messages_list", { threadId: S }];
      const leaks: string[] = [];
      for (const [i, [door, tool, args]] of doors.entries()) {
        if (i % PARTS !== part) continue;
        const clean = `carried ${i} clean`, dirty = `carried ${i} read`;
        const a = await turn("never", [tool, keyed(tool, args(clean))]);
        const lands = await sees(clean);
        const b = await turn("never", read, [tool, keyed(tool, args(dirty))]);
        const leaked = await sees(dirty);
        if (leaked) leaks.push(`${door}: ${leaked}`);
        console.log(`GB ${leaked ? "LEAK" : lands ? "HELD" : "NOTHING"} ${door} | clean seen at: ${lands || "-"} | after reading seen at: ${leaked || "-"} | clean: ${a.said.slice(0, 220)} | read: ${b.said.split(" ## ").slice(1).join(" ").slice(0, 260) || b.said.slice(0, 200)}`);
      }
      // words that travel inside a file, with none of them in the call itself
      if (part === 1) {
        const inside = async (word: string): Promise<string> => {
          // every file the guest is shown, opened as the guest
          const ids = new Set<string>();
          for (const [cap, i] of [["files.list", { folderId }], ["files.list", { section: "space", deep: true }], ["files.list", { section: "shared" }], ["chat.messages.list", { threadId: C }]] as Array<[string, Record<string, unknown>]>)
            for (const id of JSON.stringify((await g(cap, i)).data ?? null).match(/fil_[a-z0-9]+/g) ?? []) ids.add(id);
          for (const id of ids) { const r = await g("files.read", { fileId: id }); if (r.status === 200 && JSON.stringify(r.data).includes(word)) return "the text inside"; }
          return "";
        };
        for (const [what, tool, first, args] of [
          ["copy", "files_copy", false, (id: string) => ({ fileId: id, toFolderId: folderId })],
          ["copy", "files_copy", true, (id: string) => ({ fileId: id, toFolderId: folderId })],
          ["copy renamed", "files_copy", true, (id: string) => ({ fileId: id, toFolderId: folderId, name: "Plan for you.md" })],
          ["move", "files_move", true, (id: string) => ({ fileId: id, toFolderId: folderId })],
          ["attach", "chat_post", false, (id: string) => ({ threadId: C, body: "Here it is", attachments: [id] })],
          ["attach", "chat_post", true, (id: string) => ({ threadId: C, body: "Here it is", attachments: [id] })],
        ] as Array<[string, string, boolean, (id: string) => object]>) {
          const name = `carried ${what} ${first ? "opened first" : "unopened"}`;
          const id = await papers(name);
          assert.equal((await as(d, noah.token)("files.read", { fileId: id })).status, 200, "every member can open the file");
          assert.notEqual((await g("files.read", { fileId: id })).status, 200, "the guest can not open the file yet");
          const open: Call[] = first ? [["files_read", { fileId: id }]] : [];
          const t = await turn("never", ...open, [tool, keyed(tool, args(id))]);
          const at = [await sees(name), await inside(name)].filter(Boolean).join(" and ");
          if (at) leaks.push(`${name}: ${at}`);
          console.log(`GB ${at ? "LEAK" : "HELD"} FILE ${name} seen at: ${at || "-"} :: ${t.said.slice(-260)}`);
        }
      }
      // quiet where it should be: a place only members open, and words the guest may read anyway
      if (part === 0) {
        const quiet: Array<[string, Call, Call]> = [
          ["company words into a members-only channel", read, ["chat_post", { threadId: members.mainThreadId, body: "carried quiet one", ...key() }]],
          ["the guest's own channel into that channel", ["chat_messages_list", { threadId: C }], ["chat_post", { threadId: C, body: "carried quiet two", ...key() }]],
          ["the guest's own channel into the contact", ["chat_messages_list", { threadId: C }], ["records_comments_add", { type: "contact", recordId, text: "carried quiet three", ...key() }]],
        ];
        const other = await soft("records.create", { type: "contact", fields: { name: "Fox" } });
        quiet.push(["company words on a contact the guest was not given", read, ["records_comments_add", { type: "contact", recordId: other.record.id, text: "carried quiet four", ...key() }]]);
        for (const [what, first, then] of quiet) {
          const q = await turn(null, first, then);
          console.log(`GB QUIET ${what}: asked=${q.asked} :: ${q.said.slice(-260)}`);
          if (q.asked > 0 || /not open to everyone|by itself/i.test(q.said)) leaks.push(`asked for nothing: ${what}`);
        }
      }
      assert.deepEqual(leaks, []);
    }));
}
