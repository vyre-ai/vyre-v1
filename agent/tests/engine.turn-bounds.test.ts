// What bounds a turn that has no step cap (DESIGN-engine-2 part 12 item 8): the stuck watch (lib/stuck-rule.ts), which stops a loop that repeats, cycles or learns nothing new, and the checkpoint,
// a ceiling every turn has whether or not anyone set a spend cap. A long honest turn goes through both.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession, CHECKPOINT_CODE, STUCK_CODE } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import { authorize, fakeClock, fakeFetch, quiet, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { Recorded } from "../src/drivers/api/testing.ts";
import type { ProviderAdapter } from "../src/drivers/api/types.ts";
import type { DriverEvent } from "../src/turn-engine/types.ts";
import { createStuckWatch, fingerprint, sameStepRepeats, stepSignature, SAME_STEP_TIMES, turnCeiling } from "../../lib/stuck-rule.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];
const ANSWER: FakeStep = { text: ["All done."], inputTokens: 50, outputTokens: 3 };
const call = (id: string, input: Record<string, unknown>, inputTokens = 50, name = "records_list"): FakeStep => ({
  calls: [{ id, name, input }],
  inputTokens,
  outputTokens: 5,
});

function open(p: (typeof PORTS)[number], answer: (n: number) => FakeStep, store = createMemoryStore()) {
  const f = fakeFetch((_r, n) => keyWire(p.wire, answer(n)));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => quiet(), now: () => clock.now(), store }, spec(p.model));
  return { session, requests: f.requests as Recorded[], store };
}

/** A send with every tool call answered at once; `result(n)` is what call number n came back with. */
async function run(
  session: ReturnType<typeof open>["session"],
  model: string,
  result: (n: number) => string = () => "ok",
): Promise<DriverEvent[]> {
  const out: DriverEvent[] = [];
  const ids: string[] = [];
  let n = 0;
  for await (const e of session.send(turnInput(model))) {
    out.push(e);
    if (e.type === "tool_call") ids.push(e.id);
    if (e.type === "tool_wait") for (const id of ids.splice(0)) session.sendToolResult(id, { ok: true, content: result(n++) });
  }
  return out;
}
const code = (e: DriverEvent | undefined): string | undefined => (e as { code?: string } | undefined)?.code;

test("a long honest turn goes through: 120 different steps that each learn something finish, on every key port", async () => {
  for (const p of PORTS) {
    const { session, requests } = open(p, (n) => (n < 120 ? call(`call_${n}`, { type: "lead", limit: n + 1 }) : ANSWER));
    const events = await run(session, p.model, (n) => `rows ${n}`);
    assert.equal(requests.length, 121, `${p.wire}: 120 steps with a call and one to answer`);
    assert.equal(events.at(-1)?.type, "done", p.wire);
    assert.equal(events.filter((e) => e.type === "error").length, 0, `${p.wire}: no error, in particular no step limit`);
  }
});

test("the same call four times stops the turn as stuck: not done, and every result is in the log", async () => {
  for (const p of PORTS) {
    const { session, requests, store } = open(p, (n) => call(`call_${n}`, { type: "lead", limit: 3 }));
    const events = await run(session, p.model);
    assert.equal(requests.length, SAME_STEP_TIMES, `${p.wire}: stopped at the fourth step`);
    assert.equal(code(events.at(-1)), STUCK_CODE, p.wire);
    assert.ok(!events.some((e) => e.type === "done"), `${p.wire}: not finished`);
    const notice = events.find((e) => e.type === "block" && (e as { kind: string }).kind === "notice") as { payload: { code: string; text: string } } | undefined;
    assert.equal(notice?.payload.code, "stuck", p.wire);
    assert.match(notice!.payload.text, /same step 4 times within its last 12 \(records_list\)/, p.wire);
    const msgs = ([...store.rows.values()][0] ?? []).flatMap((r) => (r.kind === "msg" ? [r.msg] : []));
    assert.equal(msgs.filter((m) => m.role === "assistant" && m.calls.length > 0).length, 4, p.wire);
    assert.equal(msgs.filter((m) => m.role === "tool").length, 4, p.wire);
  }
});

