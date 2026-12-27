// What an agent gets of a list and of a search, and what then counts as read (host/src/seams/answer-names.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { givenTo, withoutClosed } from "../host/src/seams/answer-names.ts";
import { closedFor, type ClosedDeps } from "../lib/answer-closed.ts";
import { hasReads, hasShown, noteReads, peekReads, takeReads } from "../host/src/seams/answer-reads.ts";

const KNOWN: Record<string, string> = {
  tsk_1open: "task",
  tsk_2shut: "task",
  thr_1open: "thread",
  thr_2shut: "thread",
  chn_2shut: "channel",
  prj_1open: "project",
  prj_2shut: "project",
};
const typeOf = (id: string): string | undefined => KNOWN[id];
const open = (r: { id: string | null }): boolean => r.id?.endsWith("open") === true;
const SPACE = { type: "space", id: null };
type Lines = Record<string, unknown>[];
type Answer = { tasks: Lines; hits: Lines; goal: unknown; total: number };
const give = (cap: string, answer: unknown, alone = false): { answer: Answer; reads: string[] } => {
  const g = givenTo(cap, SPACE, answer, typeOf, open, alone);
  return { answer: g.answer as Answer, reads: g.reads.map((r) => (r.id === null ? r.type : `${r.type}:${r.id}`)).sort() };
};

test("a list of titles, states and dates is only names", () => {
  const tasks = [{ id: "tsk_2shut", title: "Call Cedar", state: "open", due: 5, threadId: "thr_2shut", assigned: { kind: "person", id: "usr_1aaaa", name: "Mia" } }];
  const g = give("tasks.list", { tasks, total: 1 });
  assert.deepEqual(g.answer, { tasks, total: 1 });
  assert.deepEqual(g.reads, ["^names:task:tsk_2shut"]);
});
test("a list leaves out the words of something closed, and keeps and counts those of something open", () => {
  const g = give("tasks.list", {
    tasks: [
      { id: "tsk_1open", title: "Paint", description: "Use white" },
      { id: "tsk_2shut", title: "Cedar", description: "Pays 310k" },
    ],
  });
  assert.deepEqual(g.answer.tasks, [
    { id: "tsk_1open", title: "Paint", description: "Use white" },
    { id: "tsk_2shut", title: "Cedar" },
  ]);
  assert.deepEqual(g.reads, ["^names:task:tsk_2shut", "task:tsk_1open"]);
});
test("a field nobody has looked at yet is left out, also deep in a line and on a line access does not know", () => {
  const g = give("goals.list", {
    goals: [
      { id: "gol_1aaaa", title: "Sell", projectId: "prj_2shut", tasks: [{ title: "Call", secret: "310k" }] },
      { id: "gol_2aaaa", title: "Buy", secret: "310k" },
    ],
  });
  assert.equal(JSON.stringify(g.answer).includes("310k"), false);
  assert.deepEqual(g.reads, ["^names:*", "^names:project:prj_2shut"]);
});
test("words beside the list still count", () => {
  assert.deepEqual(give("tasks.list", { tasks: [], summary: "Cedar pays 310k" }).reads, ["*"]);
});
test("an opened project only says which chat is its own: the chat is not read, nor its name seen", () => {
  const project = { projectId: "prj_1open", title: "Harbour", channelId: "chn_2shut", threadId: "thr_2shut" };
  const g = give("projects.get", { project });
  assert.deepEqual(g.answer, { project });
  assert.deepEqual(g.reads, ["project:prj_1open"]);
  // words that belong to a chat still count, also in the same answer
  const chats = [{ threadId: "thr_2shut", title: "Cedar pays 310k" }];
  assert.deepEqual(give("projects.get", { project, chats }).reads, ["^names:thread:thr_2shut", "project:prj_1open"]);
  assert.deepEqual(give("projects.get", { project: { ...project, chats } }).reads, ["^names:thread:thr_2shut", "project:prj_1open"]);
});
test("something opened counts as itself, and what hangs on it only as names", () => {
  const goal = { id: "gol_1aaaa", title: "Sell", why: "Pays 310k", projectId: "prj_2shut" };
  const g = give("goals.get", { goal, tasks: [{ id: "tsk_2shut", title: "Call" }] });
  assert.deepEqual(g.answer.goal, goal);
  assert.deepEqual(g.reads, ["^names:task:tsk_2shut", "project:prj_2shut"]);
  assert.deepEqual(give("tasks.get", { task: { id: "tsk_2shut", title: "Call" } }).reads, ["task:tsk_2shut"]);
});

