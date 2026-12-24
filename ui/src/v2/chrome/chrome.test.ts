// Vyre for Chrome on the sample provider: the head and thread switcher, the conversation, the held card, the Overview with Spent, and the capsule.
import assert from "node:assert/strict";
import test from "node:test";
import { fakeEl, settle } from "../goal/rig.ts";
import { createTestClock } from "../clock.ts";
import { createSampleProvider } from "../provider/sample.ts";
import type { SurfaceAction, SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { mount } from "./index.ts";
import { makeSample } from "./sample.ts";

async function rig(view: string, id: string, start: string[] = [], theme: "light" | "dark" = "light") {
  const f = fakeEl();
  const data = createSampleProvider(makeSample());
  const opens: SurfaceTarget[] = [];
  const actions: SurfaceAction[] = [];
  const clock = createTestClock();
  const ctx: SurfaceCtx = { now: clock.now, later: clock.later, view, id, theme, start, data, onAction: (a) => void actions.push(a), onOpen: (t) => void opens.push(t) };
  const surface = mount(f.el, ctx);
  await settle();
  const press = async (a: string, k?: string): Promise<void> => {
    const tag = new RegExp(`<(?:button|li)[^>]*data-a="${a}"${k === undefined ? "" : `[^>]*data-id="${k}"`}[^>]*>`).exec(f.html());
    assert.ok(tag, `no pressable ${a}${k ? ` ${k}` : ""}`);
    const dataset: Record<string, string> = {};
    for (const m of tag[0].matchAll(/data-([a-z]+)="([^"]*)"/g)) dataset[m[1] === "a" ? "a" : m[1]!] = m[2]!;
    const btn = { dataset, closest: () => btn };
    f.fire("click", { target: { closest: (s: string) => (s === "[data-a]" ? btn : null) } });
    await settle();
  };
  return { f, data, opens, actions, html: () => f.html(), press, surface };
}

test("the head names the project and the thread; the conversation, the held card and the composer follow", async () => {
  const r = await rig("side", "calls");
  const h = r.html();
  assert.match(h, /<button class="vcx-w" data-a="overview">Demo calls<\/button>/);
  assert.match(h, /<button class="vcx-thn" data-a="threads"[^>]*>Send version 3/);
  assert.match(h, /Write version 3 with the shorter subject line/);
  assert.match(h, /3 of 10 calls are booked\. Sending costs about \$3/);
  assert.match(h, /<div class="vcx-need">Needs you<\/div><p>Send version 3 to 120 dental clinics\? About \$3\.<\/p>/);
  assert.match(h, /A send always waits for you\./);
  assert.match(h, /aria-label="Ask"/);
  for (const t of ["History", "Make smaller", "Close"]) assert.match(h, new RegExp(`aria-label="${t}"`));
  assert.ok(r.f.classes.has("v2-chrome"));
  r.surface.unmount();
});

test("the thread switcher lists what needs you first, then active, with Done folded; a thread opens by pressing it", async () => {
  const r = await rig("side", "calls", ["threads"]);
  const h = r.html();
  assert.ok(h.indexOf("Send version 3") < h.indexOf("Find clinics") && h.indexOf("Find clinics") < h.indexOf("Replies"));
  assert.match(h, /Send version 3 to 120 dental clinics\?<\/span>/);
  assert.match(h, /Done 1/);
  assert.doesNotMatch(h, /Set up the inboxes/);
  await r.press("thdone");
  assert.match(r.html(), /Set up the inboxes/);
  await r.press("thread", "list");
  assert.deepEqual(r.actions.at(-1), { type: "thread", project: "calls", thread: "list" });
  assert.doesNotMatch(r.html(), /class="vcx-thm"/);
  r.surface.unmount();
});

test("Approve sends once and clears the held card; Don't send holds", async () => {
  const r = await rig("side", "calls");
  await r.press("approve");
  assert.deepEqual(r.actions.at(-1), { type: "approve", project: "calls", what: "send", cost: "About $3", count: 120 });
  assert.doesNotMatch(r.html(), /vcx-held/);
  assert.match(r.html(), /Sent to 120 clinics from 8 inboxes/);
  const b = await rig("side", "calls");
  await b.press("hold");
  assert.deepEqual(b.actions.at(-1), { type: "hold", project: "calls" });
  assert.match(b.html(), /Held\. Nothing was sent\./);
  r.surface.unmount();
  b.surface.unmount();
});

test("the project word opens the Overview: progress, running, waiting, needs you, and Spent with its breakdown", async () => {
  const r = await rig("side", "calls");
  await r.press("overview");
  const h = r.html();
  assert.match(h, /<span class="vcx-sdn">Overview<\/span>/);
  assert.match(h, /<b>3 of 10 calls booked<\/b>, read from the calendar/);
  assert.match(h, /<div class="vcx-lab">Waiting<\/div>/);
  assert.match(h, /You: 3 decisions\./);
  assert.match(h, /<p>\$212 of \$600<\/p>/);
  assert.doesNotMatch(h, /By tool/);
  await r.press("spent");
  assert.match(r.html(), /<div class="vcx-bl"><span>Instantly<\/span><b>\$96<\/b><\/div>/);
  await r.press("spby", "day");
  assert.match(r.html(), /<span>Wednesday 10 December<\/span><b>\$71<\/b>/);
  await r.press("spby", "thread");
  assert.match(r.html(), /<span>Find clinics<\/span><b>\$118<\/b>/);
  await r.press("back");
  assert.match(r.html(), /vcx-thn/);
  r.surface.unmount();
});

test("the spent and by= tokens open the breakdown at once; nothing at zero is drawn", async () => {
  const r = await rig("side", "calls", ["spent", "by=thread"]);
  assert.match(r.html(), /<span>Send version 3<\/span><b>\$64<\/b>/);
  r.surface.unmount();
});

test("typing in the composer and pressing Enter sends to the thread; the capsule sends once", async () => {
  const r = await rig("side", "calls");
  const input = { value: "Where is Dana?", matches: (s: string) => s === "[data-cin]" };
  r.f.fire("keydown", { key: "Enter", target: input });
  await settle();
  assert.deepEqual(r.actions.at(-1), { type: "send", project: "calls", text: "Where is Dana?", once: false });
  assert.match(r.html(), /Where is Dana\?/);
  r.surface.unmount();
  const c = await rig("capsule", "tab1");
  const ci = { value: "Check this page", matches: (s: string) => s === "[data-cin]" };
  c.f.fire("keydown", { key: "Enter", target: ci });
  await settle();
  assert.deepEqual(c.actions.at(-1), { type: "send", project: "calls", text: "Check this page", once: true });
  c.surface.unmount();
});

test("the capsule is one line: the project word, who answers, the field; Stop and Resume change it", async () => {
  const r = await rig("capsule", "tab1");
  assert.match(r.html(), /<button class="vcx-w" data-a="project">Demo calls<\/button>\. Mira answers\./);
  assert.match(r.html(), /placeholder="Ask about this page, or say what to do here"/);
  await r.press("project");
  assert.deepEqual(r.opens.at(-1), { kind: "project", id: "calls" });
  r.surface.unmount();
  const s = await rig("capsule", "tab1");
  await s.data.act("chrome.stop", {});
  await settle();
  assert.match(s.html(), /Demo calls\. Mira is paused\./);
  await s.press("resume");
  assert.deepEqual(s.actions.at(-1), { type: "stop", resume: true });
  assert.match(s.html(), /Mira answers\./);
  s.surface.unmount();
});

test("controls are labelled buttons, and text from data never becomes markup", async () => {
  const sample = makeSample();
  const base = sample["chrome.side"] as () => Record<string, unknown>;
  sample["chrome.side"] = () => ({ ...base(), project: { id: "calls", name: "<img src=x onerror=1>" }, messages: [{ id: "x", by: "you", at: "<b>now</b>", text: "<script>alert(1)</script>" }] });
  const f = fakeEl();
  const surface = mount(f.el, { now: createTestClock().now, later: createTestClock().later, view: "side", id: "calls", theme: "dark", data: createSampleProvider(sample), onAction: () => undefined, onOpen: () => undefined });
  await settle();
  assert.doesNotMatch(f.html(), /<img|<script|<b>now/);
  assert.equal(f.attrs["data-theme"], "dark");
  surface.unmount();
});

function growing() {
  const sample = makeSample();
  const base = sample["chrome.side"] as () => Record<string, unknown>;
  let n = 1;
  sample["chrome.side"] = () => ({ ...base(), held: [{ id: "h1", title: `About to send ${n} requests`, rule: "Requests wait for your OK.", kind: "send" }, { id: "h2", title: "Post the update", rule: "A post waits for you.", kind: "publish" }] });
  sample["chrome.bump"] = () => {
    n += 1;
    return { ok: true };
  };
  return sample;
}

test("the same held act emitted again with more requests updates its card where it stands: one card, nothing else redrawn", async () => {
  const f = fakeEl();
  const data = createSampleProvider(growing());
  mount(f.el, { now: createTestClock().now, later: createTestClock().later, view: "side", id: "calls", theme: "light", data, onAction: () => undefined, onOpen: () => undefined });
  await settle();
  assert.equal(f.html().split('data-held="h1"').length - 1, 1);
  assert.match(f.html(), /About to send 1 requests/);
  const card = { outerHTML: "" };
  f.fields['[data-held="h1"]'] = card as never;
  let drawn = 0;
  let html = f.html();
  Object.defineProperty(f.el, "innerHTML", { get: () => html, set: (v: string) => ((html = v), void drawn++) });
  await data.act("chrome.bump", {});
  await data.act("chrome.bump", {});
  await settle();
  assert.equal(drawn, 0, "the screen was not redrawn");
  assert.match(card.outerHTML, /About to send 3 requests/);
  assert.equal(card.outerHTML.split('data-held="h1"').length - 1, 1, "one card, told apart by its id");
  assert.doesNotMatch(card.outerHTML, /Post the update/, "the other held act is untouched");
});

test("when its card is not on screen the same held id is still drawn once, with the new words", async () => {
  const f = fakeEl();
  const data = createSampleProvider(growing());
  mount(f.el, { now: createTestClock().now, later: createTestClock().later, view: "side", id: "calls", theme: "light", data, onAction: () => undefined, onOpen: () => undefined });
  await settle();
  await data.act("chrome.bump", {});
  await settle();
  assert.equal(f.html().split('data-held="h1"').length - 1, 1);
  assert.match(f.html(), /About to send 2 requests/);
  assert.doesNotMatch(f.html(), /About to send 1 requests/);
  assert.equal(f.html().split('data-held="h2"').length - 1, 1);
});

test("the side reads again every five seconds on the host's clock, so a held card that grew shows its new words", async () => {
  const sample = makeSample();
  const base = sample["chrome.side"] as () => Record<string, unknown>;
  let reads = 0;
  sample["chrome.side"] = () => ({ ...base(), held: [{ id: "h1", title: `About to send ${++reads} requests`, rule: "Requests wait.", kind: "send" }] });
  const clock = createTestClock();
  const f = fakeEl();
  const surface = mount(f.el, { now: clock.now, later: clock.later, view: "side", id: "calls", theme: "light", data: createSampleProvider(sample), onAction: () => undefined, onOpen: () => undefined });
  await settle();
  const first = reads;
  assert.equal(clock.pending(), 1, "one read is waiting on the clock");
  clock.advance(5000);
  await settle();
  assert.ok(reads > first, "it read again");
  assert.equal(f.html().split('data-held="h1"').length - 1, 1, "still one card");
  assert.match(f.html(), new RegExp(`About to send ${reads} requests`));
  surface.unmount();
  assert.equal(clock.pending(), 0, "unmount cancels the poll");
});

test("the switch Let my agents use this Chrome shows off, turns on with the line that nothing is kept, and turns off again", async () => {
  const r = await rig("side", "calls", ["overview"]);
  assert.match(r.html(), /<div class="vcx-lab">Let my agents use this Chrome<\/div><\/div><button class="vcx-sw2" role="switch" aria-checked="false" aria-label="Let my agents use this Chrome"/);
  assert.doesNotMatch(r.html(), /Only while this window is open/);
  await r.press("agents");
  assert.deepEqual(r.actions.at(-1), { type: "agents", open: true });
  assert.ok(r.data.calls().some((c) => c.kind === "act" && c.name === "chrome.agents.open"));
  assert.match(r.html(), /aria-checked="true"/);
  assert.match(r.html(), /Only while this window is open\./);
  await r.press("agents");
  assert.deepEqual(r.actions.at(-1), { type: "agents", open: false });
  assert.ok(r.data.calls().some((c) => c.kind === "act" && c.name === "chrome.agents.close"));
  assert.match(r.html(), /aria-checked="false"/);
  assert.doesNotMatch(r.html(), /Only while this window is open/);
  r.surface.unmount();
});

test("Allow waits for the card's digest, Deny for its ids; a card that changed says so in words and the cards are read again", async () => {
  const sample = makeSample();
  const base = sample["chrome.side"] as () => Record<string, unknown>;
  let reads = 0;
  sample["chrome.side"] = () => {
    reads++;
    return { ...base(), held: [{ id: "h1", title: "About to send 2 requests", rule: "Requests wait.", kind: "send", taskId: "tsk_1", holdId: "hld_1", digest: "dg_1" }, { id: "h2", title: "Pay $40", rule: "A payment waits.", kind: "payment", taskId: "tsk_2", holdId: "hld_2" }] };
  };
  sample["chrome.approve"] = () => {
    throw Object.assign(new Error("changed"), { sentence: "It changed. Look again." });
  };
  const f = fakeEl();
  const clock = createTestClock();
  mount(f.el, { now: clock.now, later: clock.later, view: "side", id: "calls", theme: "light", data: createSampleProvider(sample), onAction: () => undefined, onOpen: () => undefined });
  await settle();
  const cards = f.html().split('data-held="');
  assert.match(cards[1]!, /Allow/, "the card with a digest has Allow");
  assert.doesNotMatch(cards[2]!, /Allow/, "the card with no digest has none");
  assert.match(cards[2]!, /Deny/, "but it can be denied: it has its ids");
  const before = reads;
  const btn = { dataset: { a: "approve", id: "h1" }, closest: () => btn };
  f.fire("click", { target: { closest: (s: string) => (s === "[data-a]" ? btn : null) } });
  await settle();
  assert.match(f.html(), /It changed\. Look again\./);
  assert.ok(reads > before, "the cards were read again");
  assert.equal(f.html().split('data-held="').length - 1, 2, "both cards are still there");
});
