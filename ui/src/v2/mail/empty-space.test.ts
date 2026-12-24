// A real Space with nothing in it: the live maps, a fake client that answers empty, and no name or number of the sample on the screen.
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

test("an empty Space says only what is true: nothing needs you, no counts of what an agent answered or filed, no sample name, in all four views", async () => {
  const f = emptySpace({ "inbox.list_by_contact": { rows: [] }, "calendar.list_events": { events: [] } });
  const clock = createTestClock();
  const data = createLiveProvider(f.client, maps, clock);
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, now: () => clock.now(), later: () => undefined }, { view: "mail", start: [] });
  await m.settle();
  for (const v of ["mail", "texts", "day", "wait"]) {
    m.setView(v);
    await m.settle();
    const t = text(m.html());
    assert.doesNotMatch(t, NAMES, v + ": " + t);
    assert.doesNotMatch(t, /answered 0|filed 0|0 arrived/, v + ": no count of what the product cannot count");
  }
  m.setView("mail");
  await m.settle();
  assert.match(text(m.html()), /Nothing needs you\./);
});

test("a row in a real Space names no agent it does not know: the screen says Your agent", async () => {
  const row = { id: "r1", displayName: "A Customer", address: "c@x.example", lastPreview: "Hello", draftReady: true, mailboxIds: ["mb1"], lastMessageAt: 1 };
  const f = emptySpace({ "inbox.list_by_contact": { rows: [row] }, "calendar.list_events": { events: [] } });
  const clock = createTestClock();
  const data = createLiveProvider(f.client, maps, clock);
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, now: () => clock.now(), later: () => undefined }, { view: "mail", start: [] });
  await m.settle();
  await m.press("topen", { id: "r1" });
  const t = text(m.html());
  assert.match(t, /1 needs you\./);
  assert.match(t, /Your agent drafted this reply/);
  assert.doesNotMatch(t, NAMES);
});
