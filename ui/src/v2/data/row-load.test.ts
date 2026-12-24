// A row page as a caller sees it: what happened in order, facts with their source, what is next and who keeps it, and nothing the person may not open.
import test from "node:test";
import assert from "node:assert/strict";
import { loadRow, dayWords } from "./row-load.ts";
import { DataError } from "../provider/types.ts";

const answers: Record<string, unknown> = {
  "data.row.people": [{ id: "usr_j", name: "Jordan" }],
  "data.row.agents": [{ id: "agt_m", name: "Mira" }],
  "data.row.type": { key: "lead", title: "Lead", plural: "Leads", titleField: "name", fields: [{ key: "name", title: "Name", type: "text" }, { key: "owner", title: "Owner", type: "person" }, { key: "phone", title: "Phone", type: "phone" }] },
  "data.row.record": { id: "rec_1", fields: { name: "Northgate", owner: "agt_m", phone: "555" }, createdAt: 1000 },
  "data.row.source": { kind: "form", actor: "form", at: 2000, state: "counted" },
  "data.row.activity": { entries: [
    { id: "b", kind: "edited", at: 5000, actor: "agt_m", field: "phone", from: null, to: "555" },
    { id: "a", kind: "created", at: 1000, actor: "usr_j" },
  ] },
  "data.row.threads": { threads: [{ threadId: "thr_1", title: "Seats question", createdAt: 500, lastMessageAt: 3000, listed: true }, { threadId: "thr_9", title: "Comment replies", createdAt: 600, listed: false }] },
  "data.row.tasks": { tasks: [{ id: "tsk_2", title: "Send the price", state: "todo", due: 9000 }, { id: "tsk_1", title: "Call back", state: "done" }, { id: "tsk_3", title: "Dropped", state: "canceled" }] },
  "data.row.comments": [{ commentId: "rcm_1", text: "Asked for twelve seats", by: "usr_j", at: 4000, replying: [] }],
};
const data = (refuse: Record<string, string> = {}) => ({
  get: async (q: string) => {
    if (refuse[q]) throw new DataError("No.", refuse[q]);
    return answers[q] ?? null;
  },
});

test("what happened is in the order it happened, and says who was an agent", async () => {
  const p = await loadRow(data(), "lead~rec_1");
  assert.deepEqual(p.events.map((e) => [e.at, e.who, e.kind]), [[1000, "Jordan", "person"], [3000, "", "person"], [4000, "Jordan", "person"], [5000, "Mira", "agent"]]);
  assert.equal(p.title, "Northgate");
  assert.equal(p.keeper?.name, "Mira");
  assert.deepEqual(p.next, ["Send the price"]);
});

test("each fact says where it came from, and a stranger\u0027s words are marked", async () => {
  const p = await loadRow(data(), "lead~rec_1");
  const phone = p.facts.find((f) => f.name === "Phone")!;
  assert.match(phone.source, /^From a form/);
  assert.equal(phone.outside, true);
});

test("what a person may not open is left out without a word, a broken read is said", async () => {
  const denied = await loadRow(data({ "data.row.threads": "permission.no_grant", "data.row.tasks": "validation.not_found" }), "lead~rec_1");
  assert.equal(denied.events.some((e) => e.text.includes("Seats question")), false);
  assert.equal(denied.partly, false);
  const broken = await loadRow(data({ "data.row.threads": "internal.unexpected" }), "lead~rec_1");
  assert.equal(broken.partly, true);
});

test("a row nothing happened to is empty, with no made-up content", async () => {
  const bare = { get: async (q: string) => (q === "data.row.type" ? answers[q] : q === "data.row.record" ? { id: "rec_2", fields: { name: "New one" } } : null) };
  const p = await loadRow(bare, "lead~rec_2");
  assert.deepEqual([p.events, p.next, p.keeper, p.facts], [[], [], null, []]);
});