const HITS = [
  { kind: "task", id: "tsk_1open", title: "Paint", snippet: "Use white" },
  { kind: "task", id: "tsk_2shut", title: "Cedar", snippet: "Pays 310k" },
];
const LINES = [
  { messageId: "msg_1aaaa", threadId: "thr_1open", snippet: "white it is" },
  { messageId: "msg_2aaaa", threadId: "thr_2shut", snippet: "they pay 310k", thread: { title: "Cedar" } },
];
test("a search with a person there shows its words and counts them, a hit that is only a title is a name", () => {
  const g = give("search.query", { hits: [...HITS, { kind: "goal", id: "gol_1aaaa", title: "Sell Cedar", snippet: "Sell [Cedar]" }] });
  assert.equal(g.answer.hits[1].snippet, "Pays 310k");
  assert.deepEqual(g.reads, ["^names:*", "task:tsk_1open", "task:tsk_2shut"]);
  assert.deepEqual(give("chat.search", { hits: LINES }).reads, ["thread:thr_1open", "thread:thr_2shut"]);
});
test("how a chat search went is no words: a count beside the hits closes nothing", () => {
  const whole = { hits: [], meaning: false, sealedChats: 0, tookMs: 3 };
  assert.deepEqual(give("chat.search", whole).reads, []);
  assert.deepEqual(give("chat.search", { ...whole, hits: LINES, sealedChats: 2 }, true).reads, ["^names:thread:thr_2shut", "thread:thr_1open"]);
});
test("a search by an agent no person started shows the words only of what everybody may open", () => {
  const all = give("search.query", { hits: [...HITS, { kind: "goal", id: "gol_1aaaa", title: "Sell", snippet: "for 310k", more: "310k" }] }, true);
  assert.equal(all.answer.hits[0].snippet, "Use white");
  assert.equal(all.answer.hits[1].title, "Cedar");
  assert.equal(JSON.stringify(all.answer).includes("310k"), false);
  assert.deepEqual(all.reads, ["^names:*", "^names:task:tsk_2shut", "task:tsk_1open"]);
  const chat = give("chat.search", { hits: LINES }, true);
  assert.deepEqual(chat.answer.hits[0], LINES[0]);
  assert.deepEqual(chat.answer.hits[1], { ...LINES[1], snippet: "" });
  assert.deepEqual(chat.reads, ["^names:thread:thr_2shut", "thread:thr_1open"]);
});

const note = (thread: string, type: string, ids: string[]): void =>
  noteReads({ thread, agent: "agt_1aaaa", asker: "usr_1aaaa" }, ids.map((id) => ({ type, id })));
test("names hold no write back, and an answer in the chat is still checked against them", () => {
  const at = ["thr_n1", "agt_1aaaa", "usr_1aaaa"] as const;
  note("thr_n1", "^names:task", ["tsk_2shut"]);
  assert.deepEqual(peekReads(...at), []);
  assert.equal(hasReads(...at), false);
  assert.equal(hasShown(...at), true);
  assert.deepEqual(takeReads(...at).map((r) => `${r.type}:${r.id}`), ["task:tsk_2shut"]);
});
test("a long list of names does not make the chat count as one that read too much, and leaves room for what is read after it", () => {
  const at = ["thr_n2", "agt_1aaaa", "usr_1aaaa"] as const;
  note("thr_n2", "^names:task", Array.from({ length: 6000 }, (_, i) => `tsk_${i}aaaa`));
  assert.deepEqual(peekReads(...at), []);
  note("thr_n2", "task", ["tsk_2shut"]);
  assert.deepEqual(peekReads(...at).map((r) => `${r.type}:${r.id}`), ["task:tsk_2shut"]);
  assert.equal(takeReads(...at).some((r) => r.type === "*"), true);
});

