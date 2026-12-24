// The app view: Pipeline, Leads, Replies and Numbers.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { findLogs, sampleData } from "./sample.ts";
import type { Site } from "./queries.ts";
import { open, text } from "./testkit.ts";

/* ---------- the app view: Pipeline, Leads, Replies, Numbers ---------- */

test("Pipeline: the flow line, five stages with the counts of how far each got, slim Emailed and Not now, and one card that waits for you first", async () => {
  const { m } = await open("app");
  const h = m.html(), t = text(h);
  assert.match(t, /240 emailed 7\.9% 19 replied 32% 6 interested 50% 3 booked/);
  assert.match(t, /Emailed 221 Replied 19 Interested 6 Booked 3 Not now 6/);
  assert.match(t, /Showing the 7 still to answer/);
  assert.match(t, /Showing the 3 not yet booked/);
  assert.match(t, /Not counted: 1 call held, now a deal/);
  assert.match(h, /class="pb-c slim[^"]*" data-col="emailed"/);
  assert.match(t, /1 waits for you/);
  const first = /class="pb-k wait"[^>]*>[\s\S]*?class="nm">([^<]+)</.exec(h)?.[1];
  assert.equal(first, "Marlow Bay Dental");
  assert.match(t, /Waiting for you: the price for 40 seats/);
});

test("Pipeline: widening a slim column lists its cards, narrowing puts the summary back", async () => {
  const { m, press } = await open("app");
  assert.match(text(m.html()), /waiting for a reply 14 sent today Next send Tue 16 Dec, 10:00/);
  await press("widen", { col: "emailed" });
  assert.doesNotMatch(m.html(), /class="pb-c slim[^"]*" data-col="emailed"/);
  assert.ok((m.html().match(/class="pb-k"/g) ?? []).length > 100);
  await press("narrow", { col: "emailed" });
  assert.match(m.html(), /class="pb-c slim[^"]*" data-col="emailed"/);
});

test("a flow number focuses the stages that reached it and a second press clears it", async () => {
  const { m, press } = await open("app");
  await press("focus", { k: "interested" });
  assert.match(m.html(), /class="pb-c[^"]*\bdim\b[^"]*" data-col="emailed"/);
  assert.doesNotMatch(m.html(), /class="pb-c[^"]*\bdim\b[^"]*" data-col="booked"/);
  await press("focus", { k: "interested" });
  assert.doesNotMatch(m.html(), /pb-c dim/);
});

test("a card opens in place with the thread, the draft, facts and next steps; moving it writes one line with Undo and tells Records", async () => {
  const { m, press, data, actions } = await open("app", { start: ["card=lantern"] });
  let t = text(m.html());
  assert.match(t, /Lantern Hill Dental Maya Ortega, Practice manager/);
  assert.match(t, /Sounds useful\. What does it cost for 12 seats/);
  assert.match(t, /Stage Interested/);
  assert.match(t, /Book a call or Not now\./);
  await press("mv", { to: "booked" });
  t = text(m.html());
  assert.match(t, /Moved Lantern Hill Dental to Booked\./);
  assert.match(t, /Stage Booked/);
  assert.deepEqual(data.log.at(-1)?.a, "outreach.move");
  assert.equal(actions.at(-1)?.["to"], "booked");
  await press("undomove");
  t = text(m.html());
  assert.match(t, /Stage Interested/);
  assert.doesNotMatch(t, /Moved Lantern Hill Dental to Booked/);
  assert.equal(data.log.at(-1)?.a, "outreach.undo");
  await press("cdclose");
  assert.doesNotMatch(m.html(), /cd-sc/);
});

test("a move the server refuses is put back and no line is left", async () => {
  const data = sampleData();
  const real = data.act;
  data.act = (async (a: string, i?: unknown) => (a === "outreach.move" ? { ok: false } : real(a, i))) as typeof data.act;
  const { m, press } = await open("app", { start: ["card=lantern"], data });
  await press("mv", { to: "booked" });
  assert.match(text(m.html()), /Stage Interested/);
  assert.doesNotMatch(text(m.html()), /Moved Lantern Hill Dental/);
});

test("Replies: 19 replies, one waits for you and is selected, Otto's draft is shown, Send marks it answered and tells the server through the gate", async () => {
  const { m, press, data } = await open("app", { start: ["replies"] });
  let t = text(m.html());
  assert.match(t, /19 replies 1 waiting for you/);
  assert.match(t, /Marlow Bay Dental/);
  assert.match(t, /Otto.s draft, read and checked/);
  assert.match(t, /This one asks about price, so it waits for you\./);
  await press("send", { id: m.board.rsel });
  t = text(m.html());
  assert.match(t, /Nothing waiting for you/);
  assert.match(t, /Jordan, from Instantly Sent/);
  assert.equal(data.log.at(-1)?.a, "outreach.send");
});

test("Replies: a held answer is shown as held and the lead still waits; a refused one says nothing went out", async () => {
  for (const [status, re] of [["held", /Held for approval\. Nothing was sent\. It waits\./], ["suppressed", /Not sent\. Omar is on the list\. Nothing went out\./]] as const) {
    const data = sampleData();
    const real = data.act;
    data.act = (async (a: string, i?: unknown) => (a === "outreach.send" ? { status, note: status === "held" ? "It waits." : "Omar is on the list." } : real(a, i))) as typeof data.act;
    const { m, press } = await open("app", { start: ["replies"], data });
    await press("send", { id: m.board.rsel });
    const t = text(m.html());
    assert.match(t, re);
    assert.doesNotMatch(t, /Jordan, from Instantly/);
  }
});

