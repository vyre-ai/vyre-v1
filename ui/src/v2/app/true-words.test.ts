// A real Space: the app screens say no builder, uptime, count or message that no capability told them. Live maps, a fake client that answers.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { maps } from "./live.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { text } from "./testkit.ts";

const open = async (view: string, answers: Record<string, unknown>, id?: string, start: string[] = []) => {
  const client = { call: async (cap: string) => { if (cap in answers) return answers[cap]; throw new Error("no " + cap); } };
  const data = createLiveProvider(client, maps, createTestClock());
  const m = createModel({ data, now: () => Date.now(), onAction: () => undefined, onOpen: () => undefined, changed: () => undefined }, { view, ...(id ? { id } : {}), start });
  await m.settle();
  return m;
};
const SITE = { siteId: "s1", name: "Docs", kind: "site", owner: "usr_1", productionUrl: "https://docs.example", state: "ready", live: true, updatedAt: 1_700_000_000_000 };

test("the gallery and a card of a site name no builder they do not know, and no deploy log", async () => {
  const m = await open("gallery", { "sites.list": { sites: [SITE] } });
  assert.doesNotMatch(text(m.html()), /Built by|usr_1|An agent/);
  await m.press("gopen", { id: "s1" });
  assert.doesNotMatch(text(m.html()), /Built by|three deploys/);
});

test("a site page says no uptime, version, deploy count, variable count, visits or preview", async () => {
  const m = await open("site", { "sites.get": { site: SITE } }, "s1");
  const t = text(m.html());
  assert.match(t, /docs\.example is live\./);
  assert.doesNotMatch(t, /up for|version|deploys|variables|secrets|preview|usr_1|An agent/i, t);
});

test("a failed build says so and offers no fix that does nothing", async () => {
  const m = await open("site", { "sites.get": { site: { ...SITE, state: "failed", live: undefined } } }, "s1");
  const t = text(m.html());
  assert.match(t, /The last build did not finish\./);
  assert.doesNotMatch(t, /add the page|2 min|older version|is live|unchanged/, t);
});

test("an app page does not say who can open it", async () => {
  const m = await open("site", { "sites.get": { site: { ...SITE, kind: "app" } } }, "s1");
  assert.doesNotMatch(text(m.html()), /can open it/);
});

test("logs that could not be read are not said to be empty", async () => {
  const m = await open("site", { "sites.get": { site: SITE } }, "s1");
  await m.press("xsvopen", { k: "logs" });
  await m.press("xlogq", {});
  assert.match(text(m.html()), /The logs could not be read\./);
  assert.doesNotMatch(text(m.html()), /Nothing like that/);
});

const lead = (id: string, step: string, more: Record<string, unknown> = {}) => ({ id, fields: { clinic: "Real Clinic " + id, person: "A Person", role: "Owner", city: "Austin", step, ...more }, updatedAt: 60_000 });
const ROWS = { "records.query": { rows: [lead("r1", "Replied"), lead("r2", "Not now"), lead("r3", "Emailed", { lastTouch: Date.now() - 3 * 86_400_000 })] }, "records.update": {} };

test("the leads app shows only the tabs it can read and no Live, sent count, next send or spring date", async () => {
  const m = await open("app", ROWS, "a1");
  const t = text(m.html());
  assert.doesNotMatch(t, /Deals|Flow|Calendar|Replies|Numbers|Live\.|sent today|Next send|spring|Write again|Asked not|Not yet/, t);
  assert.match(t, /Oldest: 3 days/);
});

test("a lead opened shows no email state, version, seats, quote or date that the record does not hold", async () => {
  const m = await open("app", ROWS, "a1");
  await m.press("card", { id: "r2" });
  const t = text(m.html());
  assert.doesNotMatch(t, /Verified|Subject A|0 seats|try again in March|writes again|2 Mar|Not yet|Write again now/, t);
});

test("moving a lead to Booked invents no call time, no calendar entry and no Undo that undoes nothing", async () => {
  const m = await open("app", ROWS, "a1");
  await m.press("card", { id: "r1" });
  await m.press("mv", { to: "booked" });
  const t = text(m.html());
  assert.doesNotMatch(t, /Dec, \d\d:\d\d|In your calendar|Undo|call time is in/, t);
});

test("a change asked of a live site that was not sent says so", async () => {
  const m = await open("site", { "sites.get": { site: SITE } }, "s1");
  m.say("make the heading bigger");
  await m.settle();
  assert.match(text(m.html()), /That could not be sent\. Nothing was changed\./);
});

test("a lead that could not be moved goes back and says so", async () => {
  const m = await open("app", { "records.query": ROWS["records.query"] }, "a1");
  await m.press("card", { id: "r1" });
  await m.press("mv", { to: "booked" });
  const t = text(m.html());
  assert.match(t, /It could not be moved\. Nothing was changed\./);
  assert.doesNotMatch(t, /Moved Real Clinic r1/, t);
});
