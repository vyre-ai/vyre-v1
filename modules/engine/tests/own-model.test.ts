// Each agent answers with its own model (design part 26): this chat's pick, else the person's own choice for that agent, else what the agent starts with; with no account or a full one, the agent's second model.
import test from "node:test";
import assert from "node:assert/strict";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { accountResolve } from "../handlers/accounts.ts";
import { myModelGet, myModelSet } from "../handlers/my-model.ts";
import { rememberPick } from "../last-pick.ts";
import { recordModelLimit } from "../handlers/usage.ts";
import { contractErrors, harness, NOW } from "../fixtures/harness.ts";

const prov = (id: string, key: string, o: Record<string, unknown> = {}) => ({
  id,
  providerKey: key,
  name: id,
  connection: "api_key",
  scope: "mine",
  handle: `#${id}`,
  itemId: `vit_${id}`,
  engine: key,
  spaceMayUse: false,
  state: "ok",
  ...o,
});
const CLAUDE = prov("Claude", "anthropic");
const GPT = prov("Gpt", "openai");

function setup(
  o: {
    providers?: readonly unknown[];
    agent?: Record<string, unknown>;
    member?: Record<string, unknown>;
    policy?: Record<string, unknown>;
    label?: string;
  } = {},
) {
  const h = harness();
  const calls: string[] = [];
  const routes: Record<string, () => unknown> = {
    "providers.list": () => ({ providers: o.providers ?? [CLAUDE, GPT] }),
    "threads.get": () => ({
      thread: { starter: "usr_dana", label: o.label, agents: [{ agentId: "agt_1", ...(o.member ?? {}) }] },
    }),
    "agents.get": () => ({
      agent: {
        accountPolicy: "asker",
        model: "claude-sonnet-5-5",
        fallbackModel: "gpt-5",
        ...(o.agent ?? {}),
      },
    }),
    "engine.policy.get": () => ({ allowedAccounts: "any", ...(o.policy ?? {}) }),
    "engine.defaults.get": () => ({ fallback: [] }),
    "engine.placement.decide": () => ({ placement: "host" }),
    "spaces.get": () => ({ space: { kind: "team" } }),
  };
  const ctx = {
    ...h.ctx,
    principal: { kind: "agent", id: "agt_1" },
    actingFor: "usr_dana",
    call: async (cap: string) => {
      calls.push(cap);
      const f = routes[cap];
      if (!f) throw new Error(`unexpected call ${cap}`);
      return f();
    },
  } as unknown as Ctx;
  const ask = (more: Record<string, unknown> = {}) =>
    accountResolve(ctx, { threadId: "thr_1", agentId: "agt_1", askerId: "usr_dana", ...more });
  /** The person themselves, for the two capabilities they call. */
  const me = { ...h.ctx, call: ctx.call } as typeof h.ctx;
  return { h, ask, me, calls };
}

test("a last pick made for another agent does not touch this one: it answers with its own model", async () => {
  const s = setup();
  rememberPick(s.h.db, "usr_dana", "agt_other", { model: "gpt-5", provider: "openai", effort: null }, 1);
  const r = await s.ask();
  assert.equal(r.accountRef, "#Claude");
  assert.equal(r.model, "claude-sonnet-5-5");
  assert.equal(r.useModel, undefined);
  assert.equal(r.modelFallback, undefined);
  assert.ok(!s.calls.includes("engine.set_model"));
});

test("my own choice for an agent beats what it starts with, and clearing it goes back", async () => {
  const s = setup();
  await myModelSet(s.me, { agentId: "agt_1", model: "gpt-5-mini", provider: "openai" });
  const got = await myModelGet(s.me, { agentId: "agt_1" });
  assert.deepEqual(got, { model: "gpt-5-mini", provider: "openai" });
  assert.deepEqual(contractErrors("engine.my_model.get", "out", got), []);
  const r = await s.ask();
  assert.equal(r.accountRef, "#Gpt");
  assert.equal(r.useModel, "gpt-5-mini");
  await myModelSet(s.me, { agentId: "agt_1" });
  assert.deepEqual(await myModelGet(s.me, { agentId: "agt_1" }), {});
  assert.equal((await s.ask()).model, "claude-sonnet-5-5");
});

test("my choice is mine: it does not move another person, and it needs an agent I can see", async () => {
  const s = setup();
  await myModelSet(s.me, { agentId: "agt_1", model: "gpt-5-mini" });
  const sam = await s.ask({ askerId: "usr_sam" });
  assert.equal(sam.useModel, undefined);
  assert.ok(s.calls.includes("agents.get"));
});

test("a model kept for this chat beats my choice", async () => {
  const s = setup({ member: { model: "claude-haiku-5-5" } });
  await myModelSet(s.me, { agentId: "agt_1", model: "gpt-5-mini" });
  const r = await s.ask();
  assert.equal(r.model, "claude-haiku-5-5");
  assert.equal(r.useModel, undefined);
});

