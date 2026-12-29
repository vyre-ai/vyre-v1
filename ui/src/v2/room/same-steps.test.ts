// Done steps with the same words fold into one line, never across a thought, a person's words, or a step that did not finish.
import test from "node:test";
import assert from "node:assert/strict";
import { liveNow, type TurnNow } from "./turns.ts";
import { runOf } from "./runs.ts";
import { foldLines } from "./saved-steps.ts";
import { workedHead } from "./work.ts";

const step = (at: number, say = "Read an email", state: "done" | "failed" | "live" = "done", more?: string) => ({ name: "mail_message_get", say, state, at, id: `s${at}`, ms: 1000, ...(more ? { more } : {}) });
const turn = (steps: TurnNow["steps"], thoughts?: TurnNow["thoughts"]): TurnNow => ({ by: "a", text: "", steps, ...(thoughts ? { thoughts } : {}) });
const names = () => "Mira";

test("live: a run of the same done step is one line that keeps the first id and sums the time", () => {
  const l = liveNow(turn([step(1, undefined, "done", "a"), step(2, undefined, "done", "b"), step(3)]), names);
  assert.deepEqual(l.steps, [{ label: "Read 3 emails", state: "done", more: "a, b" }]);
  assert.deepEqual(l.flow, [{ k: "step", id: "s1", label: "Read 3 emails", state: "done", at: 1, ms: 3000, more: "a, b" }]);
});

test("live: a thought, a person's words, a failed or running step and a helper break the run", () => {
  const labels = (t: TurnNow, said = [] as { who: string; text: string; at: number }[]) => liveNow(t, names, said).steps?.map((s) => s.label);
  assert.equal(labels(turn([step(1), step(3)], [{ at: 2, text: "hm" }]))?.length, 2);
  assert.equal(liveNow(turn([step(1), step(3)], [{ at: 2, text: "hm" }]), names).flow?.length, 3);
  assert.equal(labels(turn([step(1), step(3)]), [{ who: "Dana", text: "stop", at: 2 }])?.length, 3);
  assert.equal(labels(turn([step(1), step(2, "Read an email", "failed"), step(3, "Read an email", "live")]))?.length, 3);
  assert.equal(labels(turn([step(1, "Worked with a helper"), step(2, "Worked with a helper")]))?.length, 2);
});

test("live: a step that failed or was stopped is never what the agent is doing now", () => {
  const now = (...steps: TurnNow["steps"]) => liveNow(turn(steps), names).now;
  assert.equal(now(step(1, "Sent an email", "failed")), undefined);
  assert.equal(now(step(1), { ...step(2, "Sent an email"), state: "stopped" }), undefined);
  assert.equal(now(step(1, "Sent an email", "failed"), step(2, "Reading an email", "live")), "Reading an email");
  assert.equal(now(step(1, "Sent an email")), "Sent an email");
  const shown = runOf(liveNow(turn([step(1, "Sent an email", "failed")]), names), { name: "Mira", face: null as never, colour: "", mayStop: false }, 0);
  assert.equal(shown.now, "Thinking");
  assert.deepEqual(shown.flow.map((e) => e.k === "step" && [e.label, e.state]), [["Sent an email", "failed"]]);
});

test("saved: the lines fold, and quick work is still judged by the real number of steps", () => {
  const steps = [1, 2, 3, 4, 5].map((at) => ({ at, say: "Read an email", state: "done", ms: 2000 }));
  const lines = steps.map(() => ({ title: "Read an email", did: "2 s" }));
  const out = foldLines({ steps }, lines);
  assert.equal(out.length, 1);
  assert.equal(out[0]?.title, "Read 5 emails");
  assert.equal(workedHead("m", { secs: 10, steps: out }, false), null);
  const said = [lines[0]!, { title: "wait", did: "", from: "u" }, lines[1]!];
  assert.equal(foldLines({ steps: steps.slice(0, 2) }, said).length, 3);
});