test("one changing argument is not a way round it: a different limit each time with results that show nothing new stops at the 25th step, well before the checkpoint", async () => {
  for (const p of PORTS) {
    const { session, requests } = open(p, (n) => call(`call_${n}`, { type: "lead", limit: n + 1 }));
    const events = await run(session, p.model, () => "no more rows");
    assert.equal(code(events.at(-1)), STUCK_CODE, p.wire);
    assert.equal(requests.length, 26, `${p.wire}: the first result is new, the 25 after it are not`);
    assert.ok(requests.length < turnCeiling(p.model).steps / 4, p.wire);
  }
});

test("calls that differ only in a timestamp, a cursor or spacing are the same call", async () => {
  const p = PORTS[0]!;
  const { session, requests } = open(p, (n) => call(`call_${n}`, { q: n % 2 === 0 ? "new  leads" : " new leads ", timestamp: 1_000 + n, cursor: `c${n}` }));
  const events = await run(session, p.model, (n) => `page ${n}`);
  assert.equal(code(events.at(-1)), STUCK_CODE);
  assert.equal(requests.length, 4);
  assert.equal(fingerprint([{ name: "t", input: { a: 1, ts: 5 } }]), fingerprint([{ name: "t", input: { ts: 9, a: 1 } }]));
  assert.notEqual(fingerprint([{ name: "t", input: { a: 1 } }]), fingerprint([{ name: "t", input: { a: 2 } }]));
});

test("two calls that take turns (A B A B A B) stop the turn after the third round", async () => {
  for (const p of PORTS) {
    const { session, requests } = open(p, (n) => call(`call_${n}`, { n: n % 2 }, 50, n % 2 === 0 ? "records_list" : "chat_post"));
    const events = await run(session, p.model, (n) => `result ${n}`);
    assert.equal(code(events.at(-1)), STUCK_CODE, p.wire);
    assert.equal(requests.length, 6, `${p.wire}: ABABAB`);
    assert.match(((events.find((e) => e.type === "block") as { payload: { text: string } }).payload.text), /went round the same steps again and again \(records_list, chat_post\)/);
  }
});

test("a repeat that is not in a row still counts: the same call four times within twelve steps", async () => {
  const p = PORTS[0]!;
  const script: FakeStep[] = [0, 1, 2, 3, 4, 5, 6].map((i) => call(`c${i}`, i % 2 === 0 ? { type: "lead", limit: 3 } : { type: "deal", limit: i }));
  const { session, requests } = open(p, (n) => script[n] ?? ANSWER);
  const events = await run(session, p.model, (n) => `result ${n}`);
  assert.equal(code(events.at(-1)), STUCK_CODE);
  assert.equal(requests.length, 7, "the fourth lead call is the seventh step");
});

test("the checkpoint: a turn that never repeats stops at its ceiling, parked and not failed, and a second send goes on from the same log", async () => {
  const p = PORTS[0]!;
  const ceil = turnCeiling(p.model).steps;
  const { session, requests, store } = open(p, (n) => (n < ceil + 5 ? call(`call_${n}`, { type: "lead", limit: n + 1 }) : ANSWER));
  const events = await run(session, p.model, (n) => `rows ${n}`);
  assert.equal(code(events.at(-1)), CHECKPOINT_CODE);
  assert.equal(CHECKPOINT_CODE, "engine.checkpoint");
  assert.equal(requests.length, ceil, "stopped at the ceiling, before the next model call");
  assert.ok(!events.some((e) => e.type === "done"));
  const notice = events.find((e) => e.type === "block") as { payload: { code: string; text: string } };
  assert.equal(notice.payload.code, "checkpoint");
  assert.match(notice.payload.text, new RegExp(`has worked ${ceil} steps on this \\(last: records_list\\)\\. It stopped here to ask: continue\\?`));
  const rows = [...store.rows.values()][0] ?? [];
  assert.equal(rows.filter((r) => r.kind === "msg" && r.msg.role === "tool").length, ceil, "every step is in the log");
  // Continue: the same session, a new send, the same allowance again
  const more = await run(session, p.model, (n) => `more ${n}`);
  assert.equal(more.at(-1)?.type, "done");
  assert.equal(requests.length, ceil + 6, "five more steps and the answer, not the first steps again");
});

