// session.frames: the huddle frames on the sync socket, only the kinds asked for and only the kinds a surface may have.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "./index.ts";
import type { Frame, LiveClient } from "./index.ts";
import { clock, fakeClient } from "./fake-client.ts";

function setup() {
  const ls = new Set<(f: Frame) => void>();
  const client: LiveClient = {
    ...fakeClient(),
    frames: {
      subscribe: (l) => (ls.add(l), () => ls.delete(l)),
    },
  };
  const p = createLiveProvider(client, {}, clock());
  const frames: Frame[] = [];
  const states: string[] = [];
  const open = (types: unknown) =>
    p.stream("session.frames", { types }, { frame: (f) => frames.push(f as Frame), state: (s) => states.push(s) });
  const emit = (f: Frame) => {
    for (const l of [...ls]) l(f);
  };
  return { p, open, emit, frames, states, ls };
}

test("only the kinds asked for arrive, as the objects the server sent", () => {
  const s = setup();
  const h = s.open(["hsig", "hroster"]);
  s.emit({ t: "hsig", huddleId: "h1", from: "p1", kind: "offer", data: "x" });
  s.emit({ t: "haudio", huddleId: "h1" });
  s.emit({ t: "hroster", huddleId: "h1", people: ["p1"] });
  assert.deepEqual(
    s.frames.map((f) => f.t),
    ["hsig", "hroster"],
  );
  assert.equal(s.frames[0]!["huddleId"], "h1");
  assert.deepEqual(s.states, ["open"]);
  h.close();
  s.emit({ t: "hsig" });
  assert.equal(s.frames.length, 2);
  assert.equal(s.ls.size, 0, "nothing left subscribed");
  assert.equal(s.states.at(-1), "closed");
});

test("a surface can never ask for the socket's other frames: changes, turns, typing and anything else are not on offer", () => {
  const s = setup();
  s.open(["changed", "turn", "typing", "purge", "hsig"]);
  for (const t of ["changed", "turn", "typing", "purge", "hsig"]) s.emit({ t });
  assert.deepEqual(
    s.frames.map((f) => f.t),
    ["hsig"],
  );
  const none = setup();
  none.open(["changed", "turn"]);
  assert.deepEqual(none.states, ["unavailable"]);
  assert.equal(none.ls.size, 0);
});

test("a bad request or no source is unavailable, and without one it is a gap", () => {
  const s = setup();
  s.open("hsig");
  s.open(undefined);
  s.open([1, null]);
  assert.deepEqual(s.states, ["unavailable", "unavailable", "unavailable"]);
  const p = createLiveProvider(fakeClient(), {}, clock());
  const states: string[] = [];
  p.stream("session.frames", { types: ["hsig"] }, { frame: () => undefined, state: (x) => states.push(x) });
  assert.deepEqual(states, ["unavailable"]);
  assert.deepEqual(p.gaps(), [{ name: "session.frames", kind: "stream", count: 1 }]);
});

test("the stream is read-only: send does nothing, and the source has no way to send", () => {
  const s = setup();
  const h = s.open(["hsig"]);
  h.send({ t: "hsig", kind: "answer", data: "SECRET-SDP" });
  h.send({ t: "typing" });
  assert.equal(JSON.stringify(s.p.calls()).includes("SECRET-SDP"), false);
});
