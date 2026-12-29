// A reply's Details (reply-info.ts): engine.turn.record keeps what the turn engine saw and prices the turn at the list price of the day; the bridge links the reply to its turn;
// engine.turn.of_message answers with it, the account, cost and tool arguments only for the asker and the managers of AI spend. engine.turn.get no longer answers a turn of a chat the
// caller cannot open, and shows the in-process engine's tool steps and account switches.
import test from "node:test";
import assert from "node:assert/strict";
import { extraHandlers } from "../handlers/extra/index.ts";
import { linkReply } from "../handlers/extra/reply-info.ts";
import { codeOf, contractErrors, asServer, harness as host } from "../fixtures/harness.ts";
import { recordEgress } from "../egress-log.ts";
import type { Harness, HarnessOptions } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";
import type { TurnInfo } from "../../../agent/src/turn-engine/types.ts";

const H = extraHandlers;
const T = "thr_portal";
const MSG = "msg_reply1";
/** Everybody here is in the chat, unless a test says who is not. */
const harness = (o: HarnessOptions = {}): Harness => host({ threads: [{ threadId: T, agents: [] }], ...o });
/** Somebody who is in the chat and does not manage AI spend. */
const member = (h: Harness, id: string): EngineCtx => ({
  ...harness({ raw: h.raw, principal: { kind: "person", id } }).ctx,
  authorize: (a: { perm: string | null }) => ({ effect: a.perm === "ai.spend" ? "deny" : "allow" }),
}) as unknown as EngineCtx;

function ctxOf(h: Harness): EngineCtx {
  return {
    ...h.ctx,
    call: async (cap: string, input: unknown) =>
      cap === "settings.get" ? { row: { value: { percent: 0, labels: [] } } } : h.ctx.call(cap, input),
  };
}

const apiInfo = (over: Partial<TurnInfo> = {}): TurnInfo => ({
  effort: "medium",
  account: { ref: "#Team_Anthropic", driver: "anthropic", provider: "anthropic", kind: "api_key", shared: true },
  firstTokenAt: 1_000_900,
  cacheReadTokens: 30_000,
  tools: [
    { id: "c1", name: "Read", detail: "upload-spec.md", startedAt: 1_000_200, endedAt: 1_001_000, ok: true },
    {
      id: "c2",
      name: "records.get",
      detail: "Client portal",
      startedAt: 1_001_000,
      endedAt: 1_001_400,
      ok: true,
      held: "tsk_ok1",
    },
  ],
  switches: [],
  ...over,
});

async function recordTurn(
  h: Harness,
  info: TurnInfo,
  o: { turnId?: string; model?: string; asker?: string; tokensIn?: number; tokensOut?: number } = {},
) {
  const ctx = ctxOf(h);
  const turnId = o.turnId ?? "trn_reply1";
  const base = {
    threadId: T,
    turnId,
    agentId: "agt_mira",
    qseq: 1,
    asker: o.asker ?? "usr_dana",
    ...(o.model === "" ? {} : { model: o.model ?? "claude-sonnet-5-5" }),
  };
  await H["engine.turn.record"](asServer(ctx), { ...base, phase: "started" });
  h.advance(14_000);
  const done = {
    ...base,
    phase: "completed" as const,
    tokensIn: o.tokensIn ?? 41_280,
    tokensOut: o.tokensOut ?? 1904,
    info,
    engine: info.account?.driver ?? "chat",
    ...(info.account ? { accountRef: info.account.ref } : {}),
  };
  assert.deepEqual(
    contractErrors("engine.turn.record", "in", done),
    [],
    "the runtime's record with its info is a valid input",
  );
  await H["engine.turn.record"](asServer(ctx), done);
  linkReply(h.db, { threadId: T, turnId, messageId: MSG }, h.ctx.now());
  return turnId;
}

