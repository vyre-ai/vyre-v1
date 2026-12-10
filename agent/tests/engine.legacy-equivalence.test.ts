// The one-engine cut (slice 1) claims to change no behaviour on the key route. This file holds it to that: the same scripted exchange is fed through the old entry point, main's
// agent/src/drivers/api/session.ts frozen at bf31c73037 (agent/src/engine/testing/legacy-key-session.ts), and through today's createApiSession (the key port under the engine loop),
// and the two must give the same events in the same order and send the same requests, byte for byte (url, method, headers, body), on each of the three wires.
import test from "node:test";
import assert from "node:assert/strict";
import { createApiSession } from "../src/drivers/api/session.ts";
import type { SessionContext } from "../src/drivers/api/session.ts";
import { createApiSession as createLegacySession } from "../src/engine/testing/legacy-key-session.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { Recorded, Script } from "../src/drivers/api/testing.ts";
import type { ProviderAdapter } from "../src/drivers/api/types.ts";
import type { DriverEvent, EngineSession, StoredMessage } from "../src/turn-engine/types.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];

const LOOK: FakeStep = {
  thinking: ["Checking ", "the records."],
  text: ["Let me ", "look."],
  calls: [{ id: "call_1", name: "records_list", input: { type: "lead", limit: 2 } }],
  inputTokens: 120,
  outputTokens: 30,
};
const TWO: FakeStep = {
  calls: [
    { id: "call_a", name: "records_list", input: { type: "lead" } },
    { id: "call_b", name: "chat_post", input: { text: "On it." } },
  ],
  inputTokens: 90,
  outputTokens: 20,
};
const ANSWER: FakeStep = { text: ["You have ", "two new leads."], inputTokens: 180, outputTokens: 12 };
const NOTED: FakeStep = { text: ["Noted, Acme first."], inputTokens: 200, outputTokens: 6 };

interface Exchange {
  name: string;
  /** The n-th answer of the stand-in vendor. */
  answer(wire: KeyWire, n: number): Script;
  /** What the person (or the tool runner) does when an event arrives: made afresh for each run, so no state carries from one run to the next. */
  react?(): (e: DriverEvent, s: EngineSession) => void;
  history?: StoredMessage[];
  context?: Partial<SessionContext>;
}

const EXCHANGES: Exchange[] = [
  { name: "one reply", answer: (w) => keyWire(w, ANSWER) },
  {
    name: "the tool loop",
    answer: (w, n) => keyWire(w, n === 0 ? LOOK : ANSWER),
    react: () => (e, s) => {
      if (e.type === "tool_wait") s.sendToolResult("call_1", { ok: true, content: "Rivera Holdings; Acme Ltd" });
    },
  },
  {
    name: "two calls in one step, answered out of order, one refused",
    answer: (w, n) => keyWire(w, n === 0 ? TWO : ANSWER),
    react: () => (e, s) => {
      if (e.type !== "tool_wait") return;
      s.sendToolResult("call_b", { ok: true, content: "posted" });
      s.sendToolResult("call_a", { ok: false, content: "no access to leads" });
    },
  },
  {
    name: "a message that arrives during a step",
    answer: (w, n) => keyWire(w, n === 0 ? ANSWER : NOTED),
    react: () => {
      let once = false;
      return (e, s) => {
        if (e.type === "text" && !once) {
          once = true;
          s.inject(msg(2, "dana", "Start with Acme."));
        }
      };
    },
  },
  {
    name: "a 503 before the first byte is retried",
    answer: (w, n) => (n === 0 ? { status: 503, text: '{"error":{"message":"overloaded"}}' } : keyWire(w, ANSWER)),
  },
  {
    name: "a 400 ends the turn with the vendor's plain refusal",
    answer: () => ({ status: 400, text: '{"error":{"message":"bad request: tools[0] is malformed"}}' }),
  },
  {
    name: "a longer thread with an earlier agent reply",
    answer: (w) => keyWire(w, ANSWER),
    history: [
      msg(1, "dana", "Who are my newest leads?"),
      msg(2, "agent_1", "Looking now.", "agent"),
      msg(3, "dana", "And which came first?"),
    ],
  },
];

/** What crossed the wire, as text: the signal (an object of each run) and `at` (the real time the stand-in saw it) are left out; the waits are compared on the fake clock. */
const wireOf = (r: Recorded): string =>
  JSON.stringify({ url: r.url, method: r.method, headers: r.headers, body: JSON.stringify(r.body) });

async function run(
  make: typeof createApiSession,
  p: (typeof PORTS)[number],
  x: Exchange,
): Promise<{ events: string[]; requests: string[]; waits: number[] }> {
  const f = fakeFetch((_r, n) => x.answer(p.wire, n));
  const react = x.react?.() ?? (() => undefined);
  const clock = fakeClock();
  const session = make(
    {
      adapter: p.adapter,
      account: { ref: "#Team_Key" },
      base: p.adapter.defaultBase,
      fetch: f.fetch,
      authorize,
      clock,
      context: () => ctx(x.context),
      random: () => 0.5,
    },
    spec(p.model),
  );
  const events: string[] = [];
  for await (const e of session.send(turnInput(p.model, x.history ?? [msg(1, "dana", "Who are my newest leads?")]))) {
    events.push(JSON.stringify(e));
    react(e, session);
  }
  await session.close();
  return { events, requests: f.requests.map(wireOf), waits: clock.sleeps };
}

for (const x of EXCHANGES) {
  test(`equivalence with main's session.ts: ${x.name}, on every key port`, async () => {
    for (const p of PORTS) {
      const old = await run(createLegacySession as unknown as typeof createApiSession, p, x);
      const now = await run(createApiSession, p, x);
      assert.ok(old.events.length > 0 && old.requests.length > 0, `${p.wire}: the exchange ran`);
      assert.deepEqual(now.events, old.events, `${p.wire}: the same events in the same order`);
      assert.deepEqual(now.requests, old.requests, `${p.wire}: the same requests, byte for byte`);
      assert.deepEqual(now.waits, old.waits, `${p.wire}: the same waits before a retry`);
    }
  });
}

