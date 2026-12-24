// The huddle on the shared live provider with a fake client: the lines, End call, and what is honestly not available.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { sampleData } from "./sample.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { open, text } from "./testkit.ts";

function fake(answers: Record<string, unknown>): { calls: { cap: string; input: unknown }[]; client: { call(cap: string, input: unknown): Promise<unknown> } } {
  const calls: { cap: string; input: unknown }[] = [];
  return { calls, client: { call: async (cap, input) => { calls.push({ cap, input }); if (!(cap in answers)) throw new Error("no " + cap); return answers[cap]; } } };
}

test("the lines of a call come from its transcript capability, by the meeting's id", async () => {
  const { maps } = await import("./live.ts");
  const f = fake({ "meetings.transcript.get": { segments: [{ speaker: "Dana", text: "Forty seats.", startSec: 4 }, { speaker: "Jordan", text: "Tuesday works.", startSec: 9 }] } });
  const data = createLiveProvider(f.client, maps, createTestClock());
  assert.deepEqual(await data.get("huddle.lines", { id: "mt1" }), [{ who: "Dana", text: "Forty seats." }, { who: "Jordan", text: "Tuesday works." }]);
  assert.deepEqual(f.calls.at(-1), { cap: "meetings.transcript.get", input: { meetingId: "mt1" } });
});

test("the model shows the lines as the captions, newest last, and the call's own captions when there are none", async () => {
  const data = sampleData(); data.kind({ mode: "huddle" }, true);
  const rw = data.watch;
  data.watch = ((q: string, i: unknown, on: (v: unknown) => void) => (q === "huddle.lines" ? (on([{ who: "Dana", text: "One." }, { who: "Jordan", text: "Two." }, { who: "Dana", text: "Three." }, { who: "Jordan", text: "Four." }]), () => undefined) : rw(q, i, on))) as typeof data.watch;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined }, { view: "huddle" });
  await m.settle();
  const t = text(m.html());
  assert.match(t, /Jordan: Four\./);
  assert.doesNotMatch(t, /One\./);
  assert.doesNotMatch(t, /Mira: Ten is still within reach/);
});

test("End call on the phone hangs up the call; what has no capability yet is a gap, not pretended", async () => {
  const { maps } = await import("./live.ts");
  const f = fake({ "telephony.hangup": { call: {} }, "telephony.answer": { call: {} } });
  const data = createLiveProvider(f.client, maps, createTestClock());
  await data.act("phone.cancel", { id: "calls", callId: "c42" });
  assert.deepEqual(f.calls.at(-1), { cap: "telephony.hangup", input: { callId: "c42" } });
  await assert.rejects(data.act("huddle.undo", { id: "calls", change: "goal", on: true }), /not available/);
  assert.deepEqual(data.gaps().map((g) => g.name), ["huddle.undo"]);
});

test("Leave on a phone call asks to hang it up (phone.cancel) and on a huddle asks huddle.leave", async () => {
  const p = await open("phone", { start: ["oncall"], kind: { mode: "phone" }, still: true });
  await p.press("leave");
  assert.equal(p.data.log.at(-1)?.a, "phone.cancel");
  const h = await open("huddle", { still: true });
  await h.press("leave");
  assert.equal(h.data.log.at(-1)?.a, "huddle.leave");
});

test("Mute, Leave and Bring in on a huddle are huddles.mute, huddles.leave and huddles.bring, by the huddle's id, and an outside guest is never reached from here", async () => {
  const { maps } = await import("./live.ts");
  const f = fake({ "huddles.mute": {}, "huddles.leave": {}, "huddles.bring": {} });
  const data = createLiveProvider(f.client, maps, createTestClock());
  await data.act("huddle.mute", { id: "h1", value: true });
  assert.deepEqual(f.calls.at(-1), { cap: "huddles.mute", input: { huddleId: "h1", on: true } });
  await data.act("huddle.mute", { id: "h1", value: false });
  assert.deepEqual(f.calls.at(-1), { cap: "huddles.mute", input: { huddleId: "h1", on: false } });
  await data.act("huddle.bring", { id: "h1", who: "priya" });
  assert.deepEqual(f.calls.at(-1), { cap: "huddles.bring", input: { huddleId: "h1", via: "member", member: "priya" } });
  await data.act("huddle.bring", { id: "h1", who: "zoom", link: "https://zoom.example/j/1" });
  assert.deepEqual(f.calls.at(-1), { cap: "huddles.bring", input: { huddleId: "h1", via: "link", contact: "https://zoom.example/j/1" } });
  await data.act("huddle.leave", { id: "h1" });
  assert.deepEqual(f.calls.at(-1), { cap: "huddles.leave", input: { huddleId: "h1" } });
  assert.equal(f.calls.every((c) => c.cap.startsWith("huddles.")), true, "no ring, SMS or mail is sent from the surface");
});

test("only the huddle opens a voice session, and it ends what it opens (talk.session_end): mail and the app never do", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  for (const dir of ["../mail", "../app"]) {
    for (const f of readdirSync(new URL(dir + "/", import.meta.url)).filter((x) => x.endsWith(".ts") && !x.endsWith(".test.ts") && !x.endsWith("queries.ts"))) {
      const src = readFileSync(new URL(`${dir}/${f}`, import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
      assert.doesNotMatch(src, /talk\.session/, `${dir}/${f}`);
    }
  }
  const { maps } = await import("./live.ts");
  const f = fake({ "talk.session": { sessionId: "s1" }, "talk.session_end": {} });
  const data = createLiveProvider(f.client, maps, createTestClock());
  await data.act("huddle.listen", undefined);
  await data.act("huddle.listened", { sessionId: "s1" });
  assert.deepEqual(f.calls, [{ cap: "talk.session", input: {} }, { cap: "talk.session_end", input: { sessionId: "s1" } }]);
});

// @reads /ui/src/v2/shell/shell.css /ui/src/v2/shell/footer.css
test("the shell's window keeps the corner of the chat's head that holds the Huddle button", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const sheet of ["../shell/shell.css", "../shell/footer.css"])
    assert.doesNotMatch(await readFile(new URL(sheet, import.meta.url), "utf8"), /\.rm-right[^{}]*\{display:none\}/, sheet);
});
