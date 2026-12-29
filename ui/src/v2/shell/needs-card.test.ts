// The needs-you cards: what the live list says about each question, and what the panel draws. No browser.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { asksOf, maps, needsOf } from "./live.ts";
import { trayHtml } from "./panels.ts";
import { knowFaces } from "../faces/shapes.ts";
import type { Ask } from "./types.ts";

function world(caps: Record<string, (i: unknown) => unknown>) {
  const calls: Array<{ cap: string; input: unknown }> = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input });
    const f = caps[cap];
    if (!f) throw new Error("no such capability: " + cap);
    return f(input);
  };
  return { p: createLiveProvider({ call }, maps, createTestClock()), calls };
}

const MIN = 60_000;
const q = (id: string, more: Record<string, unknown> = {}) => ({ task: { id, kind: "answer", title: `Question ${id}`, createdBy: "agt_mira", createdAt: 100 * MIN, actions: [{ key: "answer" }, { key: "dismiss" }], ...more } });

test("a card says who is asking, how long that has waited, and in which project; what nobody knows is left out", () => {
  const [a, b] = asksOf({ items: [q("t1", { workingNotes: { "goal.id": "g1" } }), q("t2", { createdBy: "usr_ana", createdAt: undefined })] });
  assert.deepEqual([a!.by, a!.since, a!.project], ["agt_mira", 100 * MIN, "g1"]);
  assert.deepEqual([b!.by, b!.since], [undefined, undefined], "a person is not an agent, and no time is no line");
});

test("the most urgent stands first, then the one that waited longest", () => {
  const got = asksOf({ items: [q("new", { createdAt: 130 * MIN }), q("old", { createdAt: 10 * MIN }), q("urgent", { priority: "urgent", createdAt: 139 * MIN })] });
  assert.deepEqual(got.map((a) => a.id), ["urgent", "old", "new"]);
  assert.equal(got[0]!.urgent, true);
});

test("an agent's choices are on the card, and pressing one sends that choice; Not now dismisses the question", async () => {
  const blocks = [{ type: "question", v: 1, data: { prompt: "Which?", mode: "single", options: [{ key: "a", label: "Send to all" }, { key: "b", label: "Ten first" }] } }];
  const w = world({ "tasks.act": () => ({}), "tasks.needs_you": () => ({ items: [q("t1", { blocks })] }) });
  const [ask] = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual(ask!.choices, [{ key: "a", label: "Send to all" }, { key: "b", label: "Ten first" }]);
  assert.equal(ask!.no?.key, "dismiss");
  await w.p.act("shell.approve", { ask: "t1", key: "answer", pick: "b" });
  assert.deepEqual(w.calls.find((x) => x.cap === "tasks.act")?.input, { taskId: "t1", action: "answer", answer: { keys: ["b"] } });
});

test("a held email has one line that opens: who it goes to, the subject and the words", () => {
  const to = [{ kind: "address", address: "a@x.test" }, { kind: "address", address: "b@x.test" }];
  const blocks = [{ type: "mail_draft", v: 1, data: { outward: { channel: "email", to, subject: "Demo", body: "Hello there" } } }];
  const [mail] = asksOf({ items: [q("t1", { kind: "approve", blocks })] });
  assert.deepEqual(mail!.goes, { line: "The email that would go out, to 2 people", to: "a@x.test, b@x.test", subject: "Demo", body: "Hello there" });
});

