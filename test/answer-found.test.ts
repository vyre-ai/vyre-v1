// What a search or a list gave an agent is known from the answer itself (host/src/seams/answer-found.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { gaveOf } from "../host/src/seams/answer-found.ts";
import { LEFT_OF, SAME_FOR_ALL, SAME_LINES } from "../lib/same-for-all.ts";
import { registry } from "../generated/registry.ts";

const KNOWN: Record<string, string> = {
  tsk_1aaaa: "task",
  tsk_2aaaa: "task",
  thr_1aaaa: "thread",
  chn_1aaaa: "channel",
  rec_1aaaa: "record",
  agt_1aaaa: "agent",
  aut_1aaaa: "automation",
  prj_1aaaa: "project",
  rt_deal: "record_type",
  con_1aaaa: "connection",
  vlt_1aaaa: "vault_item",
  sko_1aaaa: "skill",
  fil_1aaaa: "file",
  fil_2aaaa: "file",
};
const typeOf = (id: string): string | undefined => KNOWN[id];
const SPACE = { type: "space", id: null };
const gave = (cap: string, answer: unknown, target: { type: string; id: string | null } = SPACE): string[] =>
  gaveOf(cap, target, answer, typeOf)
    .map((r) => (r.id === null ? r.type : `${r.type}:${r.id}`))
    .sort();

test("every item of a list is a read of its own, and what it points at is not", () => {
  assert.deepEqual(gave("tasks.list", { tasks: [{ id: "tsk_1aaaa", title: "Limit is 310k", threadId: "thr_1aaaa" }, { id: "tsk_2aaaa", title: "Call" }], total: 2 }), ["task:tsk_1aaaa", "task:tsk_2aaaa"]);
});
test("a line found in a chat counts as that chat", () => {
  assert.deepEqual(gave("chat.search", { hits: [{ messageId: "msg_9aaaa", threadId: "thr_1aaaa", snippet: "walkaway is 310k" }] }), ["thread:thr_1aaaa"]);
});
test("words nobody can trace are private: beside the items, in an item access does not know, and as a bare number", () => {
  assert.deepEqual(gave("tasks.list", { tasks: [{ id: "tsk_1aaaa", title: "x" }], summary: "Cedar pays 310k" }), ["*", "task:tsk_1aaaa"]);
  assert.deepEqual(gave("search.query", { hits: [{ kind: "goal", id: "gol_9aaaa", title: "Sell Cedar" }] }), ["*"]);
  assert.deepEqual(gave("records.aggregate", { value: 310_000 }, { type: "record_type", id: "rt_deal" }), ["*"]);
});
test("an empty answer, a page mark and who somebody is give nothing away", () => {
  assert.deepEqual(gave("tasks.list", { tasks: [], total: 0, next: "abc" }), []);
  assert.deepEqual(gave("tasks.list", { tasks: [{ id: "tsk_1aaaa", title: "x", assigned: { kind: "person", id: "usr_1aaaa", name: "Mia" } }] }), ["task:tsk_1aaaa"]);
});
test("a call about one thing: what stands beside the items is that thing's, the items are still noted", () => {
  assert.deepEqual(gave("tasks.get", { task: { title: "x" }, near: [{ id: "tsk_2aaaa", title: "y" }] }, { type: "task", id: "tsk_1aaaa" }), ["task:tsk_2aaaa"]);
});
test("where the steps of an automation will post is no chat the agent read, in a list and in the one it opened", () => {
  const definition = { nodes: [{ id: "p", input: { threadId: "thr_1aaaa", text: "hello" } }] };
  const target = { type: "automation", id: "aut_1aaaa" };
  assert.deepEqual(gave("automations.get", { automation: { id: "aut_1aaaa", name: "x", definition }, draft: { definition } }, target), []);
  assert.deepEqual(gave("automations.list", { automations: [{ id: "aut_1aaaa", name: "x", definition }] }), ["automation:aut_1aaaa"]);
  // only there: what a run found in a chat is still that chat's, and so is a definition that belongs to no automation
  assert.deepEqual(gave("automations.get", { automation: { id: "aut_1aaaa" }, last: { threadId: "thr_1aaaa", text: "310k" } }, target), ["thread:thr_1aaaa"]);
  assert.deepEqual(gave("tasks.get", { task: { title: "x" }, definition }, { type: "task", id: "tsk_1aaaa" }), ["thread:thr_1aaaa"]);
});
test("a record type is found by its key", () => {
  assert.deepEqual(gave("schema.types.list", { types: [{ key: "rt_deal", title: "Deal", plural: "Deals" }] }), ["record_type:rt_deal"]);
});
test("what shows everybody the same is free, a person's own skill is not", () => {
  assert.deepEqual(gave("engine.time_convert", { text: "14:00" }), []);
  assert.deepEqual(gave("skills.load", { skill: { tier: "space", name: "a", body: "words" } }), []);
  assert.deepEqual(gave("skills.load", { skill: { tier: "mine", name: "a", body: "words" } }), ["*"]);
});

