// A turn does not run on a Space with no active license, whoever woke it and whether it is new or a parked turn resuming. The check is where the
// turn engine begins every turn, below the call that woke it. It fails closed: a state that cannot be read refuses. The person reads the
// notice itself, under the engine.license failure codes, never "A hook stopped this". The real turn engine, the real hooks wiring, a fake license state.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider, toolRunnerFrom } from "../../../agent/src/turn-engine/index.ts";
import type { DriverEvent, EngineAgent, ResolvedAccount } from "../../../agent/src/turn-engine/index.ts";
import { FAILURE_WORDS } from "../../../lib/words/failure.ts";
import { wireHooks } from "../hooks-wire.ts";

const agents = (): EngineAgent[] => [{ id: "intake", mode: "lead" }];
const account: ResolvedAccount = { ref: "#Dana_api", driver: "api", provider: "api", kind: "api_key", payer: "dana", reason: "starter" };
const say = [
  { type: "text" as const, text: "Hi." },
  { type: "usage" as const, inputTokens: 10, outputTokens: 4 },
  { type: "done" as const },
];
const NOTICE = "Your Vyre license has ended. Agents and automations are paused and new work cannot start.";
const person = { kind: "person" as const, id: "dana" };

function rig(license: () => unknown, o: { licensed?: boolean } = {}) {
  const asked: string[] = [];
  const logs: string[] = [];
  const port = wireHooks({
    ...(o.licensed === false ? {} : { licensed: true }),
    call: async (cap) => {
      asked.push(cap);
      if (cap === "license.status") return license();
      return { block: null, notes: [], ran: 0 };
    },
    log: (m) => void logs.push(m),
  });
  return { port, asked, logs };
}
async function oneTurn(license: () => unknown, o: { licensed?: boolean } = {}) {
  const r = rig(license, o);
  const p = scriptedProvider({ script: () => say });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, hooks: r.port, resolveAccount: async () => account });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: agents() });
  engine.receive({ threadId: "T", author: person, body: "go" });
  await engine.idle("T");
  return { turn: engine.turns("T")[0]!, sent: p.sessions.reduce((n, s) => n + s.inputs.length, 0), ...r };
}

test("with a lapsed or missing license no turn runs: it fails with the license notice itself, under its own code", async () => {
  for (const state of ["lapsed", "none"]) {
    const { turn, sent } = await oneTurn(() => ({ state, notice: NOTICE }));
    assert.equal(turn.state, "failed", state);
    assert.equal(turn.error?.code, state === "none" ? "engine.no_license" : "engine.license", state);
    assert.equal(turn.error?.message, NOTICE, "the notice, with no prefix");
    assert.doesNotMatch(turn.error?.message ?? "", /hook/i);
    assert.equal(sent, 0, "nothing was sent to a model");
  }
});

test("with an active, grace or development license the turn runs", async () => {
  for (const state of ["active", "grace", "dev"]) assert.equal((await oneTurn(() => ({ state }))).turn.state, "completed", state);
});

test("it fails closed: a state that cannot be read, or that is not one of the known states, refuses the turn and the fault is logged", async () => {
  for (const bad of [
    () => {
      throw new Error("boom");
    },
    () => ({}),
    () => null,
    () => ({ state: "surprise" }),
  ]) {
    const { turn, logs, sent } = await oneTurn(bad);
    assert.equal(turn.state, "failed");
    assert.equal(turn.error?.code, "engine.license_unreadable");
    assert.equal(turn.error?.message, "Vyre could not read its license. Open Settings, under General.");
    assert.ok(logs.includes("the license state could not be read"));
    assert.equal(sent, 0, "nothing was sent to a model");
  }
});

test("a rig that builds its host by hand, with no license rule, runs as it always did; the real host seam turns the rule on", async () => {
  assert.equal((await oneTurn(() => ({ state: "lapsed" }), { licensed: false })).turn.state, "completed");
  const { createEngineHost } = await import("../../../host/src/seams/engine.ts");
  const h = createEngineHost({ space: "spc_1", invoke: (async () => ({ status: "ok", output: {}, traceId: "a".repeat(32) })) as never });
  assert.equal(h.licensed, true);
});

test("a parked turn that resumes after the license lapsed is refused: park, lapse, resume", async () => {
  let state = "active";
  const r = rig(() => ({ state, notice: NOTICE }));
  const sendCall: DriverEvent = { type: "tool_call", id: "call_1", name: "mail_send", input: { to: "pat" } };
  const p = scriptedProvider({
    script: (input) => (input.resumed ? [{ type: "text", text: "Sent." }, { type: "done" }] : [{ type: "text", text: "Sending." }, sendCall, { type: "done" }]),
  });
  const runner = toolRunnerFrom(async () => ({ kind: "held", result: { ok: false, content: { held: true } }, taskId: "tsk_1", runId: "run_1" }));
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, callTool: runner, hooks: r.port, resolveAccount: async () => account });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: agents() });
  engine.receive({ threadId: "T", author: person, body: "send it" });
  await engine.idle("T");
  assert.equal(engine.turns("T")[0]?.state, "waiting", "parked on the Gate");
  state = "lapsed";
  assert.notEqual(engine.resume("tsk_1", { approved: true }), null);
  await engine.idle("T");
  const wake = engine.turns("T")[1]!;
  assert.equal(wake.kind, "wake");
  assert.equal(wake.state, "failed");
  assert.equal(wake.error?.code, "engine.license");
  assert.equal(p.sessions[1]?.inputs.length ?? 0, 0, "the resumed turn sent nothing to the model");
  assert.ok(r.asked.filter((c) => c === "license.status").length >= 2, "asked again on the resume");
});

test("the person's words for both codes are plain sentences, with no code and no system words", () => {
  for (const code of ["engine.license", "engine.no_license", "engine.license_unreadable"]) {
    const w = FAILURE_WORDS[code]!;
    assert.match(w.what, /^[A-Z].*[.]$/, code);
    assert.match(w.fix, /^[A-Z].*[.]$/, code);
    assert.doesNotMatch(`${w.what} ${w.fix}`, /\bhook\b|\bturn\b|\bcapabilit|\bprincipal/i, code);
  }
});

test("an engine built on the module's tables needs the license rule or an explicit dev: true: no path builds one without", async () => {
  const { createEngineRuntime } = await import("../impl.ts");
  const { harness } = await import("../fixtures/harness.ts");
  const h = harness({});
  const p = scriptedProvider({ script: () => say });
  const base = { db: h.ctx.db as never, holder: "host:x", openSession: p.openSession };
  assert.throws(() => createEngineRuntime(base), /needs the license rule/);
  assert.throws(() => createEngineRuntime({ ...base, hooks: { fire: async () => ({ block: null, notes: [], ran: 0 }) } }), /needs the license rule/, "hooks without the license check do not count");
  assert.doesNotThrow(() => createEngineRuntime({ ...base, dev: true }));
  const r = rig(() => ({ state: "active" }));
  assert.doesNotThrow(() => createEngineRuntime({ ...base, hooks: r.port }));
});