test("Replies: a reply that asks to be removed moves its lead to Not now when it is sent, with an Undo", async () => {
  const data = sampleData();
  const real = data.get;
  data.get = (async (q: string, i?: unknown) => { const r = (await real(q, i)) as { replies?: { kind: string; dnc?: boolean; id: string }[] }; if (q === "outreach.get") { const x = r.replies?.find((y) => y.kind === "replied"); if (x) x.dnc = true; } return r; }) as typeof data.get;
  const { m, press } = await open("app", { start: ["replies"], data });
  const dnc = m.board.data!.replies.find((r) => r.dnc && m.board.data!.leads.find((l) => l.id === r.id)?.step === "Replied");
  assert.ok(dnc);
  await press("send", { id: dnc!.id });
  assert.equal(m.board.data!.leads.find((l) => l.id === dnc!.id)?.step, "Not now");
  assert.match(m.board.undo?.text ?? "", /^Sent\. Moved .* to Not now\.$/);
});

test("Leads: the shared table is given 318 rows, the right columns and the sort; its sort and open come back as state", async () => {
  const { m, press, opened } = await open("app", { start: ["leads"] });
  assert.match(m.html(), /data-table-host/);
  let o = m.tableOptions();
  assert.equal(o.rows.length, 318);
  assert.deepEqual(o.columns.map((c) => c.key), ["clinic", "person", "role", "city", "email", "step", "touch"]);
  assert.deepEqual(o.sort, { key: "touch", dir: 1 });
  assert.match(text(m.html()), /Sorted by Last touch, newest first/);
  o.onSort!({ key: "clinic", dir: -1 });
  assert.match(text(m.html()), /Sorted by Clinic, Z to A/);
  o.onSort!(null);
  assert.match(text(m.html()), /Not sorted/);
  const fmt = o.columns.find((c) => c.key === "touch")!.format!;
  assert.equal(fmt(null, { id: "x" }), "Not yet");
  assert.equal(fmt(90, { id: "x" }), "2 h");
  await press("fmenu");
  await press("ftog", { g: "email", v: "Risky" });
  o = m.tableOptions();
  assert.ok(o.rows.length < 318 && o.rows.length > 0);
  assert.match(text(m.html()), /\d+ of 318/);
  await press("fclear");
  assert.equal(m.tableOptions().rows.length, 318);
  o.onOpen!({ id: m.board.data!.leads[0]!.id });
  assert.match(m.html(), /class="cd-sc"/);
  await press("rec");
  assert.deepEqual([opened.at(-1)?.kind, opened.at(-1)?.id], ["data", "leads"], "the list opens as a table: there is no Records place");
});

test("Numbers: three charts, each note is numbered and pressing a number marks it", async () => {
  const { m, press } = await open("app", { start: ["numbers"] });
  const t = text(m.html());
  assert.match(t, /Emails sent a day 240 in 12 days/);
  assert.match(t, /Reply rate by email Subject A.*7\.1%/);
  assert.match(t, /Reply rate by kind of clinic/);
  assert.match(t, /9%.*Dental clinics/);
  await press("mk", { c: "bars", k: "2" });
  assert.match(m.html(), /class="mk on"/);
});

test("the app view's start tokens each land on their screen", async () => {
  for (const [start, re] of [[["pipeline"], /Showing the 7 still to answer/], [["leads"], /Sorted by/], [["replies"], /19 replies/], [["numbers"], /Emails sent a day/], [["thread"], /Otto.s draft/], [["card=tidewater"], /Call held/], [["emailed"], /class="pb-k"/], [["moved"], /Moved .* to Not now/], [["sort=clinic"], /Sorted by Clinic/], [["filter"], /class="ap-pop"/]] as [string[], RegExp][]) {
    const { m } = await open("app", { start });
    assert.match(re.source.includes("class=") ? m.html() : text(m.html()), re, start.join());
  }
});

test("app view text from data stays text, and two mounts share nothing", async () => {
  const evil = `<img src=x onerror=alert(1)><script>alert(2)</script>`;
  const data = sampleData();
  const real = data.get;
  data.get = (async (q: string, i?: unknown) => { const r = (await real(q, i)) as { leads?: { clinic: string; person: string }[]; replies?: { m: string; d: string; name: string }[] }; if (q === "outreach.get" && r.leads) { r.leads.forEach((l) => { l.clinic = evil; l.person = evil; }); r.replies?.forEach((x) => { x.m = evil; x.d = evil; x.name = evil; }); } return r; }) as typeof data.get;
  for (const tab of ["pipeline", "leads", "replies"]) { const { m } = await open("app", { start: [tab, "thread"].slice(0, tab === "replies" ? 2 : 1), data }); assert.doesNotMatch(m.html(), /<img|<script/, tab); }
  const a = await open("app", { start: ["card=lantern"] }), b = await open("app", { start: ["card=lantern"] });
  await a.press("mv", { to: "booked" });
  assert.match(text(b.m.html()), /Stage Interested/);
});