test("a skill of an agent is that agent, or the file it stands in; a person's stays private", () => {
  const skill = { name: "a", description: "d", body: "words", text: "words", files: [{ path: "list.md", text: "words" }] };
  for (const tier of ["mine", "shared"]) {
    assert.deepEqual(gave("skills.load", { skill: { ...skill, tier } }), ["*"]);
  }
  assert.deepEqual(gave("skills.load", { skill: { ...skill, tier: "agent", agentId: "agt_1aaaa" } }), ["agent_skill:agt_1aaaa"]);
  const files = [{ path: "list.md", text: "words", fileId: "fil_2aaaa" }];
  assert.deepEqual(gave("skills.load", { skill: { ...skill, tier: "agent", fileId: "fil_1aaaa", files } }), ["file:fil_1aaaa", "file:fil_2aaaa"]);
  assert.deepEqual(gave("skills.page", { mine: [{ skillId: "sko_1aaaa", name: "a", description: "d" }] }), ["skill:sko_1aaaa"]);
});

test("what a goal could count: a kind of record is that kind, a connection is itself, anything else stays private", () => {
  const deal = { type: "rt_deal", title: "Deal", count: 3 };
  assert.deepEqual(gave("goals.sources", { records: [deal], connections: [], mcp: [] }), ["record_type:rt_deal"]);
  const mail = { connectionId: "con_1aaaa", connector: "gmail", name: "Mail of Mia" };
  assert.deepEqual(gave("goals.sources", { records: [deal], connections: [mail], mcp: [] }), ["connection:con_1aaaa", "record_type:rt_deal"]);
  // a kind access does not know, a connection it does not know, and an outside tool
  assert.deepEqual(gave("goals.sources", { records: [{ type: "rt_gone", title: "Cedar pays 310k" }] }), ["*"]);
  assert.deepEqual(gave("goals.sources", { connections: [{ ...mail, connectionId: "con_9aaaa" }] }), ["*"]);
  assert.deepEqual(gave("goals.sources", { mcp: [{ server: "notes", tools: ["read"] }] }), ["*"]);
  // only in this lookup: elsewhere a line that names a kind may hold somebody's words
  assert.deepEqual(gave("records.aggregate", { rows: [{ type: "rt_deal", title: "Cedar pays 310k" }] }), ["*"]);
});
test("a past goal is its chat, and one without a chat stays private", () => {
  const goal = { goalId: "gol_9aaaa", title: "Sell Cedar", line: "310k", retro: { summary: "sold", worked: ["x"], didNot: [] } };
  assert.deepEqual(gave("goals.search_past", { goals: [{ ...goal, threadId: "thr_1aaaa" }] }), ["thread:thr_1aaaa"]);
  assert.deepEqual(gave("goals.search_past", { goals: [goal] }), ["*"]);
});
test("the tally of the Vault list gives nothing away, its items still count", () => {
  const counts = { personal: 1, shared: 0, space: 1, starred: 0, following: 0 };
  assert.deepEqual(gave("vault.items.list", { items: [], counts, total: 0 }), []);
  assert.deepEqual(gave("vault.items.list", { items: [{ id: "vlt_1aaaa", name: "Mail_Key" }], counts, total: 1 }), ["vault_item:vlt_1aaaa"]);
  assert.deepEqual(gave("vault.items.list", { items: [{ id: "vlt_9aaaa", name: "Mail_Key" }], counts, total: 1 }), ["*"]);
  assert.deepEqual(gave("vault.items.list", { items: [], counts: { ...counts, note: "Cedar pays 310k" } }), ["*"]);
  assert.deepEqual(gave("tasks.list", { counts }), ["*"]);
});

test("a name on the list of answers that are the same for everybody is a read that exists", () => {
  const reads = new Set(registry.capabilities.filter((c) => c.effects === "read").map((c) => c.name as string));
  assert.deepEqual([...SAME_FOR_ALL, ...Object.keys(SAME_LINES), ...Object.keys(LEFT_OF)].filter((n) => !reads.has(n)), []);
});

test("a company page is the same for every member; a page of a person or agent is not", () => {
  const page = { pageId: "pg_9aaaa", title: "Parking", layer: "space", version: 2 };
  const fact = { factId: "fct_9aaaa", layer: "space", text: "Parking is behind the house" };
  const whole = { page, notes: "Behind the house", facts: [fact], links: [{ label: "", title: "Office", evidence: "x" }], backlinks: [], versions: 2 };
  assert.deepEqual(gave("memory.page.get", whole), []);
  for (const layer of ["person", "agent", "project", undefined])
    assert.deepEqual(gave("memory.page.get", { ...whole, page: { ...page, layer } }), ["*"], `a page of layer ${layer} that names no project`);
  // what is shown beside it to this reader alone
  assert.deepEqual(gave("memory.page.get", { ...whole, facts: [fact, { ...fact, layer: "person" }] }), ["*"]);
  const line = { kind: "chat", ref: "thr_1aaaa", title: "Chat", quote: "Cedar pays 310k", at: 1 };
  assert.deepEqual(gave("memory.page.get", { ...whole, backlinks: [line] }), ["thread:thr_1aaaa"]);
  assert.deepEqual(gave("memory.page.get", { ...whole, backlinks: [{ ...line, ref: "thr_9aaaa" }] }), ["*"]);
  // an answer of another shape, and another read
  assert.deepEqual(gave("memory.page.get", { page, notes: "Cedar pays 310k" }), ["*"]);
  assert.deepEqual(gave("memory.page.versions", whole), ["*"]);
});

