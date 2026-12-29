// Live steps gather to about one frame a second and never out of order (hole 19).
import test from "node:test";
import assert from "node:assert/strict";
import { coalesceLive } from "../live-coalesce.ts";
import type { StreamEvent } from "../handlers/bridge.ts";

function rig() {
  let t = 1_000_000;
  const out: StreamEvent[] = [];
  const timers: Array<() => void> = [];
  const push = coalesceLive((e) => out.push(e), {
    now: () => t,
    later: (fn) => {
      timers.push(fn);
      return 0 as never;
    },
  });
  const step = (id: string, phase: "call" | "result" = "call"): StreamEvent => ({
    kind: "step",
    threadId: "t",
    turnId: "u",
    agentId: "a",
    phase,
    id,
    name: "Read",
  });
  return {
    out,
    push,
    step,
    advance(ms: number) {
      t += ms;
    },
    fire() {
      for (const f of timers.splice(0)) f();
    },
  };
}
const kinds = (o: StreamEvent[]): string[] => o.map((e) => e.kind);

test("a burst is one frame after the first: the turn looks alive at once, and the screen is not asked to draw a hundred steps", () => {
  const r = rig();
  r.push(r.step("s0"));
  for (let i = 1; i < 100; i++) r.push(r.step(`s${i}`));
  assert.deepEqual(kinds(r.out), ["steps"], "the first goes straight away");
  r.advance(1000);
  r.fire();
  assert.deepEqual(kinds(r.out), ["steps", "steps"]);
  const second = r.out[1] as Extract<StreamEvent, { kind: "steps" }>;
  assert.equal(second.steps.length, 99);
  assert.deepEqual(
    second.steps.slice(0, 2).map((s) => s.id),
    ["s1", "s2"],
    "in order",
  );
});

test("words and the end of a turn send what is waiting first, so nothing reads out of order", () => {
  const r = rig();
  r.push(r.step("s0"));
  r.push(r.step("s0", "result"));
  r.push({ kind: "delta", threadId: "t", turnId: "u", agentId: "a", text: "Done", at: 0 });
  r.push({ kind: "end", threadId: "t", turnId: "u", agentId: "a", state: "done" });
  r.push({ kind: "final", threadId: "t", turnId: "u", agentId: "a", messageId: "m" });
  assert.deepEqual(kinds(r.out), ["steps", "steps", "delta", "end", "final"]);
  r.fire();
  assert.equal(r.out.length, 5, "a timer left behind sends nothing");
});

test("thinking gathers too and stays addressed to the person who asked", () => {
  const r = rig();
  const think = (text: string): StreamEvent => ({
    kind: "thinking",
    threadId: "t",
    turnId: "u",
    agentId: "a",
    text,
    asker: "usr_dana",
  });
  r.push(think("One"));
  r.push(think(" two"));
  r.push(think(" three"));
  r.advance(1000);
  r.fire();
  assert.deepEqual(
    r.out.map((e) => (e.kind === "thinking" ? [e.text, e.asker] : [])),
    [
      ["One", "usr_dana"],
      [" two three", "usr_dana"],
    ],
  );
});

test("a subagent's own lines go out apart, tagged with who asked, and never in the steps everyone reads; what it returned never goes out", () => {
  const r = rig();
  r.push({ kind: "step", threadId: "t", turnId: "u", agentId: "a", phase: "call", id: "toolu_a", name: "Agent" });
  r.advance(1000);
  r.push({
    kind: "step",
    threadId: "t",
    turnId: "u",
    agentId: "a",
    phase: "call",
    id: "tu_1",
    name: "Bash",
    parent: "toolu_a",
    asker: "usr_1",
  });
  r.push({
    kind: "step",
    threadId: "t",
    turnId: "u",
    agentId: "a",
    phase: "result",
    id: "toolu_a",
    name: "Agent",
    ok: true,
    result: "secret words",
  });
  r.advance(1000);
  r.push({ kind: "end", threadId: "t", turnId: "u", agentId: "a", state: "done" } as never);
  const text = JSON.stringify(r.out);
  assert.doesNotMatch(text, /secret words/);
  const subs = r.out.filter((e) => e.kind === "substeps");
  assert.equal(subs.length, 1);
  assert.equal((subs[0] as { asker: string }).asker, "usr_1");
  for (const e of r.out.filter((x) => x.kind === "steps"))
    assert.ok(!JSON.stringify(e).includes("tu_1"), "no subagent line in the steps frame");
});

test("what a step touched goes to the asker's frame only; every reader gets the same steps without it, in plain classes", () => {
  const r = rig();
  r.push({ kind: "start", threadId: "t", turnId: "u", agentId: "a", asker: "usr_alice" });
  r.push({ kind: "step", threadId: "t", turnId: "u", agentId: "a", phase: "call", id: "c1", name: "vault_use" });
  r.push({
    kind: "step",
    threadId: "t",
    turnId: "u",
    agentId: "a",
    phase: "input",
    id: "c1",
    detail: "/work/alice/notes.txt",
  });
  r.push({ kind: "end", threadId: "t", turnId: "u", agentId: "a", state: "done" });
  const frames = r.out.filter((e) => e.kind === "steps") as Array<Extract<StreamEvent, { kind: "steps" }>>;
  const forAsker = frames.filter((f) => f.audience === "asker");
  const forOthers = frames.filter((f) => f.audience !== "asker"); // the split frame for the others, and a frame with nothing to split
  assert.equal(JSON.stringify(forAsker).includes("notes.txt"), true, "the asker's frame names what the step touched");
  assert.equal(
    forAsker.every((f) => f.asker === "usr_alice"),
    true,
  );
  const others = JSON.stringify(forOthers);
  assert.equal(others.includes("notes.txt"), false, "the others' frame does not");
  assert.equal(others.includes("vault_use"), false, "nor the tool's own name");
  assert.equal(others.includes("Using a tool"), true, "it says a step ran, in plain words");
});