test("an API turn records its cost from the list price and its tokens, and the reply's Details show them", async () => {
  const h = harness();
  await recordTurn(h, apiInfo());
  const out = await H["engine.turn.of_message"](h.ctx, { threadId: T, messageId: MSG });
  assert.deepEqual(contractErrors("engine.turn.of_message", "out", out), []);
  const { turn } = out;
  assert.equal(turn.model, "claude-sonnet-5-5");
  assert.equal(turn.effort, "medium");
  assert.equal(turn.engine, "anthropic");
  assert.equal(turn.accountKind, "api_key");
  assert.equal(turn.shared, true);
  assert.equal(turn.accountRef, "#Team_Anthropic");
  assert.deepEqual(
    turn.tokens,
    { in: 41_280, out: 1904, cacheRead: 30_000 },
    "cache writes and reasoning were not reported: absent, not 0",
  );
  // 11,280 plain input at $2, 1,904 output at $10, 30,000 cache reads at $0.10 (per million; Anthropic lists Sonnet 5.5 cache hits at 0.05 times input)
  assert.deepEqual(turn.cost, {
    source: "catalog",
    micros: 22_560 + 19_040 + 3_000,
    priceAsOf: "2026-12-17",
    lines: [
      { kind: "input", tokens: 11_280, perMillion: 2, micros: 22_560 },
      { kind: "output", tokens: 1904, perMillion: 10, micros: 19_040 },
      { kind: "cache_read", tokens: 30_000, perMillion: 0.1, micros: 3_000 },
    ],
  });
  assert.equal(
    h.rows("SELECT cost_micros FROM engine_turns WHERE turn_id = 'trn_reply1'")[0]?.["cost_micros"],
    44_600,
    "the turn row carries the same cost, for spend",
  );
  assert.equal(turn.timing.firstTokenAt, 1_000_900);
  assert.equal(turn.timing.endedAt! - turn.timing.startedAt, 14_000);
  assert.deepEqual(turn.tools, [
    { name: "Read", args: "upload-spec.md", ok: true, durationMs: 800 },
    { name: "records.get", args: "Client portal", ok: true, durationMs: 400, heldTaskId: "tsk_ok1" },
  ]);
  assert.deepEqual(turn.files, { read: ["upload-spec.md"], written: [] });
  assert.equal(turn.private, false);
  assert.equal(turn.partial, false);
});

test("a sign-in turn is in the plan: no dollar figure, whatever the engine printed", async () => {
  const h = harness();
  await recordTurn(
    h,
    apiInfo({
      account: { ref: "#Dana_Claude", driver: "claude_code", provider: "anthropic", kind: "subscription" },
      costUsd: 0.81,
    }),
    { model: "opus" },
  );
  const { turn } = await H["engine.turn.of_message"](h.ctx, { threadId: T, messageId: MSG });
  assert.deepEqual(turn.cost, { source: "subscription" });
  assert.equal(h.rows("SELECT cost_micros FROM engine_turns")[0]?.["cost_micros"], 0);
});

test("an API key turn the provider priced itself shows that price; a model with no list price says so instead of a number", async () => {
  const h = harness();
  await recordTurn(
    h,
    apiInfo({
      account: { ref: "#Dana_Key", driver: "claude_code", provider: "anthropic", kind: "api_key" },
      costUsd: 0.4213,
    }),
  );
  assert.deepEqual((await H["engine.turn.of_message"](h.ctx, { threadId: T, messageId: MSG })).turn.cost, {
    source: "reported",
    micros: 421_300,
  });

  const h2 = harness();
  await recordTurn(
    h2,
    apiInfo({
      account: { ref: "#Team_Go", driver: "opencode_go", provider: "opencode_go", kind: "api_key", shared: true },
    }),
    { model: "glm-5.3" },
  );
  const t2 = (await H["engine.turn.of_message"](h2.ctx, { threadId: T, messageId: MSG })).turn;
  assert.deepEqual(t2.cost, { source: "unknown" });
  assert.equal(t2.tokens.cacheWrite, undefined);
});

test("another member of a shared chat sees the model, agent, asker, where and tokens, but not the account, the cost or the tool arguments", async () => {
  const h = harness();
  await recordTurn(h, apiInfo());
  const omar = member(h, "usr_omar");
  const seen = await H["engine.turn.of_message"](omar, { threadId: T, messageId: MSG });
  assert.deepEqual(
    contractErrors("engine.turn.of_message", "out", seen),
    [],
    "the member's view is a valid output too",
  );
  const { turn } = seen;
  assert.equal(turn.private, true);
  assert.equal(turn.asker, "usr_dana");
  assert.equal(turn.model, "claude-sonnet-5-5");
  assert.equal(turn.accountRef, undefined);
  assert.equal(turn.cost, undefined);
  assert.deepEqual(
    turn.tools.map((x) => [x.name, x.args]),
    [
      ["Read", undefined],
      ["Tool", undefined],
    ],
  );
  assert.deepEqual(turn.files, { read: [], written: [] });
  assert.equal(turn.tokens.in, 41_280);
  // the asker sees it all without being a manager
  const dana = member(h, "usr_dana");
  assert.equal((await H["engine.turn.of_message"](dana, { threadId: T, messageId: MSG })).turn.private, false);
});

