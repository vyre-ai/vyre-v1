// Phone numbers in Settings: what a person sees, and that buying and giving up each take a second press.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { maps } from "./live.ts";
import { makeNumbers, hoursWrong } from "./numbers.ts";

const NUMBER = { id: "num_1", e164: "+14155550100", title: "Sales line", assigneeKind: "person", assigneeId: "p1", capabilities: ["voice"], route: { ring: [], ringSeconds: 20, voicemail: true, voicemailTranscript: false }, hours: { zone: "UTC", weekly: [], outsideHours: "voicemail" }, recording: "off", a2p: "none", state: "active" };
const tick = () => new Promise((r) => setTimeout(r, 0));

function part(list: unknown) {
  const acts: { cap: string; input: Record<string, unknown> }[] = [];
  const n = makeNumbers({
    ask: async (cap: string) => (cap === "telephony.number.list" ? list : cap === "access.principals.list" ? { principals: [{ id: "p1", name: "Dana" }] } : {}),
    look: async () => ({ available: [{ e164: "+14155550199" }] }),
    act: async (cap: string, input: Record<string, unknown>) => { acts.push({ cap, input }); return { number: { id: "num_2" } }; },
    redraw: () => {}, nonce: () => "n1",
    L: (t: string) => `<p>${t}</p>`, pw: (t: string, a: string) => `<button data-a="${a}">${t}</button>`, btn: (t: string, a: string) => `<button data-a="${a}">${t}</button>`, inp: () => "<input>",
  });
  return { n, acts };
}

test("somebody who may not read the numbers gets no numbers part", async () => {
  const { n } = part(undefined);
  await n.load();
  assert.equal(n.html(), "");
});

test("giving a number up says what happens and waits for a second press", async () => {
  const { n, acts } = part({ numbers: [NUMBER] });
  await n.load();
  assert.match(n.html(), /Sales line, \+14155550100\. Belongs to Dana\./);
  n.press("open", "num_1");
  n.press("releasego", "");
  n.press("release", "");
  assert.match(n.html(), /can not be undone/);
  assert.equal(acts.length, 0);
  n.press("releasego", "");
  await tick();
  assert.equal(acts[0]?.cap, "telephony.number.release");
});

test("buying is search, name and owner, review, then buy", async () => {
  const { n, acts } = part({ numbers: [] });
  await n.load();
  n.press("buy", "");
  n.press("search", "");
  await tick();
  n.press("pick", "+14155550199");
  n.press("buygo", "");
  n.press("review", "");
  assert.match(n.html(), /Choose who it belongs to first\./);
  assert.equal(acts.length, 0);
  n.input("nm-buyowner", "person:p1");
  n.press("review", "");
  assert.match(n.html(), /bills your account/);
  assert.equal(acts.length, 0);
  n.press("buygo", "");
  await tick();
  assert.equal(acts[0]?.cap, "telephony.number.buy");
});

test("opening hours that end before they start are refused", () => {
  assert.equal(hoursWrong([{ day: 1, start: "09:00", end: "17:00" }]), "");
  assert.match(hoursWrong([{ day: 1, start: "17:00", end: "09:00" }]), /after the start/);
});

test("every name the numbers part asks for is one the real app can ask the server", () => {
  const source = fs.readFileSync(new URL("./numbers.ts", import.meta.url), "utf8").split("export function makeNumbers")[1]!;
  const names = [...new Set(source.match(/"(telephony|access|mail)\.[a-z_.]+"/g) ?? [])].map((n) => n.slice(1, -1));
  assert.ok(names.length >= 10, names.join(", "));
  assert.deepEqual(names.filter((n) => !maps.get?.[n] && !maps.act?.[n]), []);
});
