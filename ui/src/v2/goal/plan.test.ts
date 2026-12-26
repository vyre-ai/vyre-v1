// The goal surface: the Plan, the budget and limits, Decisions and the plan before Go, on the sample provider.
// No browser: a small stand-in for the host element records what the surface draws and carries the events it listens for.
import assert from "node:assert/strict";
import test from "node:test";
import { createSampleProvider } from "../provider/sample.ts";
import type { GoalSnap } from "./queries.ts";
import { rig, settle } from "./rig.ts";
import { makeSample } from "./sample.ts";

test("the plan lists the pieces of work with who owns each; Done when shows criteria set before the work", async () => {
  const r = await rig("goal", ["tab=plan"]);
  const h = r.html();
  assert.match(h, /Work, and when each is done/);
  assert.match(h, /Find and check 400 more dental clinics/);
  assert.match(h, /Yours: Tuesday 10:00 with Ravi Shah/);
  assert.doesNotMatch(h, /Done when/);
  await r.press("fold", "check:v3");
  const o = r.html();
  assert.match(o, /Set by you before the work started\. Mira cannot change it; only you can\./);
  assert.match(o, /Done when/);
  assert.match(o, /<li class="met"><svg[^>]*>.*?<\/svg><span class="pt-t">Subject line under 50 characters<\/span><span class="pt-h">A test<\/span>/);
  assert.match(o, /Open: waiting for your OK/);
  assert.match(o, /Assign to me/);
  r.unmount();
});

test("Assign to me changes the owner in place, says where the work stands, and the overview follows", async () => {
  const r = await rig("goal", ["open=check:follow", "tab=plan"]);
  await r.press("takeover", "follow");
  assert.deepEqual(r.actions.at(-1), { type: "takeover", piece: "follow", from: "mira", to: "jordan" });
  const h = r.html();
  assert.match(h, /Assigned to you\. Where it stands: 61 of 120 went out before the Mac closed; none will go twice\./);
  assert.match(h, /Assign to Mira/);
  assert.match(h, /Yours: waiting for this Mac, 59 to go/);
  await r.press("tab", "overview");
  assert.match(r.html(), /You hold the follow-ups\. 61 of 120 went out before the Mac closed; none will go twice\./);
  assert.doesNotMatch(r.html(), /Mira’s follow-ups are waiting/);
  await r.press("tab", "plan");
  await r.press("handback", "follow");
  assert.deepEqual(r.actions.at(-1), { type: "handback", piece: "follow", to: "mira" });
  assert.match(r.html(), /Assigned to Mira\. Mira reads what you changed first\./);
  r.unmount();
});

test("the took token opens the plan with the follow-ups already taken over", async () => {
  const r = await rig("goal", ["took"]);
  const h = r.html();
  assert.match(h, /Work, and when each is done/);
  assert.match(h, /Assigned to you\. Where it stands/);
  r.unmount();
});

test("the budget is edited in place: Return saves, Escape cancels", async () => {
  const r = await rig("goal", ["tab=plan"]);
  assert.match(r.html(), /<b>\$212 of <button class="bud-v" data-ga="edbud" data-k="money"[^>]*>\$600/);
  await r.press("edbud", "money");
  assert.match(r.html(), /<input class="bud" data-bud="money" value="600"/);
  const input = { value: "900", dataset: { bud: "money" }, focus() {}, select() {}, setSelectionRange() {}, matches: (s: string) => s === "[data-bud]", closest: () => null };
  r.f.fields["[data-bud]"] = input;
  r.f.fire("keydown", { key: "Enter", target: input });
  await settle();
  assert.deepEqual(r.actions.at(-1), { type: "budget", key: "money", value: 900 });
  assert.match(r.html(), /\$212 of <button class="bud-v"[^>]*>\$900/);
  await r.press("edbud", "money");
  input.value = "50";
  r.f.fire("keydown", { key: "Escape", target: input });
  await settle();
  assert.match(r.html(), /\$900/);
  assert.equal(r.actions.filter((a) => a.type === "budget").length, 1);
  r.unmount();
});