test("a row of a connected database shows what is in it now, with no history", async () => {
  const db = { get: async (q: string) => (q === "data.row.db" ? { columns: [{ name: "id", key: true }, { name: "city" }], rows: [["7", "Phuket"]] } : null) };
  const p = await loadRow(db, "db~db_1~0~7~public.shops");
  assert.equal(p.title, "7");
  assert.deepEqual(p.facts.map((f) => [f.name, f.value]), [["id", "7"], ["city", "Phuket"]]);
  assert.match(p.facts[0]!.source, /database/);
  assert.equal(p.writable, false);
});

/** A fake that answers each name by what was asked. */
/** What a part is asked with; each fake reads the one it needs. */
type Asked = { type: string; field: string; cursor?: string; messageId: string };
type Fakes = Record<string, (input: Asked) => unknown>;
const made = (over: Fakes) => ({
  get: async (q: string, input?: unknown) => (over[q] ? over[q]!(input as Asked) : (answers[q] ?? null)),
});
const linkedType = { key: "contact", plural: "Contacts", titleField: "name", fields: [{ key: "name", title: "Name" }, { key: "company", title: "Company", options: { target: "company" } }] };
const hidden = () => { throw new DataError("No.", "validation.not_found"); };
const person = (over: Fakes = {}) => made({
  "data.row.type": () => linkedType,
  "data.row.record": (i) => (i.type === "company" ? hidden() : { fields: { name: "Dana" } }),
  "data.row.activity": () => ({ entries: [] }),
  "data.row.threads": () => ({ threads: [] }),
  "data.row.tasks": () => ({ tasks: [] }),
  "data.row.comments": () => [],
  "data.row.mail": () => ({ items: [] }),
  ...over,
});

test("a change that points at a row the person may not open leaves no line at all", async () => {
  const urn = { urn: "urn:vyre:record/rec_secret" };
  const p = await loadRow(person({ "data.row.activity": () => ({ entries: [
    { kind: "edited", at: 1, actor: "usr_j", field: "company", from: null, to: [urn] },
    { kind: "linked", at: 2, actor: "usr_j", field: "company", to: urn },
    { kind: "unlinked", at: 3, actor: "usr_j", field: "company", from: urn },
    { kind: "edited", at: 4, actor: "usr_j", field: "company", from: urn, to: null },
  ] }) }), "contact~rec_1");
  assert.deepEqual(p.events, []);
});

test("a row linked earlier and open to the person is named", async () => {
  const p = await loadRow(person({
    "data.row.record": (i) => (i.type === "company" ? { fields: { name: "Granite" } } : { fields: { name: "Dana" } }),
    "data.row.activity": () => ({ entries: [{ kind: "unlinked", at: 3, actor: "usr_j", field: "company", from: { urn: "urn:vyre:record/rec_old" } }] }),
  }), "contact~rec_1");
  assert.deepEqual(p.events.map((e) => e.text), ["unlinked Company"]);
});

test("what a stranger did through a form or a link is marked as from outside", async () => {
  const p = await loadRow(person({ "data.row.activity": () => ({ entries: [{ kind: "created", at: 1, actor: "act_anon_abc" }] }) }), "contact~rec_1");
  assert.deepEqual(p.events.map((e) => [e.who, e.kind]), [["A visitor", "outside"]]);
  for (const kind of ["form", "sync", "import"]) {
    const q = await loadRow(made({ "data.row.source": () => ({ kind, at: 1 }) }), "lead~rec_1");
    assert.equal(q.facts[0]!.outside, true, kind);
  }
});

