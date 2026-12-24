// Steering is the engine's (team/v1/DESIGN-one-engine.md slice 4): a message that arrives during a turn reaches the model the same way on every port. The parity rows run on the
// three key ports, which steer at the step boundary, and on a stand-in port that reads in-step (the shape the Claude Code port will have): there the model reads the message inside
// the running step and it earns no step of its own. On every port the message is in the log once and in order, and nothing an earlier send left unread is read twice.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import type { LoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore } from "../src/engine/store.ts";
import type { SessionStore } from "../src/engine/store.ts";
import type { ModelPort, PortEvent, StepRequest } from "../src/engine/port.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { Recorded, Script } from "../src/drivers/api/testing.ts";
import type { Msg, ProviderAdapter } from "../src/drivers/api/types.ts";
import type { DriverEvent, StoredMessage } from "../src/turn-engine/types.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];

const LOOK: FakeStep = {
  text: ["Let me look."],
  calls: [{ id: "call_1", name: "records_list", input: { type: "lead" } }],
  inputTokens: 100,
  outputTokens: 10,
};
const ANSWER: FakeStep = { text: ["Two ", "leads."], inputTokens: 120, outputTokens: 4 };
const NOTED: FakeStep = { text: ["Noted."], inputTokens: 130, outputTokens: 2 };

function open(
  p: (typeof PORTS)[number],
  answer: (req: Recorded, n: number) => Script,
  store?: SessionStore,
): { session: LoopSession; requests: Recorded[] } {
  const f = fakeFetch(answer);
  const clock = fakeClock();
  const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
  return {
    session: createLoopSession(port, { context: () => ctx(), now: () => clock.now(), ...(store ? { store } : {}) }, spec(p.model)),
    requests: f.requests,
  };
}

async function drain(s: LoopSession, model: string, history: StoredMessage[], on: (e: DriverEvent) => void): Promise<DriverEvent[]> {
  const out: DriverEvent[] = [];
  for await (const e of s.send(turnInput(model, history))) {
    out.push(e);
    on(e);
  }
  return out;
}

const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
const ASK = msg(1, "dana", "Who are my newest leads?");

test("parity: a message that arrives while a tool runs is read in the next step, after the tool's result, on every key port", async () => {
  for (const p of PORTS) {
    const { session, requests } = open(p, (_r, n) => keyWire(p.wire, n === 0 ? LOOK : ANSWER));
    await drain(session, p.model, [ASK], (e) => {
      if (e.type !== "tool_wait") return;
      session.inject(msg(2, "dana", "Only the ones from Ohio."));
      session.sendToolResult("call_1", { ok: true, content: "Rivera Holdings; Acme Ltd" });
    });
    assert.equal(requests.length, 2, p.wire);
    const body = JSON.stringify(requests[1]?.body);
    assert.equal(count(body, "Only the ones from Ohio."), 1, p.wire);
    assert.ok(body.indexOf("Rivera Holdings") < body.indexOf("Only the ones from Ohio."), `${p.wire}: the result first, then the message`);
  }
});

test("parity: several messages in one step arrive in order, each once, and another person's or an agent's carries their name, on every key port", async () => {
  for (const p of PORTS) {
    const { session, requests } = open(p, (_r, n) => keyWire(p.wire, n === 0 ? ANSWER : NOTED));
    let sent = false;
    const got = await drain(session, p.model, [ASK], (e) => {
      if (e.type !== "text" || sent) return;
      sent = true;
      session.inject(msg(2, "dana", "First the Ohio ones."));
      session.inject(msg(3, "ben", "And the Texas ones."));
      session.inject({ ...msg(0, "agt_helper", "I found a third."), id: "note:1", author: { kind: "agent", id: "agt_helper" } });
    });
    assert.equal(requests.length, 2, `${p.wire}: the messages earn one more step, not three`);
    const body = JSON.stringify(requests[1]?.body);
    const at = ["First the Ohio ones.", "ben: And the Texas ones.", "agt_helper: I found a third."].map((t) => body.indexOf(t));
    assert.ok(at.every((i) => i > 0) && at[0]! < at[1]! && at[1]! < at[2]!, `${p.wire}: all three, in order: ${at}`);
    assert.equal(count(body, "First the Ohio ones."), 1, p.wire);
    assert.equal(got.filter((e) => e.type === "done").length, 1, p.wire);
  }
});

test("parity: a message left unread when Stop ends a send is not read twice by the next send, on every key port", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const first = open(p, (_r, n) => keyWire(p.wire, n === 0 ? LOOK : NOTED), store);
    await drain(first.session, p.model, [ASK], (e) => {
      if (e.type !== "tool_wait") return;
      first.session.inject(msg(3, "dana", "Actually, only Ohio."));
      void first.session.cancel();
    });
    // the next send of the same session object, so anything left in its queue would be carried; the chat holds the message, and so does the history
    const before = first.requests.length;
    const history = [ASK, msg(2, "intake", "Let me look.", "agent"), msg(3, "dana", "Actually, only Ohio.")];
    for await (const e of first.session.send(turnInput(p.model, history))) void e;
    assert.equal(first.requests.length, before + 1, `${p.wire}: one step; a carried message would earn a second`);
    const body = JSON.stringify(first.requests.at(-1)?.body);
    assert.equal(count(body, "Actually, only Ohio."), 1, p.wire);
  }
});

