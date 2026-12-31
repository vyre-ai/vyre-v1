// Presses on the phone that once ended in "This does not work here.", or in a word about the computer, though the Space can do them.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { makeClick } from "./click.ts";
import { composer } from "./home.ts";
import { maps } from "./live.ts";
import { putMore } from "./more.ts";
import { bodyOf, emptyData, loadScreen } from "./screens.ts";
import { openHit } from "./send.ts";
import { viewThread, who } from "./threads.ts";
import { faceSvg, normState } from "../faces/draw.ts";
import { knowFaces } from "../faces/shapes.ts";
import type { Account, Thread } from "./types.ts";

const calls: { cap: string; input: unknown }[] = [];
const data = createLiveProvider({ call: async (cap: string, input: unknown) => { calls.push({ cap, input }); return cap === "notifications.away.get" ? { away: true } : {}; } }, maps, createTestClock());
const account = (away: boolean): Account => ({ name: "Ana", email: "", away, spaces: [{ id: "here", n: "Acme", current: true }, { id: "there", n: "Home", current: false, here: true }] });

async function press(set: Record<string, string>) {
  calls.length = 0;
  const D = { ...emptyData(), account: account(false) };
  const opened: unknown[] = [];
  const told: unknown[] = [];
  const failed: unknown[] = [];
  const own = Object.create(data) as typeof data;
  own.act = (n, i) => { const p = data.act(n, i); p.catch((e: unknown) => failed.push(e)); return p; };
  const button = { dataset: set };
  makeClick({ el: { contains: () => true }, u: { note: "" }, D, view: () => "account", ctx: () => ({ data: own, onOpen: (t: unknown) => opened.push(t), onAction: (a: unknown) => told.push(a) }), render() {} } as never)({ target: { closest: () => button } } as never);
  await new Promise((r) => setTimeout(r, 20));
  return { D, opened, told, failed, caps: calls.map((c) => c.cap) };
}

test("Undo in the catch-up takes the item back, and the list is read again", async () => {
  const r = await press({ a: "cuundo", id: "dg1:2" });
  assert.deepEqual(r.failed, []);
  assert.deepEqual(calls[0], { cap: "home.undo_item", input: { digestId: "dg1", index: 2 } });
  assert.ok(r.caps.includes("home.digest"), "read again");
});

test("after Undo the catch-up says Undone, though the server still lists the item", async () => {
  const r = await press({ a: "cuundo", id: "dg1:2" });
  const home = bodyOf("home", { ...r.D, away: { away: true }, home: { space: "Acme", cards: [] } as never, catchup: { needs: [], more: 0, done: [{ id: "dg1:2", t: "Moved the call", undone: false }], changed: [] } }, { draft: "" } as never);
  assert.match(home, /data-id="dg1:2" disabled>Undone</);
});

test("Away on the account sheet goes on, and the sheet shows it", async () => {
  const r = await press({ a: "away" });
  assert.deepEqual(r.failed, []);
  assert.equal(r.caps[0], "notifications.away.set");
  assert.equal(r.D.account?.away, true);
  assert.equal(r.D.away?.away, true, "and Home behind it");
});

test("pressing the Space you are in closes the sheet", async () => {
  const r = await press({ a: "switchspace", id: "here" });
  assert.deepEqual([r.failed, r.opened, r.caps], [[], [{ kind: "back" }], []]);
});

test("signing out is told to the app, which does it, and shows no error on the way", async () => {
  const r = await press({ a: "signout" });
  assert.deepEqual([r.failed, r.told], [[], [{ type: "signout" }]]);
});

test("a goal found in search opens its page", async () => {
  const opened: unknown[] = [];
  const failed: string[] = [];
  await openHit({ ctx: () => ({ data: { get: async () => ({ asks: [] }) }, onOpen: (t: unknown) => opened.push(t) }), view: () => "find", failed: (_w: string, why: string) => failed.push(why) } as never, { kind: "goal", id: "gol_2" });
  assert.deepEqual([opened, failed], [[{ kind: "goal", id: "gol_2" }], []]);
});

test("the message box has no button that does nothing", () => {
  assert.doesNotMatch(composer("Ask", ""), /data-a="mic"/);
});

test("words from a chat name an agent once the names are there, and never an agent this person may not call", () => {
  const thread = { project: { id: "c", n: "" }, thread: { id: "thr_1", n: "Website", who: ["agt_anna", "agt_mira"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [] } as unknown as Thread;
  const names = { agt_anna: "Anna's Assistant", agt_mira: "Mira" };
  assert.match(viewThread(thread, {}, "", { me: "usr_ben", names, closed: ["agt_anna"] }), /placeholder="Message Mira"/);
  assert.match(viewThread(thread, {}, "", { me: "usr_ben", names, closed: ["agt_anna", "agt_mira"] }), /placeholder="Message the team"/);
});

const soloThread = (who: string[], extra: Record<string, unknown> = {}, messages: Thread["messages"] = []): Thread => ({
  project: { id: "c", n: "" },
  thread: { id: "thr_1", n: "Website", who, line: "", at: "", st: "active", q: "", asks: [], live: null, only: null, ...extra },
  messages,
});
const boxWords = (t: Thread, open: Record<string, boolean> = {}, closed: string[] = [], names: Record<string, string> = { agt_anna: "Anna's Assistant", agt_mira: "Mira", agt_otto: "Otto", usr_priya: "Priya Sharma" }): string => {
  const html = viewThread(t, open, "", { me: "usr_ben", names, closed });
  const m = /placeholder="([^"]*)"/.exec(html);
  assert.ok(m, "the box has a placeholder");
  return m[1]!;
};
const cutWord = (text: string, at: number): string => (text.length > at ? text.slice(0, at - 1).trimEnd() + "\u2026" : text);

