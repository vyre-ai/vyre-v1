// The history of a goal as a person reads it: what folds, what stands out, whose name a line has, and that nothing is said the rows do not hold.
import assert from "node:assert/strict";
import test from "node:test";
import type { Activity, ActivityRow } from "./queries.ts";
import { addEarlier, joinPages, timeline } from "./timeline.ts";
import type { Item, Quiet, Said, Turn } from "./timeline.ts";

const at = (day: number, hour = 9, minute = 0): number => Date.UTC(2026, 10, day, hour, minute);
const NAMES: Record<string, string> = { usr_me: "Ivan", usr_omar: "Omar", agt_dex: "Dex", agt_sage: "Sage", agt_own: "Ivan (Agent)" };
/** Rows are written here oldest first, as they happen. */
const goal = (rows: ActivityRow[], more: Partial<Activity> = {}): Activity => ({ rows: [...rows].reverse(), zone: "UTC", lead: "agt_dex", helpers: ["agt_sage"], unit: "calls", target: 10, tasks: {}, names: {}, more: false, ...more });
const row = (when: number, kind: string, text: string, by = "svc_goals", ref?: string): ActivityRow => ({ at: when, kind, text, by, ...(/\{(who|at):/.test(text) ? { tpl: text } : {}), ...(ref ? { ref } : {}) });
const days = (a: Activity, now = at(20)) => timeline(a, { me: "usr_me", now, nameOf: (k) => NAMES[k] ?? "Someone" });
const items = (rows: ActivityRow[], more?: Partial<Activity>): Item[] => days(goal(rows, more)).flatMap((d) => d.items);
const text = (s: Said): string => `${s.name ? `${s.name} ` : ""}${s.words.map((w) => (typeof w === "string" ? w : w.b)).join("")}`;
const check = (day: number, n: number, flat = 0): ActivityRow => row(at(day), "checkin", `Check-in: ${n} of 10 calls.${flat ? ` No progress for ${flat} check-ins.` : ""}`);
const late = (day: number): ActivityRow => row(at(day, 9, 20), "wake", "{who:agt_dex} was asked to check in and did not. Asking once more.");

test("check-ins where nothing moved are one line over their days, and it says who did not answer", () => {
  const d = days(goal([check(3, 2, 1), check(4, 2, 2), late(4), check(5, 2, 3), late(5), check(6, 2, 4), late(6)]));
  assert.equal(d.length, 1);
  assert.equal(d[0]!.title, "3 to 6 November");
  const q = d[0]!.items[0] as Quiet;
  assert.equal(q.t, "quiet");
  assert.deepEqual(q.checks.map((c) => c.no), [false, true, true, true]);
  assert.equal(q.sub, "Dex did not answer the last three");
});

test("something that happened between two quiet check-ins parts them", () => {
  const got = items([check(3, 2, 1), check(4, 2, 2), row(at(4, 12), "board", "{who:usr_me} wrote a decision: Only clinics", "usr_me"), check(5, 2, 2)]);
  assert.deepEqual(got.map((i) => i.t), ["quiet", "turn", "quiet"]);
});

test("a check-in where the number moved says by how much, with the agent's report in the same line", () => {
  const [first] = items([check(3, 2), check(4, 5), row(at(4, 9, 3), "report", "Three clinics said yes.", "agt_dex")]) as Said[];
  assert.equal(first!.t, "said");
  assert.match(text(first!), /^Dex checked in\. 3 more since the day before\. Three clinics said yes\.$/);
  assert.deepEqual(first!.move, { from: 2, to: 5, of: 10, unit: "calls" });
});

test("a number that fell says fewer, never more", () => {
  const [first] = items([check(3, 5), check(4, 2)]) as Said[];
  assert.match(text(first!), /3 fewer since/);
});

test("the old deadline is told only when the history holds it", () => {
  const moved = row(at(10), "extended", `{who:usr_me} moved the deadline to {at:${at(28)}}.`, "usr_me");
  const start = row(at(1), "started", `{who:usr_me} started the goal. Due {at:${at(24)}}.`, "usr_me");
  assert.equal((items([start, moved])[0] as Turn).sub, "By you. It was 24 November");
  assert.equal((items([moved])[0] as Turn).sub, "By you");
  // an edit in between changed the deadline to one nobody wrote down
  assert.equal((items([start, row(at(5), "edit", "{who:usr_me} changed the deadline.", "usr_me"), moved])[0] as Turn).sub, "By you");
});

test("what an agent did for a person is that person's, with the agent's face beside it", () => {
  const t = (by: string): Turn => items([row(at(10), "extended", `{who:usr_me} moved the deadline to {at:${at(28)}}.`, by)])[0] as Turn;
  assert.equal(t("agt_own>usr_me").sub, "By you");
  assert.deepEqual(t("agt_own>usr_me").by, { who: "agt_own", name: "Ivan (Agent)" });
  assert.equal(t("agt_own>usr_omar").sub, "By Omar");
  assert.equal(t("usr_omar").sub, "By Omar");
  assert.equal(t("usr_omar").by, undefined, "nobody helped, so no face");
  assert.equal(t("svc_goals").sub, "", "the server is nobody");
});

test("a missed check-in says why, with the agent's name", () => {
  const [q] = items([check(3, 2, 1), row(at(3, 9, 5), "wake", "{who:agt_dex} could not check in: the computer it works on was gone. Trying again in 5 minutes.")]) as Quiet[];
  assert.equal(q!.checks[0]!.label, "No answer: the computer Dex works on was gone");
});

test("the last word of the lead is told as looking back, and opens to all of it", () => {
  const long = `It failed in one place. ${"Nobody was asked twice. ".repeat(10)}`;
  const [s] = items([row(at(11), "retro", `{who:agt_dex} wrote the retrospective: ${long}`, "agt_dex")]) as Said[];
  assert.equal(text(s!), "Dex looked back: It failed in one place.");
  assert.match(s!.more.join(" "), /Nobody was asked twice/);
});

test("the end of a goal says what was left open and keeps the whole sentence for a press", () => {
  const [t] = items([row(at(11), "ended", "Deadline missed. 0 of 7 conditions met. 1 of 4 tasks done.")]) as Turn[];
  assert.deepEqual([t!.mark, t!.title, t!.sub], ["missed", "Deadline missed", "3 pieces of work were left open"]);
  assert.deepEqual(t!.more, ["0 of 7 conditions met. 1 of 4 tasks done."]);
});

test("the steps of one plan are one line that opens to all of them", () => {
  const [s] = items([row(at(2), "plan", "{who:agt_dex} planned Find clinics.", "agt_dex"), row(at(2, 9, 1), "plan", "{who:agt_dex} planned Write the email.", "agt_dex")]) as Said[];
  assert.equal(text(s!), "Dex planned 2 pieces of work");
  assert.deepEqual(s!.more, ["Find clinics", "Write the email"]);
});

test("finished work has the face of who did it and its title, never its code", () => {
  const [s] = items([row(at(2), "task", "GOL-4 Find clinics is done.", "svc_tasks", "tsk_1")], { tasks: { tsk_1: { title: "Find clinics", who: "agt_sage" } } }) as Said[];
  assert.equal(s!.who, "agt_sage");
  assert.equal(text(s!), "Sage finished Find clinics");
});

test("a kind this page does not know is still shown as its own sentence", () => {
  const [s] = items([row(at(2), "constructor", "{who:usr_omar} did something new.", "usr_omar")]) as Said[];
  assert.match(text(s!), /^Omar did something new/);
});

test("days are the days of the goal's place", () => {
  const rows = [row(Date.UTC(2026, 10, 19, 18), "edit", "{who:usr_me} changed the rules.", "usr_me")];
  assert.equal(days(goal(rows))[0]!.title, "Yesterday");
  assert.equal(days(goal(rows, { zone: "Asia/Bangkok" }))[0]!.title, "Today");
});

test("older days join the same fold, and asking twice adds nothing twice", () => {
  const all = [check(3, 2, 1), check(4, 2, 1), check(5, 2, 2), check(6, 2, 3)];
  const page = goal(all.slice(2), { more: true });
  const older = { rows: all.slice(0, 2).reverse(), more: false };
  const both = addEarlier(addEarlier(page, older), older);
  assert.equal(both.rows.length, 4);
  assert.equal(both.more, false);
  assert.equal(((days(both)[0]!.items[0]) as Quiet).checks.length, 4);
});

test("a newer page keeps the older days only when no day is missing between them", () => {
  const had = goal([check(3, 2), check(4, 2), check(5, 2)]);
  const touching = goal([check(5, 2), check(6, 2)], { more: true });
  assert.deepEqual(joinPages(had, touching).rows.map((r) => r.at), [6, 5, 4, 3].map((d) => at(d)));
  assert.equal(joinPages(had, touching).more, false);
  const apart = goal([check(8, 2), check(9, 2)], { more: true });
  assert.equal(joinPages(had, apart), apart);
});

test("when work goes on after Stuck, the history says so", () => {
  const got = items([row(at(3), "status", "Moved from Active to Stuck: No access."), row(at(4), "status", "Moved from Stuck to Active.")]);
  assert.deepEqual(got.map((i) => i.t), ["said", "turn"]);
  assert.equal(text(got[0] as Said), "Work goes on again");
  // an end has its own line
  assert.equal(items([row(at(3), "status", "Moved from Active to Stuck: No access."), row(at(4), "status", "Moved from Stuck to Stopped.")]).length, 1);
});

test("a wake-up nobody answered is not put on a check-in of days before", () => {
  const got = items([check(3, 2, 1), late(5)]);
  assert.deepEqual(got.map((i) => i.t), ["said", "quiet"]);
  assert.match(text(got[0] as Said), /^Dex was asked to check in and did not\./);
  assert.deepEqual((got[1] as Quiet).checks.map((c) => c.no), [false]);
});

test("a code stored in an old note reaches a person as words, and their own names stay as written", () => {
  const got = items([row(at(3), "status", "Moved from Active to Stuck: host_lost."), row(at(4), "wake", "{who:agt_dex} could not check in: provider.rate_limited. Trying again in 5 minutes."), row(at(5), "board", "{who:usr_me} wrote a decision: Tag every link utm_source", "usr_me")]);
  const all = JSON.stringify(got);
  assert.doesNotMatch(all, /host_lost|rate_limited/);
  assert.match(all, /utm_source/);
});

test("the closing report is not a second line beside looking back, and stays behind its press", () => {
  const retro = row(at(11, 8, 1), "retro", "{who:agt_dex} wrote the retrospective: It failed in one place. The host never heard from me.", "agt_dex");
  for (const minute of [0, 3]) {
    const report = row(at(11, 8, minute), "report", "The launch did not happen: the host never heard from me.", "agt_dex");
    const got = items([retro, report].sort((a, b) => a.at - b.at)) as Said[];
    assert.equal(got.length, 1);
    assert.match(text(got[0]!), /^Dex looked back: /);
    assert.match(got[0]!.more.join(" "), /The launch did not happen/);
  }
  // days apart they are two things
  assert.equal(items([row(at(9), "report", "Halfway there.", "agt_dex"), retro]).length, 2);
});