test("no account for the agent's model: its second model answers, and the answer says so", async () => {
  const s = setup({ providers: [GPT] });
  const r = await s.ask();
  assert.equal(r.accountRef, "#Gpt");
  assert.deepEqual(r.modelFallback, { from: "claude-sonnet-5-5", to: "gpt-5" });
});

test("a shared account is full: the second model answers", async () => {
  const s = setup({
    providers: [{ ...CLAUDE, scope: "shared", uses: { teamChats: { who: "everyone" } }, capped: true }, GPT],
  });
  const r = await s.ask();
  assert.equal(r.accountRef, "#Gpt");
  assert.deepEqual(r.modelFallback, { from: "claude-sonnet-5-5", to: "gpt-5", why: "full" });
});

test("only the model is full: the second model answers", async () => {
  const s = setup();
  recordModelLimit(s.h.db, "#Claude", "claude-sonnet-5-5", undefined, NOW);
  const r = await s.ask();
  assert.equal(r.accountRef, "#Gpt");
  assert.equal((r.modelFallback as { why?: string } | undefined)?.why, "full");
});

test("my choice has no account: the agent's second model answers", async () => {
  const s = setup({ providers: [GPT] });
  await myModelSet(s.me, { agentId: "agt_1", model: "claude-opus-5-6" });
  const r = await s.ask();
  assert.deepEqual(r.modelFallback, { from: "claude-opus-5-6", to: "gpt-5" });
});

test("neither model can be paid for: it stops and asks, as before", async () => {
  const s = setup({ providers: [] });
  const r = await s.ask();
  assert.equal(r.accountRef, null);
  assert.equal((r as { why?: string }).why, "no_account");
});

test("a model the person picked for this chat is never swapped for the second one", async () => {
  const s = setup({ providers: [GPT], member: { model: "claude-haiku-5-5" } });
  const r = await s.ask();
  assert.equal(r.modelFallback, undefined);
  assert.equal(r.accountRef, null);
});

test("an agent cannot choose my model for me", async () => {
  const s = setup();
  const agent = { ...s.me, principal: { kind: "agent", id: "agt_1" } } as typeof s.me;
  await assert.rejects(() => myModelSet(agent, { agentId: "agt_1", model: "gpt-5" }), /Only a person/);
  assert.deepEqual(await myModelGet(s.me, { agentId: "agt_1" }), {});
});

/** Each account lists only its own maker's model, as a tested account does. */
const LISTED = [
  { ...CLAUDE, models: ["claude-sonnet-5-5"] },
  { ...GPT, models: ["gpt-5"] },
];
const onGpt = (r: { accountRef: string | null; model?: unknown }) => {
  assert.equal(r.accountRef, "#Gpt");
  assert.equal(r.model, "gpt-5");
};

for (const [name, providers] of [
  ["listed", LISTED],
  ["unlisted", [CLAUDE, GPT]],
] as const) {
  test(`agent tied to a Claude key whose model is full: the second model runs on an account that has it (${name})`, async () => {
    const s = setup({ providers, agent: { accountPolicy: "key", accountKey: "#Claude" } });
    recordModelLimit(s.h.db, "#Claude", "claude-sonnet-5-5", undefined, NOW);
    onGpt(await s.ask());
  });

  test(`chat with a Claude account and no model, model full: the second model does not go to Claude (${name})`, async () => {
    const s = setup({ providers, member: { accountRef: "#Claude" } });
    recordModelLimit(s.h.db, "#Claude", "claude-sonnet-5-5", undefined, NOW);
    onGpt(await s.ask());
  });

  test(`only an OpenAI key in the backup list: the Claude model is not sent to it (${name})`, async () => {
    const s = setup({ providers: [providers[1]], agent: { accountFallback: ["#Gpt"] } });
    const r = await s.ask();
    onGpt(r);
    assert.deepEqual(r.modelFallback, { from: "claude-sonnet-5-5", to: "gpt-5" });
  });
}

test("a router account serves another maker's model: it is not passed over", async () => {
  const s = setup({ providers: [prov("Router", "openrouter"), GPT], agent: { accountFallback: ["#Router"] } });
  // the agent's list names a key of their own that they did not choose here, so a turn gets it with a question for them
  const r = await s.ask({ mayAsk: true });
  assert.equal(r.accountRef, "#Router");
  assert.equal(r.needsYes, true);
  assert.equal(r.model, "claude-sonnet-5-5");
});

test("a model the Space does not allow cannot be chosen for an agent", async () => {
  const s = setup({ policy: { allowedModels: ["claude-sonnet-5-5"] } });
  await assert.rejects(() => myModelSet(s.me, { agentId: "agt_1", model: "gpt-5" }), /not allowed/);
  assert.deepEqual(await myModelGet(s.me, { agentId: "agt_1" }), {});
});

