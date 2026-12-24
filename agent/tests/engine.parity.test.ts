// The one engine's parity suite (team/v1/DESIGN-one-engine.md part 7): one scripted fake model run through every model port, and the engine's loop must give the same events for
// each. Slice 1 has the three key wires (Anthropic, OpenAI Chat Completions, Gemini) and the first rows of the parity table: a streamed reply, Vyre's tools reach the model, the tool
// loop, parallel calls, usage, Stop, and steering at the step boundary.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import type { LoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import {
  authorize,
  ctx,
  fakeClock,
  fakeFetch,
  gate,
  msg,
  spec,
  turnInput,
  MODELS,
} from "../src/drivers/api/testing.ts";
import type { Recorded, Script } from "../src/drivers/api/testing.ts";
import type { ProviderAdapter } from "../src/drivers/api/types.ts";
import type { DriverEvent } from "../src/turn-engine/types.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];

function open(
  p: (typeof PORTS)[number],
  answer: (req: Recorded, n: number) => Script | Promise<Script>,
): { session: LoopSession; requests: Recorded[] } {
  const f = fakeFetch(answer);
  const clock = fakeClock();
  const port = createKeyPort({
    adapter: p.adapter,
    account: { ref: "#Team_Key" },
    base: p.adapter.defaultBase,
    fetch: f.fetch,
    authorize,
    clock,
  });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now() }, spec(p.model));
  return { session, requests: f.requests };
}

/** The events as the parity table compares them: the port's own ids and the model name are the same by construction, so everything is kept. */
async function drain(
  session: LoopSession,
  model: string,
  onEvent: (e: DriverEvent, session: LoopSession) => void = () => undefined,
  history = [msg(1, "dana", "Who are my newest leads?")],
): Promise<DriverEvent[]> {
  const out: DriverEvent[] = [];
  for await (const e of session.send(turnInput(model, history))) {
    out.push(e);
    onEvent(e, session);
  }
  return out;
}

const toolNames = (wire: KeyWire, body: any): string[] => // standard-ok: a test reads the untyped JSON of a request body
  (wire === "anthropic"
    ? body.tools.map((t: any) => t.name) // standard-ok: a test reads the untyped JSON of a request body
    : wire === "openai"
      ? body.tools.map((t: any) => t.function.name) // standard-ok: a test reads the untyped JSON of a request body
      : body.tools[0].functionDeclarations.map((t: any) => t.name) // standard-ok: a test reads the untyped JSON of a request body
  ).sort();

const LOOK: FakeStep = {
  thinking: ["Checking ", "the records."],
  text: ["Let me ", "look."],
  calls: [{ id: "call_1", name: "records_list", input: { type: "lead", limit: 2 } }],
  inputTokens: 120,
  outputTokens: 30,
};
const ANSWER: FakeStep = { text: ["You have ", "two new leads."], inputTokens: 180, outputTokens: 12 };

test("parity: a reply streams in pieces, and a piece leaves before the stream ends, on every key port", async () => {
  for (const p of PORTS) {
    const g = gate();
    const wire = new TextDecoder().decode(
      Uint8Array.from((keyWire(p.wire, ANSWER).chunks ?? []).flatMap((c) => [...c])),
    );
    const { session } = open(p, () => ({ body: g.body }));
    // everything but the last byte: the stream cannot have ended, since its last event is not complete
    g.push(wire.slice(0, -1));
    const it = session.send(turnInput(p.model))[Symbol.asyncIterator]();
    const first = await it.next();
    assert.deepEqual(first.value, { type: "text", text: "You have " }, p.wire);
    g.push(wire.slice(-1));
    g.end();
    const rest: DriverEvent[] = [];
    for (let r = await it.next(); !r.done; r = await it.next()) rest.push(r.value);
    assert.deepEqual(
      rest,
      [
        { type: "text", text: "two new leads." },
        { type: "usage", inputTokens: 180, outputTokens: 12, contextTokens: 180 },
        { type: "done" },
      ],
      p.wire,
    );
  }
});

test("parity: Vyre's tools reach the model by name on every key port", async () => {
  for (const p of PORTS) {
    const { session, requests } = open(p, () => keyWire(p.wire, ANSWER));
    await drain(session, p.model);
    assert.equal(requests.length, 1, p.wire);
    assert.deepEqual(toolNames(p.wire, requests[0]?.body), ["chat_post", "records_list"], p.wire);
  }
});