test("what we sent says who sent it, and an agent is never shown as a person", async () => {
  const mail = (id: string, kind: string, extra = {}) => ({ kind, id, at: Number(id.slice(-1)), direction: "out", title: "Hello", ref: { kind: kind === "email" ? "mail_message" : kind, id }, ...extra });
  const p = await loadRow(person({
    "data.row.mail": () => ({ items: [mail("eml_1", "email"), mail("eml_2", "email"), mail("eml_3", "email"), mail("eml_4", "email"), mail("cal_5", "call"), { kind: "meeting", id: "mtg_6", at: 6, title: "Demo" }] }),
    "data.row.sent": (i) => (({ eml_1: { sentBy: { kind: "agent", id: "usr_j" } }, eml_2: { sentBy: { kind: "agent", id: "agt_m" } }, eml_3: { sentBy: { kind: "person", id: "usr_j" } } }) as Record<string, unknown>)[i.messageId] ?? hidden(),
  }), "contact~rec_1");
  assert.deepEqual(p.events.map((e) => [e.who, e.kind]), [["An agent for Jordan", "agent"], ["Mira", "agent"], ["Jordan", "person"], ["Sent by us", "app"], ["Called by us", "app"], ["Calendar", "app"]]);
});

test("work that was canceled is not next, and inner chats are not history", async () => {
  const p = await loadRow(data(), "lead~rec_1");
  assert.deepEqual(p.next, ["Send the price"]);
  assert.equal(p.events.some((e) => e.text.includes("Comment replies")), false);
});

test("open tasks are read to the end, and history that goes further back says so", async () => {
  const p = await loadRow(person({
    "data.row.tasks": (i) => (i.cursor ? { tasks: [{ title: "Oldest", state: "todo", due: 1 }] } : { tasks: [{ title: "Newest", state: "todo", due: 2 }], next: "p2" }),
    "data.row.activity": () => ({ entries: [], next: 5 }),
    "data.row.mail": () => ({ items: [], next: "m" }),
  }), "contact~rec_1");
  assert.deepEqual(p.next, ["Oldest", "Newest"]);
  assert.deepEqual(p.cut, ["changes", "mail and calls"]);
});

test("a day of another year says its year", () => {
  const now = new Date(2026, 5, 1).getTime();
  assert.equal(dayWords(new Date(2026, 11, 2).getTime(), now), "2 Dec");
  assert.equal(dayWords(new Date(2025, 11, 2).getTime(), now), "2 Dec 2025");
});

test("a form that asks only for a name still says a visitor added the row", async () => {
  const p = await loadRow(person({
    "data.row.record": () => ({ fields: { name: "Pay this account now" } }),
    "data.row.source": (i) => (i.field === "name" ? { kind: "form", actor: "form", at: 1000 } : null),
    "data.row.activity": () => ({ entries: [{ kind: "created", at: 1000, actor: "svc_host" }] }),
  }), "contact~rec_1");
  assert.deepEqual(p.events.map((e) => [e.who, e.kind]), [["A visitor", "outside"]]);
  assert.deepEqual(p.facts, [], "the name is the title, not a fact");
});

test("a change the history marks as a form's is a visitor's, with no fact left to say so", async () => {
  const p = await loadRow(person({ "data.row.activity": () => ({ entries: [{ kind: "created", at: 1, actor: "form" }] }) }), "contact~rec_1");
  assert.deepEqual(p.events.map((e) => [e.who, e.kind]), [["A visitor", "outside"]]);
});

test("mail an automation or a service sent for a person is not shown as that person's own", async () => {
  const mail = (id: string, at: number) => ({ kind: "email", id, at, direction: "out", title: "Hello" });
  const p = await loadRow(person({
    "data.row.mail": () => ({ items: [mail("eml_1", 1), mail("eml_2", 2), mail("eml_3", 3)] }),
    "data.row.sent": (i) => ({ sentBy: { kind: i.messageId === "eml_2" ? "service" : "automation", id: i.messageId === "eml_3" ? "usr_gone" : "usr_j" } }),
  }), "contact~rec_1");
  assert.deepEqual(p.events.map((e) => [e.who, e.actorId, e.kind]), [["An automation for Jordan", "", "app"], ["Sent by us", "", "app"], ["An automation", "", "app"]]);
});