test("capped shows Budget reached first under Needs you", async () => {
  const r = await rig("goal", ["capped"]);
  assert.match(r.html(), /Budget reached: \$600 of \$600\. Raise it or stop\./);
  assert.match(r.html(), /<b>\$600 of \$600<\/b>/);
  r.unmount();
});

test("limits are edited in place, and Approvals says what is allowed and what is asked first", async () => {
  const r = await rig("goal", ["tab=plan"]);
  await r.press("fold", "p:limits");
  await r.press("fold", "p:approvals");
  assert.match(r.html(), /4 rules/);
  assert.match(r.html(), /Allowed without asking[\s\S]*Answer a reply that asks for a time[\s\S]*Asks first[\s\S]*Anything over the budget/);
  await r.press("editlim", "0");
  const input = { value: "At most 30 emails per inbox a day (8 inboxes)", dataset: { lim: "0" }, focus() {}, select() {}, setSelectionRange() {}, matches: (s: string) => s === "[data-lim]", closest: () => null };
  r.f.fields["[data-lim]"] = input;
  r.f.fire("keydown", { key: "Enter", target: input });
  await settle();
  assert.deepEqual(r.actions.at(-1), { type: "limit", index: 0, text: "At most 30 emails per inbox a day (8 inboxes)" });
  assert.match(r.html(), /At most 30 emails per inbox a day/);
  r.unmount();
});

test("Decisions lists open questions, decisions and facts with evidence, and two facts that disagree become one question", async () => {
  const r = await rig("goal", ["tab=board"]);
  const h = r.html();
  assert.match(h, /Open questions/);
  assert.match(h, /Should the answer to Dana Kim name a price\?/);
  assert.match(h, /For Mira to settle, two facts disagree/);
  assert.match(h, /Sage wrote “Tuesday 10:00 beats Friday 16:00 by 2 to 1” and Rook wrote “Friday 16:00 sends replied at the same rate as Tuesday since the reminder change”\. Which is right\?/);
  assert.match(h, /Every send uses subject line A\./);
  assert.match(h, /Dental clinics reply at 9%, gyms at 2%\./);
  assert.doesNotMatch(h, /<span>Tuesday 10:00 beats Friday 16:00 by 2 to 1\.<\/span>/, "a disputed fact is not kept as a fact");
  assert.doesNotMatch(r.html(), /Open the record/);
  await r.press("fold", "b:f1");
  assert.match(r.html(), /19 replies from 240 emails, split by kind of clinic, read from Instantly\./);
  await r.press("open", "l-reply-kind");
  assert.deepEqual(r.opens.at(-1), { kind: "ledger", id: "l-reply-kind" });
  await r.press("fold", "b:f2");
  await r.press("open", "subject-test");
  assert.deepEqual(r.opens.at(-1), { kind: "file", id: "subject-test" });
  r.unmount();
});

test("a line ending in a question mark is a question, one starting with Decided is a decision, the rest are facts", async () => {
  const r = await rig("goal", ["tab=board"]);
  const add = async (text: string): Promise<void> => {
    const input = { value: text, matches: () => false, closest: () => null };
    r.f.fields["[data-addf]"] = input as never;
    r.f.fire("submit", { preventDefault() {}, target: { closest: () => ({ querySelector: () => input }) } });
    await settle();
  };
  await add("Which inbox goes first?");
  await add("Decided: raise the cap to 40");
  await add("Version 3 has a shorter first line");
  assert.deepEqual(r.actions.filter((a) => a.type === "board").map((a) => a.kind), ["question", "decision", "fact"]);
  const h = r.html();
  assert.match(h, /Which inbox goes first\?/);
  assert.match(h, /raise the cap to 40/);
  assert.match(h, /Version 3 has a shorter first line/);
  assert.match(h, /Jordan, just now/);
  r.unmount();
});