test("parity: the tool loop gives the same events and carries the result back on every key port", async () => {
  const want: DriverEvent[] = [
    { type: "thinking", text: "Checking " },
    { type: "thinking", text: "the records." },
    { type: "text", text: "Let me " },
    { type: "text", text: "look." },
    { type: "tool_call", id: "call_1", name: "records_list", input: { type: "lead", limit: 2 } },
    { type: "usage", inputTokens: 120, outputTokens: 30, contextTokens: 120 },
    { type: "tool_wait" },
    { type: "text", text: "You have " },
    { type: "text", text: "two new leads." },
    { type: "usage", inputTokens: 180, outputTokens: 12, contextTokens: 180 },
    { type: "done" },
  ];
  for (const p of PORTS) {
    const { session, requests } = open(p, (_r, n) => keyWire(p.wire, n === 0 ? LOOK : ANSWER));
    const got = await drain(session, p.model, (e, s) => {
      if (e.type === "tool_wait") s.sendToolResult("call_1", { ok: true, content: "Rivera Holdings; Acme Ltd" });
    });
    assert.deepEqual(got, want, p.wire);
    assert.equal(requests.length, 2, p.wire);
    const second = JSON.stringify(requests[1]?.body);
    assert.ok(second.includes("Rivera Holdings; Acme Ltd"), `${p.wire}: the tool result goes back to the model`);
    assert.ok(second.includes("records_list"), `${p.wire}: the call it answers goes back too`);
  }
});

test("parity: several calls in one step are one batch, answered in any order, on every key port", async () => {
  const two: FakeStep = {
    calls: [
      { id: "call_a", name: "records_list", input: { type: "lead" } },
      { id: "call_b", name: "chat_post", input: { text: "On it." } },
    ],
    inputTokens: 90,
    outputTokens: 20,
  };
  for (const p of PORTS) {
    const { session, requests } = open(p, (_r, n) => keyWire(p.wire, n === 0 ? two : ANSWER));
    const got = await drain(session, p.model, (e, s) => {
      if (e.type !== "tool_wait") return;
      s.sendToolResult("call_b", { ok: true, content: "posted" });
      s.sendToolResult("call_a", { ok: false, content: "no access to leads" });
    });
    assert.deepEqual(
      got
        .filter((e) => e.type === "tool_call" || e.type === "tool_wait")
        .map((e) => (e.type === "tool_call" ? e.id : e.type)),
      ["call_a", "call_b", "tool_wait"],
      p.wire,
    );
    assert.equal(got.at(-1)?.type, "done", p.wire);
    const second = JSON.stringify(requests[1]?.body);
    assert.ok(second.includes("posted") && second.includes("no access to leads"), `${p.wire}: both results go back`);
  }
});

test("parity: Stop in the middle of a stream ends the turn with no error and no done, on every key port", async () => {
  for (const p of PORTS) {
    const g = gate();
    const wire = new TextDecoder().decode(
      Uint8Array.from((keyWire(p.wire, ANSWER).chunks ?? []).flatMap((c) => [...c])),
    );
    const { session, requests } = open(p, () => ({ body: g.body }));
    // only the event that carries the first words: the rest of the reply is still on its way when Stop is pressed
    g.push(wire.slice(0, wire.indexOf("\n\n", wire.indexOf("You have ")) + 2));
    const got = await drain(session, p.model, (e, s) => {
      if (e.type === "text") void s.cancel();
    });
    assert.deepEqual(got, [{ type: "text", text: "You have " }], p.wire);
    assert.equal(requests[0]?.signal.aborted, true, `${p.wire}: the request is released`);
  }
});

test("parity: a message that arrives during a step is read before the next step, on every key port", async () => {
  for (const p of PORTS) {
    const { session, requests } = open(p, (_r, n) =>
      keyWire(p.wire, n === 0 ? ANSWER : { text: ["Noted, Acme first."], inputTokens: 200, outputTokens: 6 }),
    );
    let injected = false;
    const got = await drain(session, p.model, (e, s) => {
      if (e.type === "text" && !injected) {
        injected = true;
        s.inject(msg(2, "dana", "Start with Acme."));
      }
    });
    assert.equal(requests.length, 2, `${p.wire}: the steering message earns another step`);
    assert.ok(JSON.stringify(requests[1]?.body).includes("Start with Acme."), p.wire);
    assert.deepEqual(got.filter((e) => e.type === "done").length, 1, `${p.wire}: one turn, one done`);
    assert.deepEqual(
      got.filter((e) => e.type === "text").map((e) => (e as { text: string }).text),
      ["You have ", "two new leads.", "Noted, Acme first."],
      p.wire,
    );
  }
});
