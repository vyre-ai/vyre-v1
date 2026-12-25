// The goal surface on the sample provider: every view and start token renders, and the prototype's click-through holds (fold, assign, say, budget, rules, decisions, Go).
// No browser: a small stand-in for the host element records what the surface draws and carries the events it listens for.
import assert from "node:assert/strict";
import test from "node:test";

import { createSampleProvider } from "../provider/sample.ts";
import { makeSample } from "./sample.ts";
import type { Activity, GoalSnap } from "./queries.ts";
import { rig, settle } from "./rig.ts";

test("the tile shows the number, the sentence, the lit line and the money in one line", async () => {
  const r = await rig("tile");
  const h = r.html();
  assert.match(h, /Book 10 demo calls with clinic owners by 31 January/);
  assert.match(h, /<b>3<\/b><span>of 10<\/span>/);
  assert.match(h, /Day 12 of 62\. At this pace, 10 by about 22 January\./);
  assert.match(h, /\$212 of \$600 {2}·  ?Report at 17:00/);
  assert.match(h, /Sage<\/b> Checking 94 new emails/);
  assert.match(h, /<span class="gt-body" data-n="4">/);
  assert.ok(r.f.classes.has("v2-goal") && r.f.classes.has("v-tile"));
  assert.equal(r.f.attrs["data-still"], "");
  r.unmount();
});

test("the tile opens the goal", async () => {
  const r = await rig("tile");
  await r.press("goal");
  assert.deepEqual(r.opens, [{ kind: "goal", id: "calls" }]);
  r.unmount();
});

test("the overview reads each objective against its target, the threads, what waits, what needs a person and the money", async () => {
  const r = await rig("goal");
  const h = r.html();
  assert.match(h, /<dt>Progress<\/dt><dd><p>Read from the calendar\.<\/p>/, "the big number says 3 of 10, so it is not said twice");
  assert.equal(h.split("calls booked").length - 1, 1);
  assert.match(h, /<b>7\.9% of emails replied<\/b> \(19 of 240\), read from Instantly\. The line is 5%\./);
  assert.match(h, /Sage is checking 94 new emails, step 6 of 10\. Otto is reading version 3 of the email, step 2 of 5\./);
  assert.match(h, /Mira’s follow-ups are waiting for this Mac, 59 to go\./);
  assert.match(h, /You: 3 decisions\. Version 3 holds Mira\./);
  assert.match(h, /<dt>Spent<\/dt>/);
  assert.match(h, /<b>\$212 of \$600<\/b>/);
  assert.match(h, /<div class="g-h">Threads<\/div>/);
  assert.match(h, /<b>Find clinics<\/b>/);
  assert.match(h, /Overview/);
  assert.doesNotMatch(h, /minutes?\b/i, "no minutes on the overview");
  assert.doesNotMatch(h, /—|§/, "no em dash and no section sign");
  r.unmount();
});

test("pressing Spent opens the breakdown by tool, by day and by thread", async () => {
  const r = await rig("goal");
  assert.doesNotMatch(r.html(), /By tool/);
  await r.press("fold", "spent");
  const h = r.html();
  assert.match(h, /By tool/);
  assert.match(h, /<em>Instantly<\/em><i>\$96<\/i>/);
  assert.match(h, /By day/);
  assert.match(h, /<em>Wednesday 10 December<\/em><i>\$71<\/i>/);
  assert.match(h, /By thread/);
  assert.match(h, /<em>Find clinics<\/em><i>\$118<\/i>/);
  r.unmount();
});

test("money that is zero is never shown, and with no budget the total stands alone", async () => {
  const sample = makeSample();
  const base = sample["goal.snap"] as () => GoalSnap;
  sample["goal.snap"] = () => ({ ...base(), spent: 0 });
  const r0 = await rig("goal", [], "light", createSampleProvider(sample));
  assert.doesNotMatch(r0.html(), /<dt>Spent<\/dt>/);
  r0.unmount();
  const s2 = makeSample();
  s2["goal.snap"] = () => ({ ...base(), budget: null });
  const r1 = await rig("tile", [], "light", createSampleProvider(s2));
  assert.match(r1.html(), /\$212 {2}·  ?Report/);
  assert.doesNotMatch(r1.html(), /of \$/);
  r1.unmount();
});

test("the funnel, an agent and an automation open where the prototype opens them", async () => {
  const r = await rig("goal", ["open=exact"]);
  await r.press("app", "replies");
  await r.press("agent", "mira");
  await r.press("open", "automations");
  assert.deepEqual(r.opens, [{ kind: "app", id: "outreach", view: "replies" }, { kind: "agent", id: "mira" }, { kind: "tool", id: "automations" }]);
  r.unmount();
});

