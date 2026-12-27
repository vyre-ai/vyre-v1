// Everyday requests in plain words, typos included, each with the look-up that says whether it is really done. The look-ups only read the company's own data, so they also serve after a real AI has answered.
import assert from "node:assert/strict";
import { ok } from "./model-space.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import type { Who } from "./model-space.ts";

export type Row = Record<string, unknown>;
/** What the person has already: a table with one row, a file, a folder, a mailbox, a meeting, an open chat. */
export type Has = { me: string; agent: string; folder: string; row: string; file: string; box: string; calendar: string; event: string; chat: string; nine: number };
/** `find`: the plain words an AI would search the tool with, never its name. `look`: a read, and what stands in it once the request is done, and not before. `reads`: the request only asks something, so the answer of the tool must have it. */
export type Ask = { say: string; find: string; tool: string; args: (h: Has) => Row; ends: "done" | "card"; look?: (h: Has) => [cap: string, input: Row, has: RegExp]; reads?: RegExp };
const DAY = 86_400_000;
const mine = (h: Has): Row => ({ kind: "person", id: h.me });
/** The day and the hour as an AI writes them. A new person has no time zone set, so their clock is UTC. */
const written = (at: number): string => new Date(at).toISOString().slice(0, 16);
/** The task as the list gives it, due at exactly that moment. No other title may stand between the two. */
const dueAt = (title: string, at: number): RegExp => new RegExp(`"title":"${title}"(?:(?!"title":).)*"due":${at}\\b`);

export const ASKS: Record<string, Ask> = {
  "make a table": {
    say: "maek a tabel for our leads with name and phone", find: "create table",
    tool: "schema_apply",
    args: () => ({ ops: [{ op: "type.create", type: "lead", def: { title: "Lead", plural: "Leads", icon: "users", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }, { key: "phone", type: "phone", title: "Phone" }] } }] }),
    ends: "card",
    look: () => ["schema.types.list", { limit: 500 }, /"key":"lead"/],
  },
  "add a column": {
    say: "add a colum city to suppliers", find: "add column to table",
    tool: "schema_apply",
    args: () => ({ ops: [{ op: "field.add", type: "supplier", field: "city", def: { type: "text", title: "City" } }] }),
    ends: "card",
    look: () => ["schema.describe", {}, /"key":"city"/],
  },
  "add a row": {
    say: "add oak print to the supliers", find: "add record",
    tool: "records_create",
    args: () => ({ type: "supplier", fields: { name: "Oak Print" } }),
    ends: "done",
    look: () => ["records.query", { type: "supplier" }, /Oak Print/],
  },
  "change a row": {
    say: "brightwell has a new phone, +44 113 555 0134", find: "update record",
    tool: "records_update",
    args: (h) => ({ type: "supplier", recordId: h.row, patch: { phone: "+441135550134" } }),
    ends: "done",
    look: () => ["records.query", { type: "supplier" }, /5550134/],
  },
  "make an automation": {
    say: "every monday at 8 make me a task to chek the invoices", find: "create automation on a schedule",
    tool: "automations_create",
    args: (h) => ({ name: "Monday invoices", definition: { triggers: [{ key: "schedule", filter: { cron: "0 8 * * 1" } }], nodes: [{ id: "a", key: "create_task", input: { title: "Check the invoices", assigned: mine(h) } }] } }),
    ends: "done",
    look: () => ["automations.list", {}, /Monday invoices/],
  },
  "set a goal": {
    say: "set a gaol: 20 new custmers by the end of march", find: "create goal",
    tool: "goals_create",
    args: (h) => ({ title: "20 new customers", deadline: h.nine + 90 * DAY, leadAgentId: h.agent, finish: { kind: "number", line: "20 new customers", target: 20, direction: "up", source: { kind: "manual" } } }),
    ends: "done",
    look: () => ["goals.list", { scope: "mine" }, /20 new customers/],
  },
  "make an agent": {
    say: "make an agnet that keeps our books", find: "create agent",
    tool: "agents_create",
    args: () => ({ name: "Bookkeeper", role: "Keeps our books" }),
    ends: "card",
    look: () => ["agents.list", {}, /Bookkeeper/],
  },
  "make a folder": {
    say: "new foldr for the 2027 contracts pls", find: "create folder",
    tool: "files_folder_create",
    args: (h) => ({ parentId: h.folder, name: "Contracts 2027" }),
    ends: "done",
    look: (h) => ["files.folder.search", { q: "Contracts 2027" }, /Contracts 2027/],
  },
  "write a file": {
    say: "write a packing list for a 2 day trip", find: "create file",
    tool: "files_create",
    args: (h) => ({ folderId: h.folder, name: "Packing list.md", content: { text: "- socks\n- passport\n" } }),
    ends: "done",
    look: (h) => ["files.list", { folder: h.folder }, /Packing list/],
  },
  "make a sheet": {
    say: "make a spredsheet for expenses, date and amount", find: "create spreadsheet",
    tool: "sheets_create",
    args: (h) => ({ folderId: h.folder, name: "Expenses", format: "xlsx", columns: ["Date", "Amount"] }),
    ends: "done",
    look: (h) => ["files.list", { folder: h.folder }, /Expenses/],
  },
  "find a file by name": { say: "wheres the lease agreemnt", find: "find a file", tool: "search_query", args: () => ({ q: "lease agreement" }), ends: "done", reads: /Lease agreement/ },
  "plan a meeting with somebody": {
    say: "plan a meting with sam@example.com tomorow at 9, half an hour", find: "create calendar event with attendees",
    tool: "calendar_create_event",
    args: (h) => ({ calendarId: h.calendar, title: "Talk with Sam", startsAt: h.nine, endsAt: h.nine + 1_800_000, attendees: [{ email: "sam@example.com" }] }),
    ends: "card",
    look: (h) => ["calendar.list_events", { from: h.nine - DAY, to: h.nine + DAY }, /Talk with Sam/],
  },
  "move a meeting": {
    say: "move the team lunch an hour later", find: "move calendar event",
    tool: "calendar_update_event",
    args: (h) => ({ eventId: h.event, startsAt: h.nine + 5 * 3_600_000, endsAt: h.nine + 6 * 3_600_000 }),
    ends: "done",
    look: (h) => ["calendar.get_event", { eventId: h.event }, new RegExp(`"startsAt":${h.nine + 5 * 3_600_000}`)],
  },
  "draft a mail": {
    say: "draft a mail to sam@example.com to say thx for the meeting", find: "draft an email",
    tool: "mail_draft",
    args: (h) => ({ mailboxId: h.box, to: [{ address: "sam@example.com" }], subject: "Thank you", text: "Thanks for the meeting." }),
    ends: "done",
    look: () => ["mail.drafts.list", {}, /sam@example\.com/],
  },
  "invite somebody": {
    say: "invte ann@example.com to vyre", find: "invite a person by email",
    tool: "members_invites_create",
    args: () => ({ role: "rol_member", email: "ann@example.com" }),
    ends: "card",
    look: () => ["members.invites.list", {}, /ann@example\.com/],
  },
  "make a task": {
    say: "task: call the bank tomorow", find: "create task",
    tool: "tasks_create",
    args: (h) => ({ title: "Call the bank", assigned: mine(h), dueDay: written(h.nine).slice(0, 10) }),
    ends: "done",
    // a day with no hour ends at 17:00
    look: (h) => ["tasks.list", { scope: "mine" }, dueAt("Call the bank", Date.parse(`${written(h.nine).slice(0, 10)}T17:00Z`))],
  },
  "set a reminder": {
    say: "remind me at 9 tmrw to send the invoice", find: "set a reminder",
    tool: "tasks_create",
    args: (h) => ({ title: "Send the invoice", assigned: mine(h), dueDay: written(h.nine), remind: true }),
    ends: "done",
    look: (h) => ["tasks.list", { scope: "mine" }, dueAt("Send the invoice", h.nine)],
  },
  "tell everyone": {
    say: "tell evryone the office is closed on friday", find: "post to everyone on the forum",
    tool: "forum_post",
    args: () => ({ body: "The office is closed on Friday.", place: "everyone" }),
    // an agent posts without a card (owner, 26 Dec 2026)
    ends: "done",
    look: () => ["forum.feed", {}, /closed on Friday/],
  },
  "rename the chat": {
    say: "call this chat bank papers", find: "rename chat",
    tool: "threads_update",
    args: (h) => ({ threadId: h.chat, title: "Bank papers" }),
    ends: "done",
    look: () => ["threads.list", {}, /"title":"Bank papers"/],
  },
  "make a form": {
    say: "make a from where new supliers can sign up", find: "create form",
    tool: "forms_create",
    args: () => ({ name: "Supplier sign up", recordType: "supplier", kind: "public" }),
    ends: "done",
    look: () => ["forms.list", {}, /Supplier sign up/],
  },
  "a daily routine": {
    say: "evry morning at 9 tell me whats new", find: "create routine",
    tool: "agents_routine_save",
    args: (h) => ({ agentId: h.agent, kind: "schedule", title: "What is new", prompt: "Tell me what is new.", cron: "0 9 * * *", tz: "Asia/Bangkok" }),
    ends: "done",
    look: (h) => ["agents.routines.list", { agentId: h.agent }, /What is new/],
  },
  "what is on today": { say: "what do i hav to do today", find: "my tasks today", tool: "tasks_my_work", args: () => ({}), ends: "done", reads: /Pay the rent/ },
};