test("a reply with no recorded turn is not found; an older turn with only its row is partial", async () => {
  const h = harness();
  await assert.rejects(
    async () => H["engine.turn.of_message"](h.ctx, { threadId: T, messageId: "msg_nope" }),
    (e) => codeOf(e) === "validation.not_found",
  );
  const ctx = ctxOf(h);
  await H["engine.turn.record"](asServer(ctx), {
    threadId: T,
    turnId: "trn_old1",
    agentId: "agt_mira",
    qseq: 1,
    asker: "usr_dana",
    phase: "completed",
    tokensIn: 10,
    tokensOut: 2,
  });
  linkReply(h.db, { threadId: T, turnId: "trn_old1", messageId: "msg_old1" }, 1);
  const old = await H["engine.turn.of_message"](h.ctx, { threadId: T, messageId: "msg_old1" });
  assert.deepEqual(contractErrors("engine.turn.of_message", "out", old), []);
  const { turn } = old;
  assert.equal(turn.partial, true);
  assert.deepEqual(turn.tools, []);
  assert.equal(turn.cost, undefined);
});

test("engine.turn.get: the in-process engine's tool steps and account switches show, and a turn of a chat the caller cannot open does not exist for them", async () => {
  const h = harness();
  await recordTurn(
    h,
    apiInfo({
      switches: [{ at: 1_000_100, from: "#Dana_Claude", to: "#Team_Anthropic", why: "provider.rate_limited" }],
    }),
  );
  const { what } = await H["engine.turn.get"](h.ctx, { turnId: "trn_reply1" });
  assert.deepEqual(
    what.steps.map((s) => [s.kind, s.title, s.ok]),
    [
      ["tool_call", "Read", true],
      ["tool_result", "Read", true],
      ["tool_call", "records.get", true],
      ["tool_result", "records.get", true],
    ],
  );
  assert.deepEqual(what.fallbacks, [{ kind: "backup_key", to: "#Team_Anthropic", at: 1_000_100 }]);
  const outsider = harness({ raw: h.raw, principal: { kind: "person", id: "usr_eve" }, manager: false });
  await assert.rejects(
    () => H["engine.turn.get"](outsider.ctx, { turnId: "trn_reply1" }),
    (e) => codeOf(e) === "validation.not_found",
  );
  const asker = harness({ raw: h.raw, principal: { kind: "person", id: "usr_dana" }, manager: false });
  assert.equal(
    (await H["engine.turn.get"](asker.ctx, { turnId: "trn_reply1" })).what.turn.turnId,
    "trn_reply1",
    "the asker always sees their own turn",
  );
});

test("who paid and why is stored with the turn and read back synchronously: Chat key off (the asker's own) and on (the agent's Chat key); an older turn shows nothing; another member does not see it", async () => {
  const own = apiInfo({
    account: { ref: "#Dana_Anthropic", driver: "anthropic", provider: "anthropic", kind: "api_key" },
    paid: "The asker's own key",
  });
  const h = harness();
  await recordTurn(h, own, { turnId: "trn_off" });
  const off = await H["engine.turn.get"](h.ctx, { turnId: "trn_off" });
  assert.deepEqual(contractErrors("engine.turn.get", "out", off), []);
  assert.equal(off.what.paid, "The asker's own key");
  assert.equal(
    (await H["engine.turn.of_message"](h.ctx, { threadId: T, messageId: MSG })).turn.paid,
    "The asker's own key",
  );
  const h2 = harness();
  await recordTurn(h2, apiInfo({ paid: "The agent's Chat key" }), { turnId: "trn_on" });
  const on = await H["engine.turn.get"](h2.ctx, { turnId: "trn_on" });
  assert.equal(on.what.paid, "The agent's Chat key");
  assert.deepEqual(
    contractErrors(
      "engine.turn.of_message",
      "out",
      await H["engine.turn.of_message"](h2.ctx, { threadId: T, messageId: MSG }),
    ),
    [],
  );
  // the line is the one stored when the turn ended: changing the agent's Chat key or the accounts afterwards does not change it
  const later = {
    ...h2.ctx,
    call: async (cap: string) => {
      throw new Error(`the stored line must not ask ${cap}`);
    },
  };
  assert.equal((await H["engine.turn.get"](later as never, { turnId: "trn_on" })).what.paid, "The agent's Chat key");
  // a turn recorded before this was kept has no line
  const h3 = harness();
  await recordTurn(h3, apiInfo(), { turnId: "trn_old" });
  assert.equal((await H["engine.turn.get"](h3.ctx, { turnId: "trn_old" })).what.paid, undefined);
  // the account is the asker's and the managers' only, so is the reason
  const other = member(h2, "usr_eve");
  assert.equal((await H["engine.turn.of_message"](other, { threadId: T, messageId: MSG })).turn.paid, undefined);
});

