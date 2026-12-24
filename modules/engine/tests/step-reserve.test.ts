// The money side of a step's reservation: the door holds the ceiling for the chat, the step's own row is written with the project the door stamped, an unpriced model is reserved at the dearest price and
// settled at that figure, and only a plan skips the door (its tokens are still a row).
import test from "node:test";
import assert from "node:assert/strict";
import { recordOneShot, stepReserve } from "../step-reserve.ts";
import type { Door, StepRecord } from "../step-reserve.ts";
import { costCeilingMicros, costOf, dearestPrice, DEFAULT_MAX_OUTPUT_TOKENS, isPlan, unlistedMicros } from "../turn-cost.ts";
import { costMicrosOf } from "../runtime.ts";
import { forgetLocalNames } from "../turn-cost.ts";
import type { HostResolver } from "../turn-cost.ts";

const KEY = { kind: "api_key", driver: "anthropic", provider: "anthropic" };
const spend = { stepId: "stp_1", turnId: "trn_1", threadId: "thr_a", asker: "usr_dana", agentId: "agt_max", model: "claude-opus-5-5", maxOutputTokens: 1000, promptTokens: 500 };
const USED = { inputTokens: 500, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** An in-memory door: the project comes from the chat once, it holds what is reserved and refuses past a limit. */
function door(limit = Infinity): { door: Door<string>; log: string[] } {
  const log: string[] = [];
  return {
    log,
    door: {
      reserve: async (r) => {
        log.push(`reserve ${r.ceilingMicros} ${r.thread} ${r.asker} ${r.lifeMs}`);
        if (r.ceilingMicros > limit) return { ok: false, hit: "over" };
        return {
          ok: true,
          project: "prj_1",
          settle: async (actual, record) => {
            await record(actual, "prj_1");
            log.push(`settle ${actual}`);
            return Math.max(0, actual - r.ceilingMicros);
          },
          release: () => void log.push("release"),
        };
      },
    },
  };
}
const line = (hit: string): string => `Budget ${hit}.`;

test("the door holds the ceiling for the chat and the step's own row is written with the door's project", async () => {
  const d = door();
  const rows: StepRecord[] = [];
  const r = await stepReserve(d.door, { account: KEY, line, record: (x) => rows.push(x) })(spend);
  assert.equal(r.ok, true);
  if (r.ok) await r.settle(USED);
  // ceiling: 1000 out at 20 plus 500 in at 4 per million = 22,000; real: 100 out at 20 plus 500 in at 4 = 4,000
  assert.deepEqual(d.log, ["reserve 22000 thr_a usr_dana 1800000", "settle 4000"]);
  assert.deepEqual(rows, [{ stepId: "stp_1", turnId: "trn_1", threadId: "thr_a", asker: "usr_dana", agentId: "agt_max", micros: 4000, project: "prj_1", usage: USED }]);
});

test("a step that wrote nothing is released and writes no row", async () => {
  const d = door();
  const rows: StepRecord[] = [];
  const r = await stepReserve(d.door, { account: KEY, line, record: (x) => rows.push(x) })(spend);
  if (r.ok) await r.release();
  assert.deepEqual(d.log, ["reserve 22000 thr_a usr_dana 1800000", "release"]);
  assert.deepEqual(rows, []);
});

test("a refusal says why, in the door's own line", async () => {
  const r = await stepReserve(door(10).door, { account: KEY, line })(spend);
  assert.deepEqual(r, { ok: false, message: "Budget over." });
});

test("an unlisted model on a key is reserved at its provider's dearest price and settled on the reported usage at that price, never at the ceiling", async () => {
  const d = door();
  const dear = dearestPrice("anthropic");
  const short = dearestPrice("anthropic", false);
  assert.ok(dearestPrice("openai").out > dearestPrice("openai", false).out, "the hold covers the long-prompt rates too (OpenAI's pro tier doubles over 272k)");
  const r = await stepReserve(d.door, { account: KEY, line })({ ...spend, model: "no-such-model" });
  assert.equal(r.ok, true);
  const reserved = Math.round(1000 * dear.out + 500 * dear.in);
  const settled = Math.round(500 * short.in + 100 * short.out);
  assert.ok(settled > 0 && settled < reserved);
  assert.equal(settled, unlistedMicros("anthropic", 500, 100));
  if (r.ok) await r.settle(USED);
  assert.deepEqual(d.log, [`reserve ${reserved} thr_a usr_dana 1800000`, `settle ${settled}`]);
});

test("an OpenAI step reserves and settles at OpenAI's own price, with cached input at its rate", async () => {
  const OPENAI = { kind: "api_key", driver: "openai", provider: "openai" };
  const d = door();
  const r = await stepReserve(d.door, { account: OPENAI, line })({ ...spend, model: "gpt-6.1-sol" });
  assert.equal(r.ok, true);
  // gpt-6.1-sol: $2 in, $0.10 cached, $10 out per million. Ceiling: 1000 out plus a 500 prompt = 10,000 + 1,000
  if (r.ok) await r.settle({ inputTokens: 1000, outputTokens: 100, cacheReadTokens: 800, cacheWriteTokens: 0 });
  // real: 200 plain in at 2 = 400, 800 cached at 0.1 = 80, 100 out at 10 = 1,000
  assert.deepEqual(d.log, ["reserve 11000 thr_a usr_dana 1800000", "settle 1480"]);
  assert.equal(costCeilingMicros("gpt-6.1-sol", 1000, OPENAI, 300_000), 10_000 * 1.5 + 300_000 * 4, "over 272,000 prompt tokens the long rates apply");
});

test("Gemini and Grok steps are priced from their own pages, and a routed OpenRouter model is estimated at its vendor's price", () => {
  const g = costOf({ model: "gemini-3.1-pro-preview", provider: "google", driver: "google", accountKind: "api_key", tokensIn: 1000, tokensOut: 100 });
  assert.deepEqual([g.source, g.micros], ["catalog", 2_000 + 1_200]);
  const x = costOf({ model: "grok-4.6", provider: "xai", driver: "xai", accountKind: "api_key", tokensIn: 1000, tokensOut: 100 });
  assert.deepEqual([x.source, x.micros], ["catalog", 2_000 + 600]);
  assert.equal(costOf({ model: "grok-4.6", provider: "xai", accountKind: "api_key", tokensIn: 250_000, tokensOut: 1000 }).micros, 250_000 * 4 + 1000 * 12, "over 200k the whole request is at the long rate");
  const routed = costOf({ model: "anthropic/claude-sonnet-5-5", provider: "openrouter", accountKind: "api_key", tokensIn: 1000, tokensOut: 100 });
  assert.deepEqual([routed.source, routed.micros], ["estimate", 2_000 + 1_000]);
  assert.equal(costOf({ model: "gpt-6.1-sol", provider: "openai", accountKind: "api_key", tokensIn: 100, tokensOut: 10, costUsd: 0.5 }).micros, 500_000, "the provider's own figure wins");
});

test("only a plan skips the door, and its step is still a row at 0", async () => {
  const d = door();
  const rows: StepRecord[] = [];
  const r = await stepReserve(d.door, { account: { ...KEY, kind: "subscription" }, line, record: (x) => rows.push(x) })(spend);
  assert.equal(r.ok, true);
  if (r.ok) await r.settle(USED);
  assert.deepEqual(d.log, []);
  assert.deepEqual(rows, [{ stepId: "stp_1", turnId: "trn_1", threadId: "thr_a", asker: "usr_dana", agentId: "agt_max", micros: 0, project: undefined, usage: USED }]);
});

test("the ceiling is never 0 on a key: an unlisted model and a bad maxTokens both reserve something", () => {
  const dear = dearestPrice("anthropic");
  assert.equal(costCeilingMicros("no-such-model", 1000, KEY), Math.round(1000 * dear.out));
  assert.ok(dearestPrice("openai").out < dearestPrice().out + 1, "an unlisted OpenAI model is read against OpenAI, not the whole table");
  assert.equal(costCeilingMicros("claude-opus-5-5", 0, KEY), Math.round(DEFAULT_MAX_OUTPUT_TOKENS * 20));
  assert.equal(costCeilingMicros("claude-opus-5-5", Number.NaN, KEY), Math.round(DEFAULT_MAX_OUTPUT_TOKENS * 20));
  assert.equal(costCeilingMicros("claude-opus-5-5", undefined as unknown as number, KEY), Math.round(DEFAULT_MAX_OUTPUT_TOKENS * 20));
  assert.equal(costCeilingMicros("claude-opus-5-5", 1000, { ...KEY, kind: "subscription" }), 0);
});

test("an API-key account is never read as a plan: a missing kind, driver or provider still reserves and settles real money", async () => {
  for (const account of [{ kind: "api_key", driver: "openai", provider: "openai" }, { driver: "openai", provider: "openai" }, { provider: "openai" }, {}]) {
    assert.equal(isPlan(account), false);
    const d = door();
    const r = await stepReserve(d.door, { account, line })({ ...spend, model: "gpt-4o-mini" });
    assert.equal(r.ok, true);
    if (r.ok) await r.settle({ inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 });
    assert.equal(d.log.length, 2, "the door was asked");
    assert.ok(Number(d.log[1]!.split(" ")[1]) > 0, "and settled above zero");
  }
  // gpt-4o-mini on an OpenAI key: $0.15 in, $0.60 out per million
  const d = door();
  const r = await stepReserve(d.door, { account: { kind: "api_key", driver: "openai", provider: "openai" }, line })({ ...spend, model: "gpt-4o-mini" });
  if (r.ok) await r.settle({ inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 });
  assert.deepEqual(d.log, ["reserve 675 thr_a usr_dana 1800000", "settle 210"]);
  // a subscription, a flat plan and a keyless local server are not money
  for (const plan of [{ kind: "subscription" }, { driver: "opencode_go", kind: "api_key" }, { provider: "ollama", kind: "api_key", keyless: true, base: "http://127.0.0.1:11434/v1" }, { kind: "api_key", keyless: true, base: "http://192.168.1.20:8080/v1" }, { kind: "api_key", keyless: true, base: "http://localhost:1234" }]) assert.equal(isPlan(plan), true);
});

test("the turn-end total of an API-key turn is real money too: a listed model at its price, an unlisted one at its provider's dearest, a plan at 0", () => {
  const turn = (model: string): never => ({ model, tokensIn: 1000, tokensOut: 100, startedAt: Date.UTC(2026, 11, 17), info: {} }) as never;
  const key = { kind: "api_key", driver: "openai", provider: "openai" } as never;
  assert.equal(costMicrosOf(turn("gpt-4o-mini"), key), 210);
  assert.ok(costMicrosOf(turn("not-a-model"), key) > 210, "never 0 for an unlisted model on a key");
  assert.ok(costMicrosOf(turn("gpt-4o-mini"), null) > 0, "no account on record is a key, not a plan");
  assert.equal(costMicrosOf(turn("gpt-4o-mini"), { kind: "subscription", driver: "codex", provider: "openai" } as never), 0);
  assert.equal(costMicrosOf(turn("whatever"), { kind: "api_key", driver: "opencode_go", provider: "opencode_go" } as never), 0, "a flat plan settles at 0");
});

test("a dated price row applies by itself on its day, and a gateway model is priced only in its own vendor's table", () => {
  const at = (iso: string) => costOf({ model: "gemini-3.8-flash", provider: "google", driver: "google", accountKind: "api_key", tokensIn: 1_000_000, tokensOut: 1_000_000, at: Date.parse(iso) }).micros;
  assert.equal(at("2026-12-31T23:59:59Z"), 750_000 + 3_750_000, "through 31 Dec");
  assert.equal(at("2027-01-01T00:00:00Z"), 1_500_000 + 7_500_000, "from 1 Jan");
  assert.equal(costCeilingMicros("gemini-3.8-flash", 1000, { kind: "api_key", provider: "google" }, 0, Date.parse("2027-02-01")), 7_500);
  const gw = (model: string) => costOf({ model, provider: "openrouter", driver: "openrouter", accountKind: "api_key", tokensIn: 1000, tokensOut: 100 });
  assert.equal(gw("anthropic/claude-sonnet-5-5").micros, 3_000);
  assert.equal(gw("openai/claude-sonnet-5-5").source, "unknown", "a name found in another vendor's table is not priced as it");
  assert.equal(gw("claude-sonnet-5-5").source, "unknown", "a gateway name with no vendor is not looked up everywhere");
});

test("a dated row keeps the cache-write rate of the row it replaces, and takes its own when it has one", async () => {
  const { priceFor } = await import("../turn-cost.ts");
  const before = priceFor("gemini-3.8-flash", "google", "google", Date.parse("2026-12-20"));
  const after = priceFor("gemini-3.8-flash", "google", "google", Date.parse("2027-02-01"));
  assert.deepEqual([before?.price.in, after?.price.in, after?.price.cacheRead], [0.75, 1.5, 0.15]);
});

test("a keyless account is free only on this computer or its private network; a keyed one, a remote one or one named local is a key and is metered", async () => {
  for (const key of [
    { provider: "local", kind: "api_key", driver: "openai", base: "https://llm.example.com/v1" },
    { provider: "local", kind: "api_key", keyless: false, base: "http://127.0.0.1:11434/v1" },
    { provider: "custom", kind: "api_key", keyless: true, base: "https://llm.example.com/v1" },
    { provider: "custom", kind: "api_key", keyless: true, base: "http://8.8.8.8:8080" },
    { provider: "custom", kind: "api_key", keyless: true },
    { provider: "custom", kind: "api_key", keyless: true, base: "http://ollama.example.test:11434" },
  ]) {
    assert.equal(isPlan(key), false, JSON.stringify(key));
    const d = door();
    const r = await stepReserve(d.door, { account: key, line })({ ...spend, model: "some-model" });
    assert.equal(r.ok, true);
    if (r.ok) await r.settle(USED);
    assert.equal(d.log.length, 2, "the door was asked");
    assert.ok(Number(d.log[1]!.split(" ")[1]) > 0, "and real money was settled");
  }
  assert.equal(costMicrosOf({ model: "some-model", tokensIn: 100, tokensOut: 10, info: {} } as never, { kind: "api_key", provider: "local", driver: "openai", keyless: false, base: "https://llm.example.com/v1" } as never) > 0, true);
});

const NAMES: Record<string, string[] | Error> = {
  "ollama.lan": ["192.168.1.9"],
  "host.docker.internal": ["127.0.0.1", "::1"],
  "mixed.lan": ["192.168.1.9", "8.8.8.8"],
  "public.example.test": ["93.184.216.34"],
  "gone.lan": new Error("ENOTFOUND"),
  "empty.lan": [],
};
const resolverFor = (asked: string[]): HostResolver => async (host) => {
  asked.push(host);
  const a = NAMES[host];
  if (a === undefined || a instanceof Error) throw a ?? new Error("ENOTFOUND");
  return a;
};
/** One step on a keyless account at this host name: how many calls the door saw (0: free, 2: reserved and settled). */
async function stepAt(name: string, o: { now?: () => number; resolve?: HostResolver }): Promise<number> {
  const d = door();
  const r = await stepReserve(d.door, { account: { kind: "api_key", provider: "custom", keyless: true, base: `http://${name}:11434/v1` }, line, ...o })({ ...spend, model: "llama" });
  assert.equal(r.ok, true);
  if (r.ok) await r.settle(USED);
  return d.log.length;
}

test("a keyless server given by name is free only when the name answers with private addresses alone, looked up once", async () => {
  forgetLocalNames();
  const asked: string[] = [];
  const o = { now: () => 1_000, resolve: resolverFor(asked) };
  assert.equal(await stepAt("ollama.lan", o), 0, "a name that answers with a private address is a local server");
  assert.equal(await stepAt("host.docker.internal", o), 0);
  assert.equal(await stepAt("ollama.lan", o), 0);
  assert.deepEqual(asked, ["ollama.lan", "host.docker.internal"], "each name is looked up once");
  const { resolveLocalBase, isLocalBase } = await import("../turn-cost.ts");
  const resolve = resolverFor(asked);
  assert.equal(await resolveLocalBase("http://ollama.lan:11434", { now: 5 * 60_000, resolve }), true);
  assert.equal(asked.length, 2, "still kept after five minutes");
  assert.equal(isLocalBase("http://ollama.lan:11434", 5 * 60_000), true);
  assert.equal(isLocalBase("http://ollama.lan:11434", 11 * 60_000), false, "isLocalBase honours the expiry itself when it is given the time");
  NAMES["ollama.lan"] = ["8.8.8.8"];
  try {
    assert.equal(await resolveLocalBase("http://ollama.lan:11434", { now: 11 * 60_000, resolve }), false, "after ten minutes it is looked up again, and a name that now points public is a key");
    assert.equal(asked.length, 3);
  } finally {
    NAMES["ollama.lan"] = ["192.168.1.9"];
  }
  for (const name of ["mixed.lan", "public.example.test", "gone.lan", "empty.lan", "unknown.lan"]) assert.equal(await stepAt(name, { now: () => 2_000, resolve: resolverFor(asked) }), 2, `${name} is a key and is metered`);
  assert.equal(costMicrosOf({ model: "llama", tokensIn: 100, tokensOut: 10, info: {} } as never, { kind: "api_key", provider: "custom", driver: "openai", keyless: true, base: "http://mixed.lan:1/v1" } as never) > 0, true);
});

test("a named host is free only with a clock, and each opener's lookup is its own: one without a lookup cannot borrow another's answer", async () => {
  forgetLocalNames();
  const asked: string[] = [];
  const resolve = resolverFor(asked);
  assert.equal(await stepAt("ollama.lan", { resolve }), 2, "no time given: the answer could not be kept or lapse, so the name is a key");
  assert.deepEqual(asked, [], "and it is not even looked up");
  assert.equal(await stepAt("ollama.lan", { now: () => 1_000, resolve }), 0);
  assert.equal(await stepAt("ollama.lan", { now: () => 1_500 }), 0, "the answer the first opener found is kept for the name");
  forgetLocalNames();
  assert.equal(await stepAt("ollama.lan", { now: () => 1_000 }), 2, "with no lookup of its own a named host is a key");
});

test("a name that could not be resolved, or answered with a public address, is not looked up again for thirty seconds", async () => {
  forgetLocalNames();
  const asked: string[] = [];
  const resolve = resolverFor(asked);
  const { resolveLocalBase } = await import("../turn-cost.ts");
  for (const host of ["gone.lan", "public.example.test"]) {
    const url = `http://${host}:1/v1`;
    assert.equal(await resolveLocalBase(url, { now: 1_000, resolve }), false);
    assert.equal(await resolveLocalBase(url, { now: 20_000, resolve }), false, "inside the thirty seconds: no new lookup");
    assert.equal(await resolveLocalBase(url, { now: 40_000, resolve }), false);
  }
  assert.deepEqual(asked, ["gone.lan", "gone.lan", "public.example.test", "public.example.test"], "asked again once the thirty seconds had passed");
});

test("a one-shot job's step is written as a one_shot cost row on the Space for the person it ran for, not as a step of a turn it does not have", async () => {
  const calls: Array<[string, unknown]> = [];
  await recordOneShot(async (cap, input) => void calls.push([cap, input]))({ stepId: "b_1", turnId: "trn_x", threadId: "oneshot_1", asker: "usr_dana", agentId: "memory-upkeep", micros: 42, project: null, usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } } as StepRecord);
  assert.deepEqual(calls, [["engine.spend.charge", { projectId: null, micros: 42, reason: "one_shot", personId: "usr_dana" }]]);
});