/** What is left out of a list for a chat that somebody else reads too, judged by the real rule: here both may open whatever does not end in "shut". */
const forBoth = async (cap: string, answer: unknown): Promise<Record<string, unknown> | null> => {
  const d: ClosedDeps = { call: async () => ({}), mayAll: (_p, _a, r) => r.id?.endsWith("shut") !== true, readsChat: () => true, nothingMissing: () => true };
  const less = await withoutClosed(cap, answer, typeOf, async (things) => {
    const out = [];
    for (const r of things) if (await closedFor(d, r, ["usr_other"], "usr_asker")) out.push(r);
    return out;
  });
  return less && less.answer;
};

test("in a chat others read, a line nobody can place is left out like a closed one", async () => {
  const known = { id: "tsk_1open", title: "Call Cedar" };
  const less = await forBoth("tasks.list", { tasks: [known, { id: "zzz_9", title: "Nobody knows what this is" }] });
  assert.deepEqual(less, { tasks: [known] });
});

test("in a chat others read, old talks, events, meetings, quotes, runs and automations lose the lines of a closed thing", async () => {
  const about = (id: string) => ({ subject: { type: "task", id }, payload: { title: id } });
  const by = (field: string) => (id: string) => ({ [field]: id, text: id });
  const rows: [cap: string, list: string, line: (id: string) => object][] = [
    ["chat.transcript.search", "hits", by("threadId")],
    ["chat.history.search", "hits", by("threadId")],
    ["events.list", "events", about],
    ["events.since", "events", about],
    ["calendar.list_events", "events", by("calendarId")],
    ["meetings.list", "meetings", by("id")],
    ["runs.list", "runs", by("id")],
    ["automations.list", "automations", by("id")],
    ["memory.quote", "quotes", by("threadId")],
  ];
  for (const [cap, list, line] of rows) {
    assert.deepEqual(await forBoth(cap, { [list]: [line("tsk_1open"), line("tsk_2shut")] }), { [list]: [line("tsk_1open")] }, cap);
    assert.deepEqual(await forBoth(cap, { [list]: [line("tsk_1open")] }), { [list]: [line("tsk_1open")] }, `${cap}: nothing closed, nothing left out`);
  }
});

test("a list that lost a line says how many are left", async () => {
  const known = { id: "tsk_1open", title: "Call Cedar" };
  const less = await forBoth("tasks.list", { tasks: [known, { id: "tsk_2shut", title: "Call Birch" }], total: 2, count: 2, more: "x" });
  assert.deepEqual(less, { tasks: [known], total: 1, count: 1, more: "x" });
});


test("a list no rule names loses its closed lines too, however deep they stand, and keeps what is no thing at all", async () => {
  const open = { id: "tsk_1open", title: "Call Cedar" };
  const shut = { id: "tsk_2shut", title: "Call Birch" };
  assert.deepEqual(await forBoth("some.new_list", { groups: [{ name: "Late", items: [open, shut], ids: ["tsk_1open", "tsk_2shut"] }] }), {
    groups: [{ name: "Late", items: [open], ids: ["tsk_1open"] }],
  });
  assert.deepEqual(await forBoth("some.new_list", { fields: [{ name: "Price", kind: "number" }] }), { fields: [{ name: "Price", kind: "number" }] });
  assert.equal(await forBoth("some.new_read", { text: "310k" }), null);
});
test("a line that only holds a closed thing one level down goes too, whole", async () => {
  const closed = async (things: { type: string; id: string | null }[]) => things.filter((r) => r.id?.endsWith("shut"));
  const items = [
    { task: { id: "tsk_2shut", title: "Cedar pays 310k" }, reason: "review" },
    { task: { id: "tsk_1open", title: "Paint" }, reason: "ask" },
    { by: { kind: "person", id: "usr_1aaaa", name: "Mia" }, reason: "hello" },
  ];
  const less = await withoutClosed("tasks.needs_you", { items, total: 3 }, typeOf, closed);
  assert.deepEqual(less, { answer: { items: items.slice(1), total: 2 }, cut: true });
});
