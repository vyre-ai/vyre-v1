// How fast a model wrote one step: said by Claude's program and by the key route only when the step was really timed, never worked out from a whole turn.
import test from "node:test";
import assert from "node:assert/strict";
import { createClaudeDecoder } from "../src/drivers/cli/index.ts";
import { ADAPTERS, createApiDriver } from "../src/drivers/api/index.ts";
import { MODELS, authorize, ctx, fakeFetch, fixture, gate, spec, turnInput } from "../src/drivers/api/testing.ts";
import { stepSpeed } from "../src/speed.ts";
import { createTurnEngine, scriptedProvider } from "../src/turn-engine/index.ts";
import type { EngineAgent, OpenThread, ResolvedAccount } from "../src/turn-engine/index.ts";
import type { DriverEvent } from "../src/turn-engine/types.ts";

const line = (event: unknown, parent: string | null = null): string => JSON.stringify({ type: "stream_event", parent_tool_use_id: parent, event });
const start = (id: string, parent: string | null = null): string => line({ type: "message_start", message: { id } }, parent);
const wrote = (tokens: number, parent: string | null = null): string => line({ type: "message_delta", delta: {}, usage: { output_tokens: tokens } }, parent);

test("claude: a step says how many tokens it wrote and how long that took", () => {
  let t = 0;
  const d = createClaudeDecoder(() => t);
  d.push(start("m1"));
  t = 800;
  // a helper's message in between is not this step's
  assert.deepEqual(d.push(start("s1", "toolu_a")), []);
  assert.deepEqual(d.push(wrote(900, "toolu_a")), []);
  t = 2000;
  assert.deepEqual(d.push(wrote(200)), [{ type: "speed", tokens: 200, ms: 2000 }]);
});

test("claude: a step that was not timed, or is too short to time, says no speed", () => {
  let t = 0;
  const d = createClaudeDecoder(() => t);
  assert.deepEqual(d.push(wrote(200)), [], "no start was seen");
  d.push(start("m1"));
  t = 100;
  assert.deepEqual(d.push(wrote(200)), [], "a tenth of a second says nothing about speed");
  d.push(start("m2"));
  t = 5000;
  assert.deepEqual(d.push(wrote(3)), [], "three tokens say nothing about speed");
});

test("a key: the step is timed from the first thing the provider sent to its end", async () => {
  let t = 1_000_000;
  const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
  const wire = fixture("anthropic-text").replace('"output_tokens":12}', '"output_tokens":300}');
  const cut = wire.indexOf("\n\n", wire.indexOf("Hello")) + 2;
  const g = gate();
  const f = fakeFetch(() => ({ body: g.body }));
  const session = await createApiDriver(ADAPTERS.anthropic, { authorize, context: () => ctx(), fetch: f.fetch, clock }).open(spec(MODELS.anthropic));
  const it = session.send(turnInput(MODELS.anthropic))[Symbol.asyncIterator]();
  const first = it.next();
  g.push(wire.slice(0, cut));
  const events: DriverEvent[] = [(await first).value as DriverEvent];
  t += 3000;
  g.push(wire.slice(cut));
  g.end();
  for (let r = await it.next(); !r.done; r = await it.next()) events.push(r.value);
  assert.deepEqual(events.filter((e) => e.type === "speed"), [{ type: "speed", tokens: 300, ms: 3000 }]);
});

test("hidden thinking leaves the speed out: nobody saw when it was written", () => {
  assert.equal(stepSpeed({ outputTokens: 900, reasoningTokens: 700, sawThinking: false, ms: 2000 }), null);
  assert.deepEqual(stepSpeed({ outputTokens: 900, reasoningTokens: 700, sawThinking: true, ms: 2000 }), { tokens: 900, ms: 2000 });
  assert.deepEqual(stepSpeed({ outputTokens: 900, sawThinking: false, ms: 2000 }), { tokens: 900, ms: 2000 });
});

const person = { kind: "person" as const, id: "dana" };
const agents = (): EngineAgent[] => [{ id: "intake", mode: "lead" }];
const thread = (): OpenThread => ({ id: "T", kind: "chat", starter: "dana", agents: agents() });
const account = (): ResolvedAccount => ({
  ref: "#Dana_Claude",
  driver: "claude_code",
  provider: "anthropic",
  kind: "subscription",
  payer: "dana",
  reason: "starter",
  itemId: "vit_1",
});

test("the turn engine keeps each timed step with the turn and says it as it happens, and a failing listener does not fail the turn", async () => {
  const p = scriptedProvider({ script: () => [{ type: "text", text: "Hi." }, { type: "speed", tokens: 300, ms: 2000 }, { type: "speed", tokens: 50, ms: 1000 }, { type: "done" }] });
  const said: Array<[number, number]> = [];
  const logged: string[] = [];
  const engine = createTurnEngine({
    log: (line) => void logged.push(line),
    holder: "host:s",
    openSession: p.openSession,
    resolveAccount: async () => account(),
    onSpeed: (_turn, w) => {
      said.push([w.tokens, w.ms]);
      throw new Error("db is locked");
    },
  });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person, body: "hello" });
  await engine.idle("T");
  assert.equal(engine.turns("T")[0]?.state, "completed");
  assert.deepEqual(said, [[300, 2000], [50, 1000]]);
  assert.equal(logged.filter((l) => l.includes("speed could not be kept")).length, 2);
  assert.deepEqual(engine.turns("T")[0]?.info?.writes?.map((w) => [w.tokens, w.ms]), said);
});