test("a page of a project is as open as that project, and what stands beside it is judged by itself", () => {
  const page = { pageId: "pg_9aaaa", title: "Instructions", layer: "project", ownerRef: "prj_1aaaa", projectId: "prj_1aaaa", version: 2 };
  const whole = { page, notes: "Answer in Dutch", facts: [], links: [{ label: "", title: "Office", evidence: "x" }], backlinks: [], versions: 2 };
  assert.deepEqual(gave("memory.page.get", whole), ["project:prj_1aaaa"]);
  assert.deepEqual(gave("memory.page.get", { ...whole, page: { ...page, projectId: "prj_9aaaa" } }), ["*"], "a project access does not know");
  for (const layer of ["person", "agent", undefined]) assert.ok(gave("memory.page.get", { ...whole, page: { ...page, layer } }).includes("*"), `a page of layer ${layer}`);
  for (const layer of ["person", "agent", "project"]) {
    const fact = { factId: "fct_9aaaa", layer, text: "Cedar pays 310k" };
    assert.deepEqual(gave("memory.page.get", { ...whole, facts: [fact] }), ["*", "project:prj_1aaaa"], `a fact of layer ${layer}`);
  }
  const line = { kind: "chat", ref: "thr_1aaaa", title: "Chat", quote: "Cedar pays 310k", at: 1 };
  assert.deepEqual(gave("memory.page.get", { ...whole, backlinks: [line] }), ["project:prj_1aaaa", "thread:thr_1aaaa"]);
});

test("who is in is the same for every colleague; a mute or a limit is only the asker's", () => {
  const noah = { handle: "noah", name: "Noah", state: "online", inHours: true, hours: "9 to 17", wouldGo: "now" };
  const how = "You message people for Olivia.";
  assert.deepEqual(gave("chat.people_status", { people: [noah], how }), []);
  assert.deepEqual(gave("chat.people_status", { people: [noah, { ...noah, mutedUntil: 5 }], how }), ["*"]);
  assert.deepEqual(gave("chat.people_status", { people: [{ ...noah, wouldGo: "not now: Noah gets no more agent messages today" }], how }), ["*"]);
  assert.deepEqual(gave("chat.people_status", { people: [], how, note: "Cedar pays 310k" }), ["*"]);
});

test("how much the search has yet to read holds no answer back; anything else beside the hits still does", () => {
  const hits = [{ kind: "task", id: "tsk_1aaaa", title: "Order tile samples" }];
  assert.deepEqual(gave("search.query", { hits, tookMs: 3, reading: 12 }), ["task:tsk_1aaaa"]);
  assert.deepEqual(gave("search.query", { hits, tookMs: 3, reading: "Cedar pays 310k" }), ["*", "task:tsk_1aaaa"]);
  assert.deepEqual(gave("search.query", { hits, tookMs: 3, reading: 12, note: "Cedar pays 310k" }), ["*", "task:tsk_1aaaa"]);
  assert.deepEqual(gave("tasks.list", { tasks: [], reading: 12 }), ["*"], "only for the search");
});

test("the card of a person is the same for every colleague; the card of an agent, or with a field nobody has looked at, is not", () => {
  const noah = { id: "usr_noah", kind: "person", name: "Noah", status: "active", roles: ["rol_member"], groups: ["grp_sales"], title: "Sales", createdAt: 5 };
  const get = (principal: object, beside: object = {}): string[] => gave("access.principals.get", { principal, ...beside });
  assert.deepEqual(get(noah), []);
  assert.deepEqual(get({ ...noah, title: undefined }), []);
  assert.deepEqual(get({ ...noah, note: "Cedar pays 310k" }), ["*"], "a new field");
  assert.deepEqual(get(noah, { note: "Cedar pays 310k" }), ["*"], "words beside the card");
  // whose agent it is and what it is called differ by who looks
  assert.deepEqual(get({ ...noah, id: "agt_1aaaa", kind: "agent" }), ["agent:agt_1aaaa"]);
  assert.deepEqual(get({ ...noah, id: "agt_9aaaa", kind: "agent" }), ["*"]);
  assert.deepEqual(get({ ...noah, kind: "agent" }), ["*"]);
  assert.deepEqual(get({ ...noah, id: "agt_9aaaa" }), ["*"]);
  // a list of people can say who wrote on a closed goal
  assert.deepEqual(gave("access.principals.list", { principals: [noah], total: 1 }), ["*"]);
});