test("folds open and close, and open=all opens every fold of the overview", async () => {
  const r = await rig("goal");
  assert.doesNotMatch(r.html(), /What it learned<\/span><span class="gf-v">3<\/span><\/button><div class="gf-b/);
  await r.press("fold", "learned");
  assert.match(r.html(), /Subject line A, “Fewer no-shows at \{clinic\}”/);
  await r.press("fold", "learned");
  assert.doesNotMatch(r.html(), /Subject line A, “Fewer/);
  r.unmount();
  const all = await rig("goal", ["open=all"]);
  const h = all.html();
  assert.match(h, /Subject line A/);
  assert.match(h, /Every night, remove bounced addresses/);
  assert.match(h, /Version 2 is tired/);
  assert.match(h, /38% of this project’s work is now automated/);
  assert.match(h, /A script<\/b>/);
  all.unmount();
});

test("an agent's notes open read only, and saying something to the agent sends it once", async () => {
  const r = await rig("goal", ["open=notes:mira"]);
  assert.match(r.html(), /Written by Mira for this goal\. You can read them, not edit them\./);
  assert.match(r.html(), /Tried subject A against B on 300 sends each/);
  await r.press("say", "mira", { i: "0" });
  assert.deepEqual(r.actions.at(-1), { type: "say", to: "mira", about: "Tried subject A against B on 300 sends each. Expect A to keep winning until version 3 goes out. When it arrives, try it on the first 40 sends, not all 120." });
  assert.match(r.html(), /Sent to Mira/);
  r.unmount();
});

test("a note about finished work is marked out of date by the data", async () => {
  const sample = makeSample();
  const base = sample["goal.notes"] as () => Record<string, { text: string; piece?: string; stale?: string }[]>;
  sample["goal.notes"] = () => {
    const n = base();
    n.mira![2]!.stale = "Out of date: this finished on Tuesday.";
    return n;
  };
  const r = await rig("goal", ["open=notes:mira"], "light", createSampleProvider(sample));
  assert.match(r.html(), /<li class="old"><em>Out of date: this finished on Tuesday\.<\/em>/);
  r.unmount();
});

test("Activity tells the days: a turning point stands out, quiet check-ins are one line that opens", async () => {
  const r = await rig("goal", ["tab=activity"]);
  const h = r.html();
  assert.match(h, /<h2 class="tl-d">Today<\/h2>/);
  assert.match(h, /<b>5 check-ins,<\/b> nothing moved/);
  assert.match(h, /The list moves to dental clinics/);
  assert.match(h, /Decided by you/);
  assert.match(h, /<p><span class="v2-faces vf" data-agent="agt_helper"[^>]*title="Jordan’s Assistant"(?:(?!<\/p>).)*By you<\/p>/, "the person's change, with the face of the agent that made it");
  assert.doesNotMatch(h, /No answer/);
  await r.press("fold", `act:quiet:${Date.UTC(2026, 11, 16, 8)}`);
  assert.match(r.html(), /<span>No answer<\/span>/);
  r.unmount();
});

test("Show earlier adds the older days, and then there is nothing more to show", async () => {
  const r = await rig("goal", ["tab=activity"]);
  assert.doesNotMatch(r.html(), /<b>Started<\/b>/);
  await r.press("earlier");
  const h = r.html();
  assert.match(h, /<b>Started<\/b>/);
  assert.match(h, /It was 24 December/, "the first deadline is known now");
  assert.match(h, /<b>5 check-ins,<\/b>/);
  assert.doesNotMatch(h, /Show earlier/);
  r.unmount();
});

test("a history that cannot be read says so, and Try again reads it", async () => {
  const sample = makeSample();
  const good = sample["goal.activity"] as () => unknown;
  let down = true;
  sample["goal.activity"] = () => {
    if (down) throw new Error("down");
    return good();
  };
  const r = await rig("goal", ["tab=activity"], "light", createSampleProvider(sample));
  assert.match(r.html(), /The history could not be read\./);
  down = false;
  await r.press("again");
  assert.match(r.html(), /The list moves to dental clinics/);
  r.unmount();
});

test("the earlier days that cannot be read keep what is on screen and can be asked for again", async () => {
  const sample = makeSample();
  sample["goal.activity.earlier"] = () => {
    throw new Error("down");
  };
  const r = await rig("goal", ["tab=activity"], "light", createSampleProvider(sample));
  await r.press("earlier");
  assert.match(r.html(), /The earlier days could not be read\. Try again\./);
  assert.match(r.html(), /The list moves to dental clinics/);
  assert.match(r.html(), /data-ga="earlier">Show earlier/);
  r.unmount();
});

test("the head has the short name on every tab, the finish line opens, and the bar shows where the page does not draw it", async () => {
  const r = await rig("goal");
  assert.match(r.html(), /<h1>Demo calls with clinics<\/h1>/);
  assert.match(r.html(), /Mira leads\. Ends on 31 January\./);
  assert.doesNotMatch(r.html(), /class="g-got/);
  assert.doesNotMatch(r.html(), /class="g-full"/);
  await r.press("fold", "full");
  assert.match(r.html(), /<p class="g-full">Book 10 demo calls with clinic owners by 31 January<\/p>/);
  await r.press("tab", "plan");
  assert.match(r.html(), /<b>3<\/b> of 10/);
  r.unmount();
});

test("dark mode is the host element's data-theme", async () => {
  const r = await rig("goal", [], "dark");
  assert.equal(r.f.attrs["data-theme"], "dark");
  r.surface.update({ theme: "light" });
  assert.equal(r.f.attrs["data-theme"], undefined);
  r.unmount();
});

test("text from data never becomes markup", async () => {
  const sample = makeSample();
  const base = sample["goal.snap"] as () => GoalSnap;
  sample["goal.snap"] = () => ({ ...base(), sentence: "<img src=x onerror=alert(1)>", names: { ...base().names, mira: "<b>Mira</b>" } });
  const pieces = sample["goal.pieces"] as () => { title: string }[];
  const p = pieces();
  p[0]!.title = "<script>alert(1)</script>";
  sample["goal.pieces"] = () => p;
  const history = (sample["goal.activity"] as () => Activity)();
  const bad = "<img src=x>";
  sample["goal.activity"] = () => ({ ...history, unit: bad, tasks: { inboxes: { title: bad, who: "agt_rook" } }, rows: [...history.rows, { at: 1, kind: "edit", text: bad }, { at: 0, kind: "board", text: `x wrote a decision: ${bad}` }] });
  sample["session.principals"] = () => [{ id: "agt_mira", name: "<b>Mira</b>" }, { id: "agt_rook", name: bad }];
  for (const [view, start] of [["tile", []], ["goal", []], ["goal", ["tab=activity"]], ["goal", ["tab=plan"]], ["goal", ["tab=board"]]] as [string, string[]][]) {
    const r = await rig(view, start, "light", createSampleProvider(sample));
    assert.doesNotMatch(r.html(), /<img|<script|<b>Mira<\/b>/, `${view} ${start.join(",")}`);
    r.unmount();
  }
});

test("two mounts of the surface do not share state", async () => {
  const a = await rig("goal", ["open=all"]);
  const b = await rig("goal");
  assert.match(a.html(), /Subject line A/);
  assert.doesNotMatch(b.html(), /Subject line A/);
  await a.press("tab", "plan");
  assert.match(b.html(), /Overview/);
  assert.doesNotMatch(b.html(), /Work, and when each is done/);
  a.unmount();
  b.unmount();
});

test("unmount removes the listeners and stops drawing", async () => {
  const r = await rig("goal");
  r.unmount();
  assert.equal(r.html(), "");
  await r.data.act("goal.budget", { id: "calls", value: 5 });
  await settle();
  assert.equal(r.html(), "");
});

test("a goal id that changes reads the new goal", async () => {
  const r = await rig("goal");
  r.surface.update({ id: "other" });
  await settle();
  assert.ok(r.data.calls().some((c) => c.name === "goal.snap" && (c.input as { id: string }).id === "other"));
  r.unmount();
});

test("every sample query and action the surface asks is answered", async () => {
  const r = await rig("goal", ["tab=activity"]);
  const names = new Set(r.data.calls().map((c) => c.name));
  for (const n of ["goal.snap", "goal.pieces", "goal.notes", "goal.board", "goal.activity"]) assert.ok(names.has(n), n);
  assert.deepEqual(r.data.gaps(), []);
  r.unmount();
});

test("the open=spend token opens the money breakdown", async () => {
  const r = await rig("goal", ["open=spend"]);
  assert.match(r.html(), /By tool/);
  assert.match(r.html(), /By thread/);
  r.unmount();
});

test("an open fold of quiet check-ins stays open when one more joins it", async () => {
  const sample = makeSample();
  const base = sample["goal.activity"] as () => Activity;
  let one = false;
  const day = (n: number): number => Date.UTC(2026, 11, n, 8);
  sample["goal.activity"] = () => ({ ...base(), more: false, rows: [...(one ? [16] : []), 15, 14].map((n) => ({ at: day(n), kind: "checkin", text: "Check-in: 4 of 10. No progress for 2 check-ins.", by: "svc_goals" })) });
  const r = await rig("goal", ["tab=activity"], "light", createSampleProvider(sample));
  await r.press("fold", `act:quiet:${day(15)}`);
  assert.equal(r.html().match(/<li><time>/g)?.length, 2);
  one = true;
  await r.press("tab", "activity");
  assert.equal(r.html().match(/<li><time>/g)?.length, 3);
  await r.press("fold", `act:quiet:${day(15)}`);
  assert.doesNotMatch(r.html(), /<li><time>/, "one press closes it");
  r.unmount();
});
