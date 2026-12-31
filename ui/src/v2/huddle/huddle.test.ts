// The prototype's click-through checks for the huddle, run on the sample provider with no browser: the model draws a string and takes presses.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import type { Model } from "./model.ts";
import { callAt, findCalls, sampleData } from "./sample.ts";
import type { CallKind } from "./sample.ts";
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";

import { open, text } from "./testkit.ts";

test("the huddle: four large faces, one caption line that is the newest, a So far column, and Mute, Bring in, Voices and Leave as labelled buttons", async () => {
  const { m, data, press } = await open("huddle", { still: true });
  const h = m.html();
  assert.match(text(h), /Book 10 demo calls Huddle, 4 min/);
  assert.equal((h.match(/class="hd-p/g) ?? []).length, 4);
  assert.match(h, /class="hd-p on" data-k="mira"/);
  assert.match(text(h), /Mira: Ten is still within reach\./);
  assert.match(text(h), /So far Gyms are dropped\. Goal stays at 10 calls, 31 January\./);
  for (const label of ["Mute", "Bring in", "Voices", "Leave"]) assert.match(h, new RegExp(`aria-label="${label}"[^>]*title="${label}"`), label);
  void data; void press;
});

test("the call moves: each step changes who has the ring, the three captions and So far, and the first has nothing changed yet", async () => {
  const { m, data } = await open("huddle");
  assert.match(text(m.html()), /Nothing has changed yet\./);
  data.step(); await m.settle();
  assert.match(m.html(), /class="hd-p on" data-k="mira"/);
  data.step(); await m.settle();
  assert.match(m.html(), /class="hd-p on" data-k="sage"/);
  assert.match(text(m.html()), /Sage: Dental clinics reply at 9%\./);
  data.step(); await m.settle();
  assert.match(m.html(), /class="hd-p on" data-k="jordan"/);
  assert.match(text(m.html()), /Gyms are dropped\./);
});

test("Mute turns to Unmute, says Muted under Jordan, tells the server, and is put back if the server refuses", async () => {
  const a = await open("huddle", { still: true });
  let h = await a.press("mute");
  assert.match(h, /aria-label="Unmute"/);
  assert.match(text(h), /Jordan Muted/);
  assert.match(h, /aria-pressed="true"/);
  assert.deepEqual(a.data.log.at(-1), { a: "huddle.mute", input: { id: "calls", value: true } });
  assert.deepEqual(a.actions.at(-1), { type: "mute", value: true });
  h = await a.press("mute");
  assert.match(h, /aria-label="Mute"/);
  assert.doesNotMatch(h, /aria-label="Unmute"/);
  const b = await open("huddle", { still: true, fail: "huddle.mute" });
  h = await b.press("mute");
  assert.doesNotMatch(h, /aria-label="Unmute"/, "a mute the server refused is not shown as done");
  assert.equal(b.actions.filter((x) => x.type === "mute").length, 1);
});

test("Bring in opens a menu of who can join and a Zoom link field; choosing someone adds a face and tells the server", async () => {
  const { m, press, data, actions } = await open("huddle", { still: true });
  let h = await press("bringtoggle");
  assert.match(h, /role="menu"/);
  assert.match(text(h), /Rook Operations Priya Priya Nair Sam Sam Ortiz/);
  assert.match(h, /placeholder="Paste a Zoom link"/);
  h = await press("bring", { k: "rook" });
  assert.doesNotMatch(h, /role="menu"/);
  assert.equal((h.match(/class="hd-p/g) ?? []).length, 5);
  assert.deepEqual(data.log.at(-1)?.input, { id: "calls", who: "rook" });
  assert.deepEqual(actions.at(-1), { type: "bring", who: "rook" });
  await press("bringtoggle");
  assert.doesNotMatch(m.html(), /data-k="rook"[^>]*>Rook/, "Rook is no longer offered");
});

test("pasting a Zoom link brings the call into Zoom with Dana, Mira taking notes", async () => {
  const { m, press, actions } = await open("huddle", { still: true });
  await press("bringtoggle");
  m.type("zl", "https://zoom.example/j/123");
  const h = await press("zoomlink");
  assert.deepEqual(actions.at(-1), { type: "bring", who: "zoom", link: "https://zoom.example/j/123" });
  assert.match(text(h), /In a Zoom meeting with Tidewater Clinic/);
  assert.match(text(h), /Mira Listening, keeps notes/);
  assert.match(text(h), /Guests are told an AI is on the call\./);
  assert.match(text(h), /Mira’s notes/);
});

test("Leave ends the call and shows what changed, each change with its owner, its task and Undo; Undo becomes Redo and the count follows", async () => {
  const { m, press, data, actions } = await open("huddle", { still: true });
  let h = await press("leave");
  assert.deepEqual(actions.at(-1), { type: "leave" });
  assert.match(text(h), /Huddle, 9 min\. Three things changed\./);
  assert.match(text(h), /Goal stays at 10 calls, 31 January\. Changes The goal/);
  assert.match(text(h), /Otto took it\. Task: Answer price questions up to 20 seats/);
  h = await press("undo", { k: "limits" });
  assert.match(text(h), /2 of 3 things changed\./);
  assert.match(text(h), /Undone The limits/);
  assert.match(text(h), /Redo/);
  assert.deepEqual(data.log.at(-1), { a: "huddle.undo", input: { id: "calls", change: "limits", on: true } });
  assert.deepEqual(actions.at(-1), { type: "undo", change: "limits" });
  h = await press("undo", { k: "limits" });
  assert.match(text(h), /Three things changed\./);
  assert.deepEqual(actions.at(-1), { type: "redo", change: "limits" });
  void m;
});

test("after a call: Listen again animates and stops, Read it opens the transcript", async () => {
  const { press, timers, m } = await open("huddle", { start: ["after"] });
  assert.match(text(m.html()), /Three things changed\./);
  let h = await press("listen");
  assert.match(text(h), /Playing/);
  timers.forEach((f) => f());
  assert.doesNotMatch(text(m.html()), /Playing/);
  h = await press("read");
  assert.match(text(h), /Jordan: Where are we with version 3\?/);
  assert.match(text(h), /Otto: Understood\. I will answer them up to 20 seats\./);
});

test("a name, the goal and an agent go out as targets", async () => {
  const { press, opened } = await open("huddle", { still: true });
  await press("goal"); await press("agent", { k: "otto" });
  assert.deepEqual(opened, [{ kind: "goal", id: "calls" }, { kind: "agent", id: "otto" }]);
});

test("a huddle that points: the page shows the rows and rings the one being pointed at, with who points", async () => {
  const { m, data } = await open("huddle", { kind: { mode: "huddle", point: true }, still: true });
  let h = m.html();
  assert.match(text(h), /Outreach, Replies/);
  assert.match(h, /class="pr ring" data-r="price"/);
  assert.match(text(h), /Otto points here/);
  data.step(); await m.settle();
  h = m.html();
  assert.match(h, /class="pr ring" data-r="booked"/);
  assert.doesNotMatch(h, /class="pr ring" data-r="price"/);
});

test("Voices: one row per agent with its voice, Play animates and stops, Change opens a ticked menu and the choice is kept", async () => {
  const { m, press, timers, data, actions } = await open("voices");
  assert.match(text(m.html()), /Mira Builder Warm, low/);
  assert.equal((m.html().match(/class="hv-r"/g) ?? []).length, 4);
  let h = await press("play", { k: "mira" });
  assert.match(h, /class="lv"/);
  timers.forEach((f) => f());
  assert.doesNotMatch(m.html(), /class="lv"/);
  h = await press("change", { k: "otto" });
  assert.match(h, /class="hv-m"/);
  h = await press("pick", { k: "otto", v: "Calm, clear" });
  assert.match(text(h), /Otto Reviewer Calm, clear/);
  assert.deepEqual(data.log.at(-1), { a: "voice.set", input: { agent: "otto", voice: "Calm, clear" } });
  assert.deepEqual(actions.at(-1), { type: "voice", agent: "otto", voice: "Calm, clear" });
  for (const b of m.html().match(/<button class="[^"]*ibt"[^>]*>/g) ?? []) assert.match(b, /aria-label="[^"]+"/);
});

test("Voices inside a call opens over the band and goes back to it", async () => {
  const { m, press } = await open("huddle", { still: true });
  let h = await press("voices");
  assert.match(text(h), /Back to the call/);
  assert.match(text(h), /Warm, low/);
  h = await press("back");
  assert.match(text(h), /Book 10 demo calls/);
  void m;
});

test("the ring: who is in, the agenda, and Join or Later each say what happens", async () => {
  const a = await open("ring");
  assert.match(text(a.m.html()), /Weekly review starts now\. Mira, Otto and Priya are in\./);
  assert.match(text(a.m.html()), /Send version 3 to 120 dental clinics/);
  assert.match(text(await a.press("join")), /Joining/);
  assert.deepEqual(a.actions.at(-1), { type: "join" });
  const b = await open("ring");
  assert.match(text(await b.press("later")), /Later\. It rings again in 10 minutes\./);
});

test("the plan: a sentence of four words that open choices, the agenda with who brought each line, and what each opens", async () => {
  const { m, press, opened, actions } = await open("plan");
  assert.match(text(m.html()), /Thursdays at 10:00, 20 minutes, on your calendar\./);
  assert.match(text(m.html()), /Mira chairs, with Otto, Sage and Priya\./);
  assert.match(text(m.html()), /Brought by Otto\. Opens Dana’s message and the drafted reply/);
  let h = await press("pw", { k: "day" });
  assert.match(h, /class="pm"/);
  h = await press("pick2", { k: "day", v: "Fridays" });
  assert.match(text(h), /Fridays at 10:00/);
  assert.deepEqual(actions.at(-1), { type: "schedule", day: "Fridays", time: "10:00", len: "20 minutes", cal: "on your calendar" });
  await press("ev", { j: "2" });
  assert.deepEqual(opened, [{ kind: "app", id: "outreach", start: ["replies"] }]);
  m.say("Add the pricing page"); await m.settle();
  assert.match(text(m.html()), /Add the pricing page/);
  assert.deepEqual(actions.at(-1), { type: "agenda-add", text: "Add the pricing page" });
});

test("an empty plan offers Skip and Keep, and each says what it did", async () => {
  const a = await open("plan", { start: ["empty"] });
  assert.match(text(a.m.html()), /Nothing needs a call this week\./);
  assert.match(text(await a.press("skip")), /Skipped this week\. Next call: Thursdays at 10:00, a week on\./);
  const b = await open("plan", { start: ["empty"] });
  assert.match(text(await b.press("keep")), /Agenda Nothing on the agenda yet\./);
});

test("the transcript: decided lines jump to where they were said, and a word can be fixed everywhere and is kept", async () => {
  const { m, press, actions, data } = await open("transcript");
  const t = text(m.html());
  assert.match(t, /Decided/);
  assert.match(t, /Gyms are dropped\. Sage owns it\. Said at 0:52/);
  assert.match(m.html(), /class="wd unsure"[^>]*>Tide Water</);
  await press("jump", { k: "5" });
  assert.match(m.html(), /class="tl on" data-line="5"/);
  assert.deepEqual(actions.at(-1), { type: "play", line: 5 });
  await press("wd", { li: "8", w: "Tide Water" });
  assert.match(m.html(), /Fix “Tide Water” everywhere in this call/);
  m.type("fx", "Tidewater");
  const h = await press("fxok");
  assert.doesNotMatch(h, /class="wd unsure"/);
  assert.match(text(h), /Dana Kim at Tidewater asked/);
  assert.match(text(h), /Kept: Tidewater, not Tide Water\. Used in every call from now\./);
  assert.deepEqual(actions.at(-1), { type: "spell", from: "Tide Water", to: "Tidewater" });
  assert.deepEqual(data.log.at(-1), { a: "transcript.fix", input: { id: "calls", from: "Tide Water", to: "Tidewater" } });
});

test("the transcript's checks: names, numbers and promises, each a pressable name", async () => {
  const { m, press, opened } = await open("transcript");
  await press("rich");
  const t = text(m.html());
  assert.match(t, /Dana Kim is matched to Dana Kim, Tidewater Clinic, in Leads\./);
  assert.match(t, /Sage said 9%\. The table says 9\.1%\./);
  assert.match(t, /Take gyms off the list, by Monday \(Sage\) and Send the report, 17:00 today \(Mira\)/);
  await press("open", { kind: "person", k: "dana" });
  assert.deepEqual(opened, [{ kind: "person", id: "dana" }]);
});

test("calls: every call is listed, describing one finds it and says why, and an empty find says so", async () => {
  const { m, press, opened } = await open("calls");
  assert.equal((m.html().match(/class="cl-r"/g) ?? []).length, 9);
  m.say("the call where we dropped the gyms"); await m.settle();
  const t = text(m.html());
  assert.match(t, /Today 13:21/);
  assert.match(t, /Matched what was decided: “Gyms are dropped\.”/);
  await press("call", { k: "today" });
  assert.deepEqual(opened, [{ kind: "call", id: "today" }]);
  m.say("zebra marsupial"); await m.settle();
  assert.match(text(m.html()), /No call matches\./);
  assert.deepEqual(findCalls("zebra").length, 0);
});

test("the phone, incoming: Answer puts the call on and lists what Mira keeps; Later and Let Mira take it say what happens", async () => {
  const a = await open("phone");
  assert.match(text(a.m.html()), /Dana Kim, Tidewater Clinic, is calling\./);
  assert.match(text(a.m.html()), /Mira tells her she is an assistant before she takes a message\./);
  const h = await a.press("ph-answer");
  assert.match(text(h), /Dana Kim, Tidewater Clinic Call, 3 min/);
  assert.match(text(h), /This call is recorded, and the guest was told\./);
  assert.match(h, /aria-label="End call"/);
  assert.deepEqual(a.actions.at(-1), { type: "answer" });
  const b = await open("phone");
  assert.match(text(await b.press("ph-later")), /Later\. It goes to voicemail, and Mira texts Dana that you will call back\./);
  const c = await open("phone");
  assert.match(text(await c.press("ph-mira")), /Mira answered\. It told Dana it is an agent/);
  assert.deepEqual(c.actions.at(-1), { type: "agent-answer", agent: "mira" });
});

test("the phone, on a call: Mira keeps the promises, the price and the date as the call goes, and ending it lists them as tasks", async () => {
  const a = await open("phone", { start: ["oncall"], kind: { mode: "phone" } });
  a.data.step(); a.data.step(); await a.m.settle();
  assert.match(text(a.m.html()), /Mira keeps Promise Jordan sends the new contract by Monday\./);
  a.data.step(); a.data.step(); a.data.step(); a.data.step(); await a.m.settle();
  assert.match(text(a.m.html()), /Date Call again, Tuesday 10:00\./);
  const h = await a.press("leave");
  assert.match(text(h), /Call with Dana, 3 min\./);
  assert.match(text(h), /Jordan sends the new contract by Monday\. Promise\. Mira made it a task/);
  assert.doesNotMatch(h, /Listen again/);
});

test("the phone: recording can be turned off and the line says so", async () => {
  const a = await open("phone", { start: ["oncall"], kind: { mode: "phone" }, still: true });
  const h = await a.press("rec");
  assert.match(text(h), /This call is not recorded\./);
  assert.deepEqual(a.actions.at(-1), { type: "record", value: false });
});

test("the phone, outgoing and voicemail", async () => {
  const o = await open("phone", { start: ["outgoing"] });
  assert.match(text(o.m.html()), /You said “call Dana”/);
  assert.match(text(o.m.html()), /The one change is the exit: 30 days instead of 90\./);
  assert.match(text(await o.press("ph-dial")), /Calling Dana Kim\. End/);
  assert.match(text(await o.press("ph-not")), /Call/);
  const v = await open("phone", { start: ["voicemail"] });
  assert.match(text(v.m.html()), /Missed call from Dana Kim, Tidewater Clinic/);
  assert.match(text(await v.press("ph-listen")), /Playing/);
  assert.match(text(await v.press("ph-text")), /Mira is answering Dana by text\./);
  assert.deepEqual(v.actions.at(-1), { type: "text-back", agent: "mira" });
});

test("nothing from data becomes markup: a hostile name, caption and keep stay text", async () => {
  const evil = `<img src=x onerror=alert(1)><script>alert(2)</script>`;
  const data = sampleData(); data.kind({ mode: "huddle" }, true);
  const real = data.get, rw = data.watch;
  data.get = (async (q: string, i?: unknown) => real(q, i)) as typeof data.get;
  data.watch = ((q: string, i: unknown, on: (v: unknown) => void) => rw(q, i, (v) => { const c = v as ReturnType<typeof callAt>; on({ ...c, project: evil, captions: c.captions.map((l) => ({ ...l, text: evil })), keeps: [{ text: evil }], cast: c.cast.map((m) => ({ ...m, name: evil, role: evil })) }); })) as typeof data.watch;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined }, { view: "huddle" });
  await m.settle();
  assert.doesNotMatch(m.html(), /<img|<script/);
  assert.match(m.html(), /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test("two mounts share nothing, and a failed load says so in words", async () => {
  const a = await open("huddle", { still: true }), b = await open("huddle", { still: true });
  await a.press("mute");
  assert.match(a.m.html(), /aria-label="Unmute"/);
  assert.doesNotMatch(b.m.html(), /aria-label="Unmute"/);
  const data = sampleData();
  const real = data.get;
  data.get = (async () => { throw new Error("boom"); }) as typeof data.get;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined }, { view: "plan" });
  await m.settle();
  assert.match(text(m.html()), /This could not be loaded\. Nothing was changed\./);
  assert.doesNotMatch(m.html(), /boom/);
  assert.match(m.html(), /data-ha="reload">Try again</);
  data.get = real;
  await m.press("reload", {});
  await m.settle();
  assert.doesNotMatch(text(m.html()), /could not be loaded/);
});

test("the width sets the size of the faces, and no pill, dot or waveform class is in the markup", async () => {
  const { m } = await open("huddle", { still: true });
  m.setWidth(1000);
  assert.match(m.html(), /--ps:112px/);
  m.setWidth(500);
  assert.match(m.html(), /--ps:60px/);
  assert.doesNotMatch(m.html(), /class="[^"]*\b(dot|pill|badge|wave)\b/);
});

test("every start token of the prototype lands on its screen", async () => {
  for (const [view, tok, re] of [
    ["huddle", ["after"], /Three things changed/], ["huddle", ["bringin"], /role="menu"/], ["plan", ["empty"], /Nothing needs a call/], ["transcript", ["fix"], /everywhere in this call/],
    ["transcript", ["fixed"], /Kept: Tidewater/], ["transcript", ["rich"], /Dana Kim is matched/], ["calls", ["find"], /Matched what was decided/], ["phone", ["incoming"], /is calling/],
    ["phone", ["outgoing"], /You said/], ["phone", ["voicemail"], /Missed call/],
  ] as [string, string[], RegExp][]) {
    const { m } = await open(view, { start: tok });
    assert.match(view === "huddle" && tok[0] === "bringin" ? m.html() : text(m.html()), re, view + " " + tok.join());
  }
});

test("the stylesheet is scoped under .v2-huddle, uses the shared tokens and holds no colour of its own", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./huddle.css", import.meta.url), "utf8");
  const rules = css.split("}").map((r) => r.split("{")[0] ?? "").filter((sel) => sel.trim() && !sel.includes("@") && !sel.trim().startsWith("/*") && !/^\s*(from|to|[0-9.]+%)\s*,?\s*$/.test(sel));
  for (const sel of rules) for (const part of sel.split(",")) assert.ok(part.includes(".v2-huddle"), "unscoped selector: " + part.trim());
  const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.deepEqual(hex, []);
});

test("the band shows icons only: no visible word, a name in aria-label and title, at least 32 px to press", async () => {
  const { m } = await open("huddle", { still: true });
  const bar = /<div class="hd-bar"[\s\S]*$/.exec(m.html())?.[0] ?? "";
  const buttons = bar.match(/<button class="(?:hd-b|hd-w)[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.equal(buttons.length, 4);
  for (const b of buttons) {
    assert.equal(text(b.replace(/<svg[\s\S]*?<\/svg>/g, "")), "", "visible text in " + b.slice(0, 60));
    assert.match(b, /aria-label="[^"]+"/);
    assert.match(b, /title="[^"]+"/);
  }
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./huddle.css", import.meta.url), "utf8");
  assert.match(css, /\.hd-bar \.hd-b,\.v2-huddle \.hd-bar \.hd-w\{min-width:42px;min-height:42px/);
});

test("recording consent is never set by the surface: no action carries consent, announced or confirmedBy", async () => {
  const a = await open("phone", { start: ["oncall"], kind: { mode: "phone" }, still: true });
  await a.press("rec");
  await a.press("rec");
  const all = JSON.stringify(a.data.log) + JSON.stringify(a.actions);
  assert.doesNotMatch(all, /consent|announced|confirmedBy/i);
  const { readFileSync } = await import("node:fs");
  const live = readFileSync(new URL("./live.ts", import.meta.url), "utf8");
  assert.doesNotMatch(live.replace(/\/\/.*$/gm, ""), /consent\s*:|announced\s*:|confirmedBy/);
});

test("the registry's exports: `sample` answers every name it asks, and `maps` maps each name to one capability", async () => {
  const { sample } = await import("./sample.ts");
  const { maps } = await import("./live.ts");
  for (const n of ["huddle.call", "voices.list", "phone.get", "calls.find", "transcript.get", "phone.answer", "phone.later", "phone.cancel", "phone.record"]) assert.ok(n in sample, "sample has " + n);
  for (const n of ["huddle.call", "voices.list", "phone.get", "calls.find", "transcript.get"]) assert.ok(maps.get?.[n]?.cap, "maps.get has " + n);
  for (const n of ["phone.answer", "phone.later", "phone.cancel", "phone.record"]) assert.ok(maps.act?.[n]?.cap, "maps.act has " + n);
  for (const m of [...Object.values(maps.get ?? {}), ...Object.values(maps.act ?? {})]) assert.match(m.cap, /^[a-z_]+(\.[a-z_]+)+$/);
});


test("why nobody hears you is one line on the call, and the call's buttons stay", async () => {
  const { m } = await open("huddle", { still: true });
  m.state.note = "Agents can hear you once there is a voice key.";
  const h = m.html();
  assert.match(text(h), /once there is a voice key/);
  assert.match(h, /aria-label="Leave"/);
});