test("the panel draws it: who is blocked and for how long, both buttons one size, the choices to press", () => {
  knowFaces([{ agentId: "agt_mira", name: "Mira" }]);
  const html = trayHtml({ asks: asksOf({ items: [q("t1", { kind: "approve" })] }), projects: [], dark: false, away: false, now: 140 * MIN });
  assert.ok(html.includes("Blocking Mira, 40 min"), html);
  assert.equal(html.match(/class="btn [^"]*big2"/g)?.length, 2);
  const blocks = [{ type: "question", v: 1, data: { mode: "single", options: [{ key: "a", label: "Send to all" }] } }];
  const asked = trayHtml({ asks: asksOf({ items: [q("t2", { blocks })] }), projects: [], dark: false, away: false, now: 140 * MIN });
  assert.ok(asked.includes('data-pick="a"><b>Send to all</b>'), asked);
  assert.match(asked, /data-pick="" disabled>Answer</, "nothing is picked for the person");
  const after = trayHtml({ asks: asksOf({ items: [q("t2", { blocks })] }), projects: [], dark: false, away: false, picked: { t2: "a" } });
  assert.match(after, /aria-checked="true"[^>]*data-pick="a"/);
  assert.match(after, /data-act="approve" data-ask="t2" data-pick="a">Answer</);
});

test("past its time, a card says when it was due and not how long it has sat", () => {
  const day = 24 * 60 * MIN;
  const asks = asksOf({ items: [q("t3", { kind: "approve", due: 10 * day - 3 * 60 * MIN })] });
  const late = trayHtml({ asks, projects: [], dark: false, away: false, now: 10 * day });
  assert.match(late, /Was due (today|yesterday) \d/);
  assert.doesNotMatch(late, /Waiting|Blocking/);
  const early = trayHtml({ asks, projects: [], dark: false, away: false, now: 9 * day });
  assert.doesNotMatch(early, /Was due/);
});

const work = (more: Record<string, unknown>) => ({ task: { id: "w1", kind: "work", title: "Pay the water bill", summary: "The paper bill is on the fridge.", state: "todo", assigned: { kind: "person", id: "usr_me" }, createdBy: "usr_me", createdAt: 100 * MIN, ...more } });

test("your own late work offers Done and nothing to refuse; the press finishes it", async () => {
  const w = world({ "tasks.act": () => ({}), "tasks.needs_you": () => ({ items: [work({})] }) });
  const [a] = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual([a!.text, a!.detail, a!.action, a!.yes?.key, a!.no], ["Pay the water bill", "The paper bill is on the fridge.", "Done", "complete", undefined]);
  const html = trayHtml({ asks: [a!], projects: [], dark: false, away: false });
  assert.match(html, />Done</);
  assert.doesNotMatch(html, /Not now|Approve|data-act="reject"/);
  await w.p.act("shell.approve", { ask: "w1", key: a!.yes!.key });
  assert.deepEqual(w.calls.find((x) => x.cap === "tasks.act")?.input, { taskId: "w1", action: "complete" });
});

test("work handed in to the person is named by its title and is approved or sent back", () => {
  for (const state of ["in_review", "awaiting_approval"]) {
    const [a] = asksOf({ items: [work({ state, assigned: { kind: "agent", id: "agt_mira" }, summary: "All twelve prices are checked." })] });
    assert.deepEqual([a!.text, a!.detail, a!.action, a!.yes, a!.no?.label], ["Pay the water bill", "All twelve prices are checked.", "Approve", undefined, "Send back"], state);
  }
});

test("work that somebody else holds is only opened: there is nothing to say yes to", () => {
  const [a] = asksOf({ items: [work({ assigned: { kind: "agent", id: "agt_mira" }, workerThread: "thr_w" })] });
  assert.deepEqual([a!.action, a!.readIn, a!.yes], ["Open", { threadId: "thr_w" }, undefined]);
  assert.doesNotMatch(trayHtml({ asks: [a!], projects: [], dark: false, away: false }), /Not now|data-act="reject"/);
});

test("a request says what it is about, not only its note; a title the note repeats or that was cut short stands once", () => {
  const ask = (more: Record<string, unknown>) => asksOf({ items: [{ task: { id: "t1", kind: "approve", createdBy: "agt_mira", ...more } }] })[0]!;
  const a = ask({ title: "Order 500 brochures", summary: "The printer asks 420 dollars." });
  assert.deepEqual([a.text, a.detail], ["Order 500 brochures", "The printer asks 420 dollars."]);
  const b = ask({ title: "Order 500 bro\u2026", summary: "Order 500 brochures from the printer." });
  assert.deepEqual([b.text, b.detail], ["Order 500 brochures from the printer.", undefined]);
});

test("the number over the list is the rows in it: your own late work counts, what somebody else answered does not", () => {
  const rows = asksOf({ items: [q("t1"), work({}), { ...q("t2"), handledBy: "usr_ben" }] });
  assert.deepEqual(rows.map((a) => a.id).sort(), ["t1", "w1"]);
  assert.equal(needsOf(rows.length, 1), 2, "the server's count leaves the late work out");
  assert.equal(needsOf(55, 1), 55, "more than fifty are still counted one by one");
  assert.equal(needsOf(200, 273), 273, "a list that is cut off says how many there are");
  assert.equal(needsOf(0, 3), 3, "a list that could not be read hides nothing");
});

const DAY = 24 * 60 * MIN;
const stopped = (more: Record<string, unknown>) => ({ task: { id: "s1", kind: "unblock", title: "Nova stopped before \"Send the invoices\" was finished.", createdBy: "svc_engine", createdAt: 10 * DAY, ...more } });
const tray = (item: unknown, now: number) => trayHtml({ asks: asksOf({ items: [item] }), projects: [], dark: false, away: false, now });

test("a card for a stopped agent opens its chat from the title, has two buttons, and says when it stopped as people say it", () => {
  const own = { actions: [{ key: "resolved", label: "Start again" }, { key: "cannot", label: "Leave it" }] };
  const html = tray(stopped({ ...own, workingNotes: { thread: "thr_7", "baton.stopped_at": String(10 * DAY) } }), 11 * DAY);
  assert.match(html, /data-act="see-chat" data-id="thr_7"[^>]*>Nova stopped before/);
  assert.deepEqual([...html.matchAll(/<button class="btn[^>]*>([^<]*)</g)].map((m) => m[1]), ["Start again", "Leave it"]);
  assert.doesNotMatch(tray(stopped({ ...own, workingNotes: { "baton.stopped_at": String(10 * DAY) } }), 11 * DAY), /see-chat/, "without a chat, no button for it");
  assert.ok(html.includes("Stopped yesterday"), html);
  assert.doesNotMatch(html, /Waiting/);
});

test("a card made before, with a count of minutes in its words, says the day instead", () => {
  const old = stopped({ summary: "The agent doing it stopped 735 minutes ago without passing the task on. Read the chat to see why, then press \"Done, continue\" to start it again.", workingNotes: { thread: "thr_7" } });
  const html = tray(old, 10 * DAY + 60_000);
  assert.doesNotMatch(html, /735|minutes ago|Read the chat/);
  assert.ok(html.includes("stopped without passing the task on. Open the chat to see why"), html);
  assert.ok(html.includes("Stopped yesterday"), html);
});

test("a plan shows each step on its own line, and who waits and how long below them", () => {
  knowFaces([{ agentId: "agt_mira", name: "Mira" }]);
  const blocks = [{ type: "plan", v: 1, data: {} }];
  const asks = asksOf({ items: [q("t1", { kind: "approve", title: "Close the year", summary: "1. Collect all invoices\n2. Match the bank", blocks })] });
  const html = trayHtml({ asks, projects: [], dark: false, away: false, now: 140 * MIN });
  assert.match(html, /<p class="x7-steps f">1\. Collect all invoices\n2\. Match the bank<\/p><span class="cost n f"><i><\/i>Mira, 40 min<\/span>/);
  assert.doesNotMatch(html, /Blocking/);
});
