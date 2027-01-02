import test from "node:test";
import assert from "node:assert/strict";
import type { PhoneState } from "../../Softphone/index.tsx";
import { dialHtml, toDial } from "./dialer.ts";

const view = { typed: "", numbers: [{ id: "n1", num: "+1 415 555 0100", label: "Office" }], fromId: "n1", pad: false, note: "" };
const same = (n: string): string => n;
const call = (phase: PhoneState["phase"], more: Partial<PhoneState> = {}): PhoneState => ({
  phase, dialerOpen: false, direction: "out", peer: "+66812345678", muted: false, held: false, recording: false, consent: false, digits: "", secs: 42, transferredTo: null, ended: null, error: null, ...more,
});
const html = (s: PhoneState): string => dialHtml(s, view, same);

test("typed numbers lose their spaces and brackets", () => assert.equal(toDial("+1 (415) 555-0132"), "+14155550132"));

test("the card says what can be done at each point of a call", () => {
  assert.match(html(call("idle")), /data-d="call">Call</);
  assert.match(html(call("calling")), /Ringing[\s\S]*data-d="hangup"/);
  assert.doesNotMatch(html(call("calling")), /data-d="mute"/);
  for (const what of ["mute", "hold", "record", "pad", "hangup"]) assert.match(html(call("live")), new RegExp(`data-d="${what}"`), what);
  assert.match(html(call("live")), /0:42/);
  assert.match(html(call("incoming")), /Incoming call[\s\S]*\+66812345678[\s\S]*data-d="answer"[\s\S]*data-d="decline"/);
  assert.match(html(call("ended", { ended: { secs: 42, reason: "hangup" } })), /Call ended[\s\S]*0:42[\s\S]*Call again/);
  assert.match(html(call("ended", { ended: { secs: 0, reason: "error" }, error: "That number is not allowed." })), /did not go through[\s\S]*not allowed/);
});

test("with no number, or no device, the card says so", () => {
  assert.match(dialHtml(null, { ...view, numbers: [] }, same), /not set up yet/);
  assert.match(dialHtml(null, view, same), /not ready yet/);
});
