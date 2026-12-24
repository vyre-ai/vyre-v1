// The app view: Deals with gates, Flow, Calendar, and the views row.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { findLogs, sampleData } from "./sample.ts";
import type { Site } from "./queries.ts";
import { open, text } from "./testkit.ts";

test("Deals: four columns with their gates in one line each, and the money in a line", async () => {
  const { m } = await open("app", { start: ["deals"] });
  const t = text(m.html());
  assert.match(t, /8 deals \$\d[\d,]* a month won \$\d[\d,]* a month in play/);
  assert.match(t, /Demo done 2? ?\d* No gate|Demo done \d+ No gate/);
  assert.match(t, /Won \d+ 4 needed/);
  assert.equal((m.html().match(/class="pb-k dk/g) ?? []).length, 8);
  assert.match(t, /2 of 3 ready for Closing|3 of 3 ready for Closing|\d of \d ready for/);
});

test("Deals: a column's name opens its gate as one sentence whose words can be dropped, and the readiness follows", async () => {
  const { m, press } = await open("app", { start: ["gs=proposal"] });
  assert.match(text(m.html()), /To enter Proposal, a deal needs a plan, the seats and the proposal file\. Anyone may move past it with a reason\./);
  const before = text(m.html());
  await press("xreq", { col: "proposal", k: "file" });
  assert.match(m.html(), /class="pw off"[^>]*data-k="file"/);
  assert.notEqual(text(m.html()), before);
  await press("xgs", { col: "won" });
  assert.match(text(m.html()), /This gate is strict, so nobody can skip it\./);
});

test("Deals: a deal whose gate is met moves at once with one line and Undo; Undo puts it back", async () => {
  const { m, press, data, actions } = await open("app", { start: ["deals"] });
  await press("dmove", { id: "lantern" });
  assert.match(text(m.html()), /Lantern Hill Dental moved to Proposal\./);
  assert.equal(m.board.data!.deals.find((d) => d.id === "lantern")!.col, "proposal");
  assert.equal(data.log.at(-1)?.a, "outreach.deal");
  assert.deepEqual(actions.at(-1)?.["how"], "gate");
  await press("xdundo", { i: "0" });
  assert.equal(m.board.data!.deals.find((d) => d.id === "lantern")!.col, "demo");
  assert.doesNotMatch(text(m.html()), /Lantern Hill Dental moved to Proposal/);
});

test("Deals: a deal whose gate is not met does not move; the gate opens in place with one row per requirement", async () => {
  const { m, press } = await open("app", { start: ["deals"] });
  await press("dmove", { id: "tidewater" });
  assert.equal(m.board.data!.deals.find((d) => d.id === "tidewater")!.col, "closing");
  const t = text(m.html());
  assert.match(t, /To enter Won, Tidewater Clinic needs:/);
  assert.match(t, /Amount paid.*Otto can fill this from Stripe/);
  assert.match(t, /This gate is strict\. It cannot be skipped\./);
  assert.doesNotMatch(m.html(), /data-act="xany"/, "a strict gate offers no way past");
});

test("Deals: Let Otto do all of it fills what an agent can and the deal moves to Won by itself", async () => {
  const { m, press } = await open("app", { start: ["gate=tidewater"] });
  await press("xall", { id: "tidewater" });
  assert.equal(m.board.data!.deals.find((d) => d.id === "tidewater")!.col, "won");
  assert.match(text(m.html()), /Tidewater Clinic moved to Won\. Otto matched the invoice in Stripe\./);
});

test("Deals: Move anyway on a gate that is not strict asks for one line of reason and writes it above the board", async () => {
  const { m, press, actions } = await open("app", { start: ["deals", "gate=coastline"] });
  await press("xany", { id: "coastline" });
  m.board; // the reason is typed into the field
  m.type("why", "Jordan saw the signed copy");
  await press("xanyok", { id: "coastline" });
  assert.match(text(m.html()), /Moved past the gate by Jordan: Jordan saw the signed copy/);
  assert.equal(m.board.data!.deals.find((d) => d.id === "coastline")!.col, "closing");
  assert.equal(actions.at(-1)?.["how"], "anyway");
});

test("Flow: the campaign as an outline with a rate on every line, and a step lists the leads that were there", async () => {
  const { m, press } = await open("app", { start: ["flow"] });
  let t = text(m.html());
  assert.match(t, /221 are waiting for a reply\. One step waits for you: Email 2, version 3\./);
  assert.match(t, /Found 1,240/);
  assert.match(t, /Email 1 sent.*Replied/);
  await press("xnode", { n: "replied" });
  t = text(m.html());
  assert.match(t, /19 have been here\./);
  assert.ok((m.html().match(/class="fr"/g) ?? []).length === 7);
  await press("xnode", { n: "e2" });
  assert.match(text(m.html()), /Version 3 waits for your OK/);
});

test("Flow: a line reads as a rule whose words change it, and the change is sent and said", async () => {
  const { m, press, actions, data } = await open("app", { start: ["edge=noreply-e2"] });
  assert.match(text(m.html()), /If there is no reply after 3 days and the address did not bounce, send Email 2\./);
  await press("xfw", { k: "w1" });
  await press("xfc", { v: "4 days" });
  const t = text(m.html());
  assert.match(t, /no reply after 4 days/);
  assert.match(t, /Mira changed the rule to 4 days\. It applies from the next send\./);
  assert.match(t, /No reply after 4 days/);
  assert.deepEqual(data.log.at(-1)?.a, "outreach.flow");
  assert.equal(actions.at(-1)?.["type"], "change");
});

test("Calendar: two weeks, the booked calls from the leads, the sends, and a press says what a mark is", async () => {
  const { m, press } = await open("app", { start: ["calendar"] });
  const t = text(m.html());
  assert.match(t, /This week/);
  assert.match(t, /Next week/);
  assert.match(t, /34 sent/);
  assert.match(t, /Send, version 3 Waits for your OK/);
  assert.match(t, /Coastline Dental/);
  await press("xcal", { key: "send-16" });
  assert.match(text(m.html()), /Version 3 goes to 120 dental clinics on Tue 16 Dec at 10:00\. It waits for your OK\./);
});

test("Calendar: a call opens its lead card, and Deals' Open the lead opens it too", async () => {
  const { m, press } = await open("app", { start: ["calendar"] });
  const id = m.board.data!.leads.find((l) => l.step === "Booked" && l.slot)!.id;
  await press("xcal", { id });
  assert.equal(m.board.tab, "pipeline");
  assert.equal(m.board.card, id);
  const b = await open("app", { start: ["gate=coastline"] });
  await b.press("xlead", { id: "coastline" });
  assert.match(text(b.m.html()), /Coastline Dental Ravi Shah/);
});

test("the views row has seven views with a hairline before Leads; a deal's text stays text", async () => {
  const { m } = await open("app");
  assert.equal((m.html().match(/class="ap-tab( on)?"/g) ?? []).length, 7);
  assert.match(m.html(), /<i class="ap-vs"><\/i><button class="ap-tab[^"]*" role="tab" aria-selected="false" data-act="tab" data-k="leads"/);
  const evil = `<img src=x onerror=alert(1)>`;
  const data = sampleData(); const real = data.get;
  data.get = (async (q: string, i?: unknown) => { const r = (await real(q, i)) as { deals?: { clinic: string; person: string }[]; flow?: { nodes: { name: string }[] } }; if (q === "outreach.get") { r.deals?.forEach((d) => { d.clinic = evil; d.person = evil; }); r.flow?.nodes.forEach((n) => { n.name = evil; }); } return r; }) as typeof data.get;
  for (const tab of ["deals", "flow"]) { const o = await open("app", { start: [tab], data }); assert.doesNotMatch(o.m.html(), /<img/, tab); }
});