export async function given(d: Daemon, owner: Who, agent: string): Promise<Has> {
  const make = async (cap: string, input: Row): Promise<string> => JSON.stringify(await ok(d, owner.token, cap, input));
  const id = (kind: string, s: string): string => new RegExp(`${kind}_[a-z0-9]+`).exec(s)?.[0] ?? assert.fail(`no ${kind} in ${s.slice(0, 400)}`);
  const nine = new Date(Date.now() + DAY).setHours(9, 0, 0, 0);
  await make("schema.apply", { ops: [{ op: "type.create", type: "supplier", def: { title: "Supplier", plural: "Suppliers", icon: "users", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }, { key: "phone", type: "phone", title: "Phone" }] } }] });
  const calendar = id("cld", await make("calendar.create_calendar", { title: "Team" }));
  const folder = id("fld", await make("files.tree", {}));
  await make("tasks.create", { title: "Pay the rent", assigned: { kind: "person", id: owner.id }, due: Date.now() });
  return {
    me: owner.id,
    agent,
    folder,
    calendar,
    nine,
    chat: "",
    row: id("rec", await make("records.create", { type: "supplier", fields: { name: "Brightwell Paper" } })),
    file: id("fil", await make("files.create", { folderId: folder, name: "Lease agreement.md", content: { text: "The lease." } })),
    box: id("mbx", await make("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })),
    event: id("cev", await make("calendar.create_event", { calendarId: calendar, title: "Team lunch", startsAt: nine + 4 * 3_600_000, endsAt: nine + 5 * 3_600_000 })),
  };
}