test("the plan before Go: words edit in place, folds open, Go starts the goal", async () => {
  const r = await rig("plan", ["open=team", "open=budget"]);
  let h = r.html();
  assert.match(h, /Your goal, as Vyre understood it/);
  assert.match(h, /Book <input class="wd" data-w="n" value="10"/);
  assert.match(h, /by <input class="wd" data-w="date" value="31 January"/);
  assert.match(h, /Mira leads, with Sage, Otto and Rook/);
  assert.match(h, /Reads every new email version and every reply before it goes out\./);
  assert.match(h, /about \$520/);
  assert.match(h, /Anything over \$600 is held for you\./);
  assert.match(h, /Sends 5 emails to you first/);
  const input = { value: "12", dataset: { w: "n" }, style: { width: "" }, matches: (s: string) => s === "[data-w]" };
  r.f.fire("input", { target: input });
  await r.press("go");
  assert.deepEqual(r.actions.at(-1), { type: "go", goal: { id: "calls", n: "12", date: "31 January" } });
  h = r.html();
  assert.match(h, /<b>Started\.<\/b> Mira leads\. First report at 17:00\./);
  await r.press("goal");
  assert.deepEqual(r.opens.at(-1), { kind: "goal", id: "calls" });
  r.unmount();
});

test("the go token draws the plan after Go", async () => {
  const r = await rig("plan", ["go"]);
  assert.match(r.html(), /Started\./);
  r.unmount();
});


test("cents are shown, and a small or a written-out budget is saved as it was typed", async () => {
  const sample = makeSample();
  const base = sample["goal.snap"] as () => GoalSnap;
  sample["goal.snap"] = () => ({ ...base(), budget: 0.5, spent: 0.31 });
  const r = await rig("goal", ["tab=plan"], "light", createSampleProvider(sample));
  assert.match(r.html(), /\$0\.31 of <button class="bud-v"[^>]*>\$0\.50</);
  const input = { value: "", dataset: { bud: "money" }, focus() {}, select() {}, setSelectionRange() {}, matches: (q: string) => q === "[data-bud]", closest: () => null };
  r.f.fields["[data-bud]"] = input;
  const type = async (value: string): Promise<unknown[]> => {
    const before = r.actions.length;
    await r.press("edbud", "money");
    input.value = value;
    r.f.fire("keydown", { key: "Enter", target: input });
    await settle();
    return r.actions.slice(before).filter((a) => a.type === "budget").map((a) => (a as { value: number }).value);
  };
  assert.deepEqual(await type("0.40"), [0.4]);
  assert.deepEqual(await type("$1,000"), [1000]);
  assert.deepEqual(await type("12.5"), [12.5]);
  for (const unclear of ["0,50", "ten", "", "0", "-3", "1.2.3"]) assert.deepEqual(await type(unclear), [], unclear);
  assert.deepEqual(await type("0.50"), [], "the same amount is not a change");
  r.unmount();
});

test("a goal with one agent and no pieces yet reads as whole sentences", async () => {
  const sample = makeSample();
  const snap = await sample["goal.snap"]!({}) as GoalSnap;
  const lead = snap.team.filter((r) => r.id === snap.lead);
  const alone = { ...snap, team: lead, access: snap.access.slice(0, 1), limits: snap.limits.slice(0, 1) };
  sample["goal.snap"] = () => alone;
  sample["goal.pieces"] = () => [];
  const r = await rig("goal", ["tab=plan"], "light", createSampleProvider(sample));
  const h = r.html();
  assert.match(h, />Mira leads</);
  assert.match(h, />1 app</);
  assert.match(h, />1 rule</);
  assert.match(h, /No work is planned yet\./);
  r.unmount();
  const whole = await rig("goal", ["tab=plan"]);
  assert.match(whole.html(), />Mira leads, with Sage, Otto and Rook</);
  assert.doesNotMatch(whole.html(), /No work is planned yet/);
  whole.unmount();
});
