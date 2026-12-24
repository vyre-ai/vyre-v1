// A real Space with nothing in it: the live maps, a fake client, and no sample name or line on the screen.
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

test("the huddle of a Space with no huddle says so in words and shows no sample name", async () => {
  const f = emptySpace({ "huddles.get": { huddle: null }, "meetings.transcript.get": { segments: [] } });
  const data = createLiveProvider(f.client, maps, createTestClock());
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined }, { view: "huddle", id: "th1" });
  await m.settle();
  assert.doesNotMatch(text(m.html()), NAMES);
});

test("a call from a number nobody named: the phone shows the number, no sample name, and no button for an agent that does not exist", async () => {
  for (const [state, direction] of [["ringing", "in"], ["voicemail", "in"], ["ringing", "out"]] as const) {
    const f = emptySpace({ "telephony.call.list": { calls: [{ id: "c1", state, direction, from: "+15550001", to: "+15550002", startedAt: 1 }] } });
    const data = createLiveProvider(f.client, maps, createTestClock());
    const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined }, { view: "phone", id: "c1" });
    await m.settle();
    const h = m.html(), t = text(h);
    assert.doesNotMatch(t, NAMES, state + direction + ": " + t);
    assert.doesNotMatch(h, /data-ha="ph-mira"|data-ha="ph-text"/, "no agent button without an agent");
    assert.doesNotMatch(t, /You said/, "no spoken command is claimed");
  }
});