test("a refusal carries the reason the door gives for it, and none when it gives none", async () => {
  const ask = (code?: (hit: string) => string | undefined) =>
    stepReserve(door(1).door, { account: KEY, line, ...(code ? { code } : {}) })(spend);
  assert.deepEqual(await ask((hit) => `engine.${hit}`), { ok: false, message: "Budget over.", code: "engine.over" });
  assert.deepEqual(await ask(() => undefined), { ok: false, message: "Budget over." });
  assert.deepEqual(await ask(), { ok: false, message: "Budget over." });
});

test("one connection that answers two chats asks the door for the chat, person and agent of each step", async () => {
  const asked: unknown[] = [];
  const rows: StepRecord[] = [];
  const free: Door<string> = {
    reserve: async (r) => {
      asked.push([r.thread, r.asker, r.agentId]);
      return { ok: true, project: r.thread === "thr_project" ? "prj_1" : null, settle: async (n, record) => (await record(n, r.thread === "thr_project" ? "prj_1" : null), 0), release: () => {} };
    },
  };
  const reserve = stepReserve(free, { account: KEY, line, record: (x) => rows.push(x) });
  for (const [threadId, asker, agentId] of [["thr_private", "usr_dana", "agt_max"], ["thr_project", "usr_ben", "agt_ada"], ["thr_private", "usr_dana", "agt_max"]] as const) {
    const r = await reserve({ ...spend, threadId, asker, agentId });
    if (r.ok) await r.settle(USED);
  }
  assert.deepEqual(asked, [["thr_private", "usr_dana", "agt_max"], ["thr_project", "usr_ben", "agt_ada"], ["thr_private", "usr_dana", "agt_max"]]);
  assert.deepEqual(rows.map((r) => [r.threadId, r.project]), [["thr_private", null], ["thr_project", "prj_1"], ["thr_private", null]]);
});