test("parity: a message the chat already brought and the engine also injects is in the conversation once, on every key port", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const { session, requests } = open(p, (_r, n) => keyWire(p.wire, n === 0 ? ANSWER : NOTED), store);
    const both = msg(2, "dana", "Ohio first.");
    let sent = false;
    await drain(session, p.model, [ASK, both], (e) => {
      if (e.type !== "text" || sent) return;
      sent = true;
      session.inject(both);
    });
    const last = JSON.stringify(requests.at(-1)?.body);
    assert.equal(count(last, "Ohio first."), 1, p.wire);
    const rows = [...store.rows.values()][0]!;
    assert.equal(rows.filter((r) => r.kind === "msg" && r.messageId === both.id).length, 1, `${p.wire}: one row`);
  }
});

/** A port that reads in-step: steer() hands the message to the running step, which answers it before it ends. `takes` decides whether it can. */
function inStepPort(takes: boolean): ModelPort & { steered: Msg[]; steps: StepRequest[] } {
  const steered: Msg[] = [];
  const steps: StepRequest[] = [];
  let wake: (() => void) | null = null;
  return {
    kind: "claude_code",
    id: "in_step_standin",
    caps: { streams: true, holdsUpstream: true, steersInStep: true, images: false, limitMeter: false },
    defaultMaxOutput: 1000,
    inputIncludesCache: true,
    steered,
    steps,
    modelName: (m) => m,
    steer(m) {
      if (!takes) return false;
      steered.push(m);
      wake?.();
      return true;
    },
    async *step(req): AsyncIterable<PortEvent> {
      steps.push(req);
      yield { type: "text", text: "Looking." };
      if (steps.length === 1) {
        // the step waits a moment for a message; a port that took one answers it inside this step
        await new Promise<void>((r) => {
          wake = r;
          setTimeout(r, 20);
        });
        if (steered.length > 0) yield { type: "text", text: " Ohio only, then." };
      }
      yield { type: "usage", usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } };
      yield { type: "stop", reason: "end" };
    },
  };
}

test("parity: a port that reads in-step is handed the message while the step runs, the model answers it there, and it earns no step of its own", async () => {
  const port = inStepPort(true);
  const store = createMemoryStore();
  const session = createLoopSession(port, { context: () => ctx(), now: () => 0, store }, spec("m"));
  const got = await drain(session, "m", [ASK], (e) => {
    if (e.type === "text" && e.text === "Looking.") session.inject(msg(2, "dana", "Only Ohio."));
  });
  assert.deepEqual(port.steered, [{ role: "user", text: "Only Ohio." }]);
  assert.equal(port.steps.length, 1, "one step");
  assert.deepEqual(
    got.filter((e) => e.type === "text").map((e) => (e as { text: string }).text),
    ["Looking.", " Ohio only, then."],
  );
  const rows = [...store.rows.values()][0]!;
  assert.equal(rows.filter((r) => r.kind === "msg" && r.messageId === "m2").length, 1, "in the log once");
});

test("parity: a port that cannot take the message in-step leaves it for the boundary, like a key port", async () => {
  const port = inStepPort(false);
  const session = createLoopSession(port, { context: () => ctx(), now: () => 0 }, spec("m"));
  await drain(session, "m", [ASK], (e) => {
    if (e.type === "text" && e.text === "Looking." && port.steps.length === 1) session.inject(msg(2, "dana", "Only Ohio."));
  });
  assert.equal(port.steps.length, 2, "the message earned the next step");
  assert.ok(JSON.stringify(port.steps[1]?.messages).includes("Only Ohio."));
});

/**
 * The parity suite's open gaps: a behaviour no shipped port has yet, written down so the port that brings it cannot land without deciding it. Each gap names the decision. The
 * guard below fails the moment any shipped port sets the capability the gap is about while the gap is still open.
 */
const GAPS = [
  {
    name: "a message a port took in-step is lost when that step then errors or is stopped",
    cap: "steersInStep" as const,
    decide:
      "readInStep is logged only at the step boundary; a step that errors or is stopped never reaches it, so the message (an agent's note exists nowhere else) is in no log and is not read again. " +
      "Decide before a port sets steersInStep: log it when the port takes it, or hand it back to the boundary queue when the step does not finish.",
    decided: false,
  },
];

test("gap, open: a message a port took in-step is not in the log when the step then fails (the behaviour as it stands, on the stand-in in-step port)", async () => {
  const port = inStepPort(true);
  const failing: typeof port = {
    ...port,
    async *step(req, signal) {
      for await (const e of port.step(req, signal)) {
        if (e.type === "usage") {
          yield { type: "error", status: 500, code: "provider.error", message: "the step failed" } as PortEvent;
          return;
        }
        yield e;
      }
    },
  };
  const store = createMemoryStore();
  const session = createLoopSession(failing, { context: () => ctx(), now: () => 0, store }, spec("m"));
  await drain(session, "m", [ASK], (e) => {
    if (e.type === "text" && e.text === "Looking.") session.inject({ ...msg(2, "agt_helper", "Use the March figures."), id: "note:1", author: { kind: "agent", id: "agt_helper" } });
  });
  assert.equal(port.steered.length, 1, "the port took the note in-step");
  const logged = JSON.stringify([...store.rows.values()]);
  assert.ok(!logged.includes("Use the March figures."), "and it is in no log: this is the open gap");
});

test("gap guard: no shipped port reads in-step while the gap about it is open", async () => {
  const shipped = [createKeyPort({ adapter: anthropic, account: { ref: "#K" }, base: anthropic.defaultBase, fetch: (async () => new Response("")) as never, authorize, clock: fakeClock() })];
  for (const g of GAPS.filter((x) => !x.decided))
    for (const port of shipped) assert.equal(port.caps[g.cap], false, `${port.kind}/${port.id} sets ${g.cap} while this gap is open: ${g.name}. ${g.decide}`);
});