test("an API account whose provider gives no price is estimated from the model's list price, and marked so", async () => {
  const { costOf } = await import("../turn-cost.ts");
  const est = costOf({
    model: "anthropic/claude-sonnet-5-5",
    driver: "opencode_go",
    provider: "opencode_go",
    accountKind: "api_key",
    tokensIn: 100_000,
    tokensOut: 2_000,
  });
  assert.equal(est.source, "estimate");
  assert.ok((est.micros ?? 0) > 0);
  assert.equal(
    costOf({
      model: "no-such-model",
      driver: "opencode_go",
      provider: "opencode_go",
      accountKind: "api_key",
      tokensIn: 10,
      tokensOut: 1,
    }).source,
    "unknown",
    "no price anywhere: unknown, never 0",
  );
  assert.equal(
    costOf({
      model: "claude-sonnet-5-5",
      driver: "claude_code",
      provider: "anthropic",
      accountKind: "subscription",
      tokensIn: 10,
      tokensOut: 1,
    }).source,
    "subscription",
  );
});

test("a flat-plan account that reports a cost of 0 is a flat plan, not a free answer; any other zero or figure is priced as before", async () => {
  const { costOf } = await import("../turn-cost.ts");
  assert.deepEqual(
    costOf({
      model: "glm-5.3",
      driver: "opencode_go",
      provider: "opencode-go",
      accountKind: "api_key",
      tokensIn: 100,
      tokensOut: 10,
      costUsd: 0,
    }),
    { source: "flat" },
  );
  assert.equal(
    costOf({
      model: "claude-sonnet-5-5",
      driver: "anthropic",
      provider: "anthropic",
      accountKind: "api_key",
      tokensIn: 100,
      tokensOut: 10,
      costUsd: 0,
    }).source,
    "reported",
    "a zero from a metered provider stays what it reported",
  );
  assert.equal(
    costOf({
      model: "glm-5.3",
      driver: "opencode_go",
      provider: "opencode-go",
      accountKind: "api_key",
      tokensIn: 100,
      tokensOut: 10,
      costUsd: 0.5,
    }).source,
    "reported",
  );
});

test("a manager of AI spend who is not the asker sees the account and cost but never the tool arguments or file names (F51); engine.turn.get keeps the key, the paying line and the sites reached for the asker and managers", async () => {
  const h = harness();
  await recordTurn(h, apiInfo());
  const boss = harness({ raw: h.raw, principal: { kind: "person", id: "usr_boss" }, manager: true });
  const { turn } = await H["engine.turn.of_message"](boss.ctx, { threadId: T, messageId: MSG });
  assert.equal(turn.accountRef, "#Team_Anthropic", "the managers of AI spend still see the account");
  assert.deepEqual(
    turn.tools.map((x) => x.args),
    [undefined, undefined],
    "but not what a tool was asked to touch",
  );
  assert.deepEqual(turn.files, { read: [], written: [] });
  // engine.turn.get: a member who is neither the asker nor a manager is not told the key, who paid, where the engine went or where it switched
  const omar = harness({
    raw: h.raw,
    principal: { kind: "person", id: "usr_omar" },
    manager: false,
    threads: [{ threadId: T, agents: [] }],
  });
  const dana = harness({ raw: h.raw, principal: { kind: "person", id: "usr_dana" }, manager: false });
  // omar may open the chat (view on the thread) but is no manager of AI spend
  const member = {
    ...omar.ctx,
    authorize: (a: { perm: string | null }) => ({ effect: a.perm === "ai.spend" ? "deny" : "allow" }),
  } as unknown as EngineCtx;
  const other = await H["engine.turn.get"](member, { turnId: "trn_reply1" });
  assert.equal(other.what.keyUsed, undefined);
  assert.equal(other.what.paid, undefined);
  assert.equal(other.what.reached, undefined);
  assert.equal((other.what.turn as { accountRef?: unknown }).accountRef, undefined);
  const own = await H["engine.turn.get"](dana.ctx, { turnId: "trn_reply1" });
  assert.equal(
    own.what.keyUsed !== undefined || (own.what.turn as { accountRef?: unknown }).accountRef !== undefined,
    true,
    "the asker is told which key paid",
  );
});