test("the Space refuses another maker even when the call leaves the maker out or names the wrong one", async () => {
  const s = setup({ policy: { allowedProviders: ["anthropic"] } });
  for (const provider of [undefined, "anthropic"])
    await assert.rejects(
      () => myModelSet(s.me, { agentId: "agt_1", model: "gpt-5", ...(provider ? { provider } : {}) }),
      /not allowed/,
    );
  await myModelSet(s.me, { agentId: "agt_1", model: "claude-sonnet-5-5" });
  assert.equal((await myModelGet(s.me, { agentId: "agt_1" })).model, "claude-sonnet-5-5");
});

// The Space's AI rule holds for the second model too: nothing of the chat goes to a company or model the Space does not allow.
for (const [rule, policy] of [
  ["companies", { allowedProviders: ["anthropic"] }],
  ["models", { allowedModels: ["claude-sonnet-5-5"] }],
] as const) {
  test(`the Space limits ${rule}: a full Claude model does not move to a second model it does not allow`, async () => {
    const s = setup({ policy });
    recordModelLimit(s.h.db, "#Claude", "claude-sonnet-5-5", undefined, NOW);
    const r = await s.ask();
    assert.notEqual(r.accountRef, "#Gpt");
    assert.equal(r.modelFallback, undefined);
  });

  test(`the Space limits ${rule}: with no Claude account the second model is not used`, async () => {
    const s = setup({ providers: [GPT], policy });
    const r = await s.ask();
    assert.equal(r.accountRef, null);
    assert.equal((r as { why?: string }).why, "no_account");
    assert.equal(r.modelFallback, undefined);
  });
}

test("a shared key that serves a model the Space does not allow is not swapped in for it either", async () => {
  const shared = { ...GPT, scope: "shared", uses: { teamChats: { who: "everyone" } }, models: ["gpt-5"] };
  const s = setup({ providers: [shared], policy: { allowedModels: ["claude-sonnet-5-5"] } });
  await assert.rejects(() => s.ask(), /only allows these models/);
});

test("a kind of chat limited to one company keeps the second model out too", async () => {
  const s = setup({
    providers: [GPT],
    policy: { labelProviders: { confidential: ["anthropic"] } },
    label: "confidential",
  });
  const r = await s.ask();
  assert.equal(r.accountRef, null);
});

test("a second model the Space allows is still used, however the sign-in spells its company", async () => {
  const s = setup({
    providers: [prov("Code", "codex", { connection: "subscription" })],
    policy: { allowedProviders: ["anthropic", "openai"] },
  });
  const r = await s.ask();
  assert.equal(r.accountRef, "#Code");
  assert.equal(r.model, "gpt-5");
});

test("my choice saved before the Space stopped allowing it is not used", async () => {
  const policy: Record<string, unknown> = {};
  const s = setup({ policy });
  await myModelSet(s.me, { agentId: "agt_1", model: "gpt-5-mini", provider: "openai" });
  policy.allowedProviders = ["anthropic"];
  const r = await s.ask();
  assert.equal(r.accountRef, "#Claude");
  assert.equal(r.model, "claude-sonnet-5-5");
  assert.equal(r.useModel, undefined);
});

// An account nobody's rule allows never answers, also when it is the only key there is, whatever chose it.
const SHARED = { ...GPT, scope: "shared", uses: { teamChats: { who: "everyone" } } };
const NO_SECOND = { fallbackModel: undefined };
const anthropicOnly = { allowedProviders: ["anthropic"] };

test("the only key is from a company the Space does not allow: nothing answers, and the person reads which rule", async () => {
  const s = setup({ providers: [{ ...SHARED, models: ["gpt-5"] }], agent: NO_SECOND, policy: anthropicOnly });
  await assert.rejects(() => s.ask(), /only allows anthropic/);
});

test("an account the rule blocks is passed over for one it allows", async () => {
  const cheap = { ...prov("Router", "openrouter"), scope: "shared", uses: { teamChats: { who: "everyone" } } };
  const s = setup({
    providers: [cheap, { ...CLAUDE, scope: "shared", uses: { teamChats: { who: "everyone" } } }],
    agent: NO_SECOND,
    policy: anthropicOnly,
  });
  const r = await s.ask();
  assert.equal(r.accountRef, "#Claude");
});

test("a key's own model is swapped in only when the Space allows that model", async () => {
  const s = setup({
    providers: [{ ...SHARED, models: ["gpt-5", "gpt-5-mini"] }],
    agent: NO_SECOND,
    policy: { allowedModels: ["claude-sonnet-5-5", "gpt-5-mini"] },
  });
  const r = await s.ask();
  assert.equal((r.modelFallback as { to?: string } | undefined)?.to, "gpt-5-mini");
});

test("the list of models that could run never names one the rule blocks", async () => {
  const s = setup({
    providers: [{ ...SHARED, models: ["gpt-5", "gpt-5-mini"] }],
    member: { model: "claude-haiku-5-5" },
    policy: { allowedModels: ["claude-haiku-5-5", "gpt-5-mini"] },
  });
  const r = await s.ask();
  assert.deepEqual((r as { servedModels?: string[] }).servedModels, ["gpt-5-mini"]);
});