test("the box says what the computer says: the lead, who is in the chat, its work and its topic", () => {
  const said = [{ k: "m" as const, by: "usr_ben", at: "", t: "Hello" }];
  // a project chat is for the team; a solo chat names its lead, else its only open agent, else the team
  assert.equal(boxWords({ ...soloThread(["agt_mira"]), project: { id: "prj_1", n: "Calls" } }), "Message the team");
  assert.equal(boxWords(soloThread(["agt_anna", "agt_mira"])), "Message the team");
  assert.equal(boxWords(soloThread(["agt_anna", "agt_mira"], { lead: "agt_mira" })), "Message Mira");
  assert.equal(boxWords(soloThread(["agt_anna", "agt_mira", "agt_otto"], { lead: "agt_anna" }), {}, ["agt_anna"]), "Message the team");
  assert.equal(boxWords(soloThread(["agt_anna", "agt_mira"]), {}, ["agt_anna"]), "Message Mira");
  assert.equal(boxWords(soloThread(["agt_anna", "agt_mira"]), {}, ["agt_anna", "agt_mira"]), "Message the team");
  // while it works the box says so
  assert.equal(boxWords(soloThread(["agt_mira"], { lead: "agt_mira" }, said), { "atwork:mira": true }), "Tell Mira something while it works");
  // a chat with words goes on with its topic, unless the topic is just its name or a new chat
  assert.equal(boxWords(soloThread(["agt_mira"], { n: "Version 3 copy" }, said)), "Go on with Version 3 copy");
  assert.equal(boxWords(soloThread(["agt_mira"], { n: "Version 3 copy" }, [])), "Message Mira");
  assert.equal(boxWords(soloThread(["agt_mira"], { n: "Mira" }, said)), "Message Mira");
  assert.equal(boxWords(soloThread(["agt_mira"], { n: "New chat" }, said)), "Message Mira");
  const longTopic = "A very long topic name that will be cut at forty characters or so";
  assert.equal(boxWords(soloThread(["agt_mira"], { n: longTopic }, said)), "Go on with " + cutWord(longTopic, 40));
  // a very long agent name is cut with dots, and a person is called by their first name
  const longName = "Use for recording transactions, reconciling accounts and keeping the books";
  assert.equal(boxWords(soloThread(["agt_mira"], { lead: "agt_mira" }), {}, [], { agt_mira: longName }), "Message " + cutWord(longName, 30));
  assert.equal(boxWords({ ...soloThread([], { n: "Lunch", people: ["usr_ben", "usr_priya"] }, said) }), "Message Priya");
});

test("the Assistant has the same face as on the computer: the one saved for it", () => {
  const people = { me: "", names: { agt_x1: "Assistant" } };
  knowFaces([{ agentId: "agt_x1", face: "ivan-s-assistant" }]);
  assert.match(who("agt_x1", 22, "awake", people), /data-agent="agt_x1"/);
  assert.ok(who("agt_x1", 22, "awake", people).includes(faceSvg("agt_x1", 22, normState("awake"))));
  assert.ok(who("agt_x1", 22, "awake", people).includes(faceSvg("ivan-s-assistant", 22, normState("awake"))));
});

test("a chat opened by its address learns names that come late, and the faces agents chose", async () => {
  const asked: string[] = [];
  const watched = new Map<string, (x: unknown) => void>();
  const chat = { project: { id: "c", n: "" }, thread: { id: "thr_1", n: "x", who: ["agt_mira"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [] };
  const D = emptyData();
  let drawn = 0;
  const ctx = { id: "c:thr_1", now: () => 0, onOpen() {}, data: {
    get: async (q: string) => { asked.push(q); return q === "session.principals" ? [] : q === "session.me" ? { id: "usr_ben", name: "Ben" } : q === "phone.thread" ? chat : q === "phone.threads" ? { project: { id: "c", n: "c" }, threads: [] } : null; },
    watch: (q: string, _i: unknown, on: (x: unknown) => void) => { watched.set(q, on); return () => undefined; },
  } };
  await loadScreen("thread", { ctx: () => ctx, tokens: () => [], D, u: {}, render: () => void drawn++, setOff() {} } as never);
  assert.ok(asked.includes("phone.made"), "the chosen faces are read");
  const before = drawn;
  watched.get("session.principals")!([{ id: "agt_mira", name: "Mira" }, { id: "agt_anna", name: "Anna's Assistant", private: true }]);
  assert.equal(D.people.names["agt_mira"], "Mira");
  assert.deepEqual([D.people.me, D.people.closed], ["usr_ben", ["agt_anna"]]);
  assert.ok(drawn > before);
});

test("no More where a phone can open nothing behind it", () => {
  const made: unknown[] = [];
  const el = { className: "", textContent: "", setAttribute() {}, addEventListener() {} };
  const bar = { ownerDocument: { createElement: () => el }, append: (x: unknown) => made.push(x) } as never;
  putMore(bar, { kind: "data", surface: "data" } as never, () => "computer", () => {});
  assert.equal(made.length, 0, "only pages for a computer");
  // Automations has Forms, which the phone opens itself
  putMore(bar, { kind: "autos", surface: "autos" } as never, () => "computer", () => {});
  assert.equal(made.length, 1);
});