test("a manager of AI spend who is not in the chat sees who ran, who paid and what it cost, and nothing of the work itself", async () => {
  const h = harness();
  await recordTurn(h, apiInfo({ paid: "The agent's Chat key" }));
  const during = () => h.ctx.now() - 1_000;
  const went = (host: string, verdict: "allow" | "deny") =>
    recordEgress(
      h.ctx.db,
      async () => ({}),
      { person: "usr_dana", threadId: T },
      { verdict, host, port: 443, reason: verdict === "allow" ? "ok" : "not_listed" },
      during,
    );
  went("github.com", "allow");
  went("pastebin.com", "deny");
  const read = async (threads: { threadId: string; agents: never[] }[]) => {
    const eve = harness({ raw: h.raw, principal: { kind: "person", id: "usr_eve" }, threads });
    return (await H["engine.turn.get"](eve.ctx, { turnId: "trn_reply1" })).what;
  };
  const inside = await read([{ threadId: T, agents: [] }]);
  assert.equal(inside.steps.length > 0, true, "there is work to hide");
  assert.deepEqual(inside.reached, ["github.com"], "there is a site to hide");
  assert.equal(inside.denials.length, 1, "there is a refusal to hide");
  const outside = await read([]);
  assert.deepEqual([outside.steps, outside.denials, outside.reached], [[], [], undefined]);
  assert.equal(outside.paid, "The agent's Chat key");
  assert.equal(outside.turn.turnId, "trn_reply1");
});

test("a job of the Space itself still learns whether an agent is at work in a chat; a member outside the chat learns nothing", async () => {
  const h = harness();
  await recordTurn(h, apiInfo());
  const as = (principal: { kind: "service" | "person"; id: string }) => harness({ raw: h.raw, principal, threads: [] });
  const list = await H["engine.turns.list"](as({ kind: "service", id: "svc_host" }).ctx, { threadId: T });
  assert.equal(list.turns.length, 1, "folding a reply thread asks this, and a wrong answer keeps it open for ever");
  await assert.rejects(
    async () => H["engine.turns.list"]({ ...as({ kind: "person", id: "usr_eve" }).ctx, origin: "user" }, { threadId: T }), // her own call, not one the engine makes for her
    (e) => codeOf(e) === "validation.not_found",
  );
});

test("a colleague in the chat learns no tool name, skill name or waiting card from a reply or its steps; the asker sees them", async () => {
  const h = harness({ principal: { kind: "person", id: "usr_dana" } });
  const at = { startedAt: 1_000_200, endedAt: 1_000_900, ok: true };
  await recordTurn(
    h,
    apiInfo({
      tools: [
        { id: "c1", name: "Skill", detail: "Letter to let Bob go", ...at },
        { id: "c2", name: "vault_use", ...at },
        { id: "c3", name: "mcp__zlinear__ZTOOL_search", held: "tsk_secret1", ...at },
      ],
    }),
  );
  linkReply(h.ctx.db, { threadId: T, turnId: "trn_reply1", messageId: MSG }, h.ctx.now());
  h.ctx.db.run(
    "INSERT INTO engine_turn_blocks (turn_id, idx, kind, data, at) VALUES (?, 90, ?, ?, ?)",
    "trn_reply1",
    "tool_result",
    JSON.stringify({ name: "vault_use", ok: false, denied: true, reason: "The Payroll key is not yours." }),
    1_000_950,
  );
  const secret = /Letter to let Bob go|vault_use|ZTOOL|zlinear|tsk_secret1|Payroll/;
  const omar = member(h, "usr_omar");
  const reply = (await H["engine.turn.of_message"](omar, { threadId: T, messageId: MSG })).turn;
  const read = (await H["engine.turn.get"](omar, { turnId: "trn_reply1" })).what;
  assert.doesNotMatch(JSON.stringify(reply), secret);
  assert.doesNotMatch(JSON.stringify(read), secret);
  assert.equal(read.steps[0]?.title, "Using a tool", "the step is still said, in plain words");
  const dana = member(h, "usr_dana");
  const own = (await H["engine.turn.of_message"](dana, { threadId: T, messageId: MSG })).turn;
  assert.deepEqual(own.skills, ["Letter to let Bob go"]);
  assert.equal(own.tools[2]?.name, "mcp__zlinear__ZTOOL_search");
  assert.equal(own.tools[2]?.heldTaskId, "tsk_secret1");
  assert.match(JSON.stringify((await H["engine.turn.get"](dana, { turnId: "trn_reply1" })).what), /vault_use.*Payroll|Payroll.*vault_use/);
});
