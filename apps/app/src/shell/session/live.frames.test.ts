// Where the live socket's ephemeral frames go, by their `t`: a change tick re-reads, turn and typing frames go to their registries, anything else to the frame listener.
import test from "node:test";
import assert from "node:assert/strict";
import { routeFrame } from "./live.ts";

test("each kind of frame goes to its own door, and nothing is delivered twice", () => {
  const seen: string[] = [];
  const o = {
    onChange: (seq: number) => void seen.push(`change:${seq}`),
    onTurn: (f: unknown) => void seen.push(`turn:${(f as { t: string }).t}`),
    onTyping: (f: unknown) => void seen.push(`typing:${(f as { t: string }).t}`),
    onFrame: (f: unknown) => void seen.push(`frame:${(f as { t: string }).t}`),
  };
  for (const f of [{ t: "changed", seq: 7 }, { t: "turn" }, { t: "typing" }, { t: "hsig" }, { t: "haudio" }])
    routeFrame(f, o);
  assert.deepEqual(seen, ["change:7", "turn:turn", "typing:typing", "frame:hsig", "frame:haudio"]);
});

test("a frame with no kind, a change tick with no number, and a missing listener are dropped without a throw", () => {
  const seen: string[] = [];
  const o = { onChange: () => void seen.push("change") };
  for (const f of [null, undefined, 3, {}, { t: 5 }, { t: "changed" }, { t: "hsig" }]) routeFrame(f, o);
  assert.deepEqual(seen, []);
});

test("a tick that is only work moving says so, and any other tick does not", () => {
  const seen: unknown[] = [];
  const o = { onChange: (_seq: number, work?: boolean) => void seen.push(work) };
  routeFrame({ t: "changed", seq: 1, work: true }, o);
  routeFrame({ t: "changed", seq: 2 }, o);
  assert.deepEqual(seen, [true, false]);
});
