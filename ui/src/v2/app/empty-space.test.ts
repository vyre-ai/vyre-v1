// A real Space with nothing in it: the live maps, a fake client, and no sample name, count or conversation on the screen.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { maps } from "./live.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { text } from "./testkit.ts";

function emptySpace(answers: Record<string, unknown>) {
  const calls: { cap: string; input: unknown }[] = [];
  const client = { call: async (cap: string, input: unknown) => { calls.push({ cap, input }); if (cap in answers) return answers[cap]; throw new Error("no " + cap); } };
  return { calls, client };
}

const NAMES = /\b(Mira|Otto|Sage|Rook|Jordan|Priya|Northwind|Dana|Tidewater|Lantern|Coastline|Maya|Omar)\b/;
const open = async (view: string, answers: Record<string, unknown>, id?: string, start: string[] = []) => {
  const data = createLiveProvider(emptySpace(answers).client, maps, createTestClock());
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined }, { view, ...(id ? { id } : {}), start });
  await m.settle();
  return m;
};

test("an empty Space: the gallery, a site and the app view show no sample name and no invented line", async () => {
  const g = await open("gallery", { "sites.list": { sites: [] } });
  assert.doesNotMatch(text(g.html()), NAMES);
  const s = await open("site", { "sites.get": { site: { siteId: "s1", name: "Docs", kind: "site", owner: "usr_1", productionUrl: "https://docs.example", state: "ready", updatedAt: 1 } } }, "s1");
  const st = text(s.html());
  assert.doesNotMatch(st, NAMES, st);
  assert.doesNotMatch(st, /for Northwind/);
  for (const tab of ["pipeline", "deals", "flow", "calendar", "leads", "replies", "numbers"]) {
    const a = await open("app", { "records.query": { rows: [] } }, "outreach", [tab]);
    assert.doesNotMatch(text(a.html()), NAMES, tab);
  }
});

test("a real lead opened on the pipeline shows its facts and no conversation, draft or agent line that was never read", async () => {
  const row = { id: "r1", fields: { clinic: "Real Clinic", person: "A Person", role: "Owner", city: "Austin", step: "Replied", lastTouch: 1, email: "Verified", seats: 5 }, updatedAt: 60_000 };
  const a = await open("app", { "records.query": { rows: [row] } }, "outreach", ["card=real"]);
  const h = a.html(), t = text(h);
  assert.match(t, /Real Clinic/);
  assert.doesNotMatch(t, NAMES, t);
  assert.doesNotMatch(t, /I am .*an AI agent|booking link|Moved by/);
});

test("a Space with no apps says so in the gallery, not a blank page", async () => {
  const g = await open("gallery", { "sites.list": { sites: [] } });
  assert.match(text(g.html()), /No apps yet/);
  assert.match(g.html(), /<h1 class="sp-h">No apps yet\.<\/h1><p class="sp-s">Apps your agents build show here\.<\/p>/, "a short heading with the help under it, like the other empty pages");
});