test("F51: a subagent's task line goes only in the asker's substeps frame, never in the steps frame every reader gets", () => {
  const r = rig();
  r.push({ kind: "step", threadId: "t", turnId: "u", agentId: "a", phase: "call", id: "toolu_a", name: "Agent" });
  r.advance(1000);
  r.push({
    kind: "step",
    threadId: "t",
    turnId: "u",
    agentId: "a",
    phase: "input",
    id: "toolu_a",
    parent: "toolu_a",
    title: true,
    asker: "usr_1",
    detail: "Read the secret lease",
  });
  r.advance(1000);
  r.push({ kind: "end", threadId: "t", turnId: "u", agentId: "a", state: "done" } as never);
  for (const e of r.out.filter((x) => x.kind === "steps")) assert.doesNotMatch(JSON.stringify(e), /secret lease/);
  const subs = r.out.filter((x) => x.kind === "substeps");
  assert.equal(subs.length, 1);
  assert.match(JSON.stringify(subs[0]), /secret lease/);
  assert.equal((subs[0] as { asker: string }).asker, "usr_1");
});

const thinks = (text: string): StreamEvent => ({ kind: "thinking", threadId: "t", turnId: "u", agentId: "a", text, asker: "usr_dana" });
const start: StreamEvent = { kind: "start", threadId: "t", turnId: "u", agentId: "a", asker: "usr_dana" };

test("thinking is kept as paragraphs in the order things happened: a step or words close one, and each piece says where it belongs", () => {
  const r = rig();
  r.push(start);
  r.push(thinks("First"));
  r.push(thinks(" idea."));
  r.push(r.step("s0"));
  r.push(r.step("s0", "result"));
  r.push(thinks("Second."));
  r.push({ kind: "delta", threadId: "t", turnId: "u", agentId: "a", text: "Hi", at: 0 });
  r.push(thinks("Third."));
  const all = r.push.soFar("u")!;
  assert.deepEqual(all.thoughts.map((x) => x.text), ["First idea.", "Second.", "Third."]);
  const [one, two, three] = all.thoughts.map((x) => x.at);
  const step = all.steps[0]!.at;
  assert.ok(one! <= step && step < two! && two! < three!, "their times tell the order, also within one millisecond");
  r.advance(1000);
  r.fire();
  const sent = r.out.flatMap((e) => (e.kind === "thinking" ? [[e.at, e.from, e.text]] : []));
  assert.deepEqual(sent, [[one, 0, "First"], [one, 5, " idea."], [two, 0, "Second."], [three, 0, "Third."]]);
});

test("what a turn did so far: who asked, how long it runs, its steps as they stand; the thinking goes when it ends", () => {
  const r = rig();
  assert.equal(r.push.soFar("u"), undefined);
  r.push(start);
  r.advance(500);
  r.push(r.step("s0"));
  r.push(thinks("Hm."));
  const s = r.push.soFar("u")!;
  assert.deepEqual([s.asker, s.elapsed, s.steps.map((x) => [x.id, x.state, x.at])], ["usr_dana", 500, [["s0", "running", 1_000_500]]]);
  r.push({ kind: "end", threadId: "t", turnId: "u", agentId: "a", state: "done" });
  assert.deepEqual(r.push.soFar("u")!.thoughts, []);
});

test("very long thinking does not grow without end: the oldest paragraphs go", () => {
  const r = rig();
  r.push(start);
  for (let i = 0; i < 9_000; i++) r.push(thinks("abc def "));
  const { thoughts } = r.push.soFar("u")!;
  assert.ok(thoughts.reduce((n, x) => n + x.text.length, 0) <= 30_000);
  assert.ok(thoughts.length > 1);
});

test("a running command of ours is marked for everyone as one that can move to the background; the agent's own Bash and a command that ended are not", () => {
  const r = rig();
  r.push(start);
  for (const [id, name] of [["own", "Bash"], ["ours", "mcp__vyre__terminal_run"]] as const) r.push({ kind: "step", threadId: "t", turnId: "u", agentId: "a", phase: "call", id, name });
  r.advance(1000);
  r.fire();
  const marks = (): unknown[] => r.out.splice(0).flatMap((e) => (e.kind === "steps" ? e.steps.map((s) => [s.id, s.name, (s as { cmd?: true }).cmd]) : []));
  assert.deepEqual(marks(), [["own", "Bash", undefined], ["ours", "Bash", true]]);
  r.advance(1000);
  r.push({ kind: "step", threadId: "t", turnId: "u", agentId: "a", phase: "input", id: "ours", detail: "npm run build" });
  assert.deepEqual(marks(), [["ours", undefined, true], ["ours", undefined, true]], "the asker's frame and the others' frame");
  r.advance(1000);
  r.push(r.step("ours", "result"));
  const over = marks();
  assert.ok(over.length > 0 && over.every((m) => (m as unknown[])[2] === undefined), "over");
});