test("the checkpoint counts tokens too: two steps that read a million tokens each park the turn", async () => {
  const p = PORTS[0]!;
  const { session, requests } = open(p, (n) => call(`call_${n}`, { limit: n + 1 }, 1_000_000));
  const events = await run(session, p.model, (n) => `rows ${n}`);
  assert.equal(code(events.at(-1)), CHECKPOINT_CODE);
  assert.equal(requests.length, 2);
});

test("the watch is one function: a step of nothing is not a repeat, results are compared byte for byte, and fewer than 25 stale batches is fine", () => {
  assert.equal(SAME_STEP_TIMES, 4);
  assert.equal(sameStepRepeats(["a", "a", "a"]), false);
  assert.equal(sameStepRepeats(["a", "a", "a", "a"]), true);
  assert.equal(sameStepRepeats(["", "", "", ""]), false);
  assert.equal(stepSignature([{ name: "t", input: { a: 1, b: 2 } }]), stepSignature([{ name: "t", input: { b: 2, a: 1 } }]));
  const w = createStuckWatch();
  for (let i = 0; i < 24; i++) assert.equal(w.add({ calls: [{ name: "t", input: { i } }], results: ["same"] }), null, `batch ${i}`);
  assert.equal(w.add({ calls: [{ name: "t", input: { i: 99 } }], results: ["different"] }), null, "something new resets the count");
  assert.equal(createStuckWatch().add({ calls: [{ name: "t", input: {} }], results: [] }), null);
});

test("the ceiling is the person's rule when there is one: a lower one parks the turn there, none at all lets a long turn through, and the default stands when unset", async () => {
  const p = PORTS[0]!;
  const withRule = (ceiling: { steps: number; tokens: number; off: boolean } | undefined, store = createMemoryStore()) => {
    const f = fakeFetch((_r, n) => keyWire(p.wire, n < 230 ? call(`call_${n}`, { limit: n + 1 }) : ANSWER));
    const clock = fakeClock();
    const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
    const session = createLoopSession(port, { context: () => quiet(ceiling ? { ceiling } : {}), now: () => clock.now(), store }, spec(p.model));
    return { session, requests: f.requests as Recorded[] };
  };
  const low = withRule({ steps: 12, tokens: 2_000_000, off: false });
  assert.equal(code((await run(low.session, p.model, (n) => `rows ${n}`)).at(-1)), CHECKPOINT_CODE);
  assert.equal(low.requests.length, 12);
  const tokens = withRule({ steps: 1000, tokens: 150, off: false });
  assert.equal(code((await run(tokens.session, p.model, (n) => `rows ${n}`)).at(-1)), CHECKPOINT_CODE);
  assert.equal(tokens.requests.length, 3, "50 in and 5 out a step: the third step would be past 150");
  const none = withRule({ steps: 12, tokens: 150, off: true });
  const long = await run(none.session, p.model, (n) => `rows ${n}`);
  assert.equal(long.at(-1)?.type, "done");
  assert.equal(none.requests.length, 231, "past the default ceiling too, because a person removed it");
  const unset = withRule(undefined);
  assert.equal(code((await run(unset.session, p.model, (n) => `rows ${n}`)).at(-1)), CHECKPOINT_CODE);
  assert.equal(unset.requests.length, 200, "the default");
});
