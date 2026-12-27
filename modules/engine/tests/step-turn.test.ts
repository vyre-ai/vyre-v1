// An automation's AI step turn (engine.step_turn). A scripted session stands in for the model vendor; accounts, policy, agents and memory are scripted capabilities. Real SQLite for the meters.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { STEP_AGENT, setMinuteForTests, stepTurn } from "../step-turn.ts";
import type { StepTurnIn } from "../step-turn.ts";
import { bindStepOpen } from "../projections.ts";
import { capsSet, pauseAll, usageQuery } from "../handlers/spend.ts";
import { saveTested } from "../live-models.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";

type Prov = {
  id: string;
  handle?: string;
  itemId: string;
  name: string;
  providerKey: string;
  connection: "subscription" | "api_key" | "local_model";
  scope: "mine" | "shared";
  engine: string;
  spaceMayUse: boolean;
  state: "ok" | "needs_sign_in" | "failing";
  uses?: Record<string, unknown>;
  capped?: boolean;
};
const key = (over: Partial<Prov> = {}): Prov => ({
  id: "prv_1",
  handle: "#Mine_Anthropic",
  itemId: "vit_1",
  name: "Mine Anthropic",
  providerKey: "anthropic",
  connection: "api_key",
  scope: "mine",
  engine: "anthropic",
  spaceMayUse: false,
  state: "ok",
  ...over,
});
const team = (over: Partial<Prov> = {}): Prov =>
  key({ id: "prv_t", handle: "#Team_Key", itemId: "vit_t", name: "Team key", scope: "shared", ...over });
const sub = (over: Partial<Prov> = {}): Prov =>
  key({
    id: "prv_s",
    handle: "#My_Claude",
    itemId: "vit_c",
    name: "My Claude",
    providerKey: "claude-code",
    connection: "subscription",
    engine: "claude-code",
    spaceMayUse: true,
    ...over,
  });
const answer: DriverEvent[] = [
  { type: "text", text: "Hello " },
  { type: "text", text: "there." },
  { type: "usage", inputTokens: 40, outputTokens: 7 },
  { type: "done" },
];

function scene(
  o: {
    principal?: Harness["ctx"]["principal"];
    providers?: Prov[];
    script?: readonly DriverEvent[];
    agent?: Record<string, unknown>;
    facts?: string[];
    policy?: "any" | "company";
    limits?: { allowedModels?: string[]; allowedProviders?: string[] };
    extra?: Record<string, (input: unknown) => unknown>;
  } = {},
) {
  const h = harness({ principal: o.principal ?? { kind: "person", id: "usr_dana" } });
  const provider = scriptedProvider({ script: o.script ?? answer });
  bindStepOpen(provider.openSession);
  const seen: string[] = [];
  const base = h.ctx.call;
  h.ctx.call = async (cap: string, input: unknown): Promise<unknown> => {
    seen.push(cap);
    if (cap === "providers.list") return { providers: o.providers ?? [key()] };
    if (cap === "engine.policy.get")
      return {
        allowedAccounts: o.policy ?? "any",
        allowedModels: o.limits?.allowedModels ?? [],
        allowedProviders: o.limits?.allowedProviders ?? [],
      };
    if (cap === "agents.get")
      return {
        agent: {
          agentId: "agt_intake",
          name: "Intake",
          role: "You answer intake questions.",
          model: "claude-sonnet-5-5",
          accountPolicy: "asker",
          status: "awake",
          ...(o.agent ?? {}),
        },
      };
    if (cap === "memory.facts.list") return { facts: (o.facts ?? []).map((text) => ({ text })) };
    if (o.extra?.[cap]) return o.extra[cap]!(input);
    if (cap === "engine.defaults.get") return { fallback: [] };
    return base(cap, input);
  };
  return { h, provider, seen };
}
const run = (h: Harness, over: Partial<StepTurnIn> = {}) =>
  stepTurn(h.ctx, { prompt: "Say hello.", runId: "run_1", stepId: "ask", idempotencyKey: "run_1:ask:1", ...over });
afterEach(() => {
  bindStepOpen(null);
  setMinuteForTests(60_000);
});

test("a Personal turn runs on the owner's own key with no tools, and returns the answer, the key by handle and the model", async () => {
  const { h, provider } = scene();
  const out = await run(h);
  assert.deepEqual(out, {
    text: "Hello there.",
    keyUsed: "#Mine_Anthropic",
    modelUsed: "anthropic",
    tokensIn: 40,
    tokensOut: 7,
  });
  const spec = provider.specs[0]!;
  assert.equal(spec.tools, "none");
  assert.equal(spec.asker, "usr_dana");
  assert.equal(spec.agent.id, STEP_AGENT);
  assert.deepEqual(
    [spec.account?.ref, spec.account?.driver, spec.account?.payer, spec.account?.kind],
    ["#Mine_Anthropic", "anthropic", "usr_dana", "api_key"],
  );
  assert.equal(provider.sessions[0]!.closed, true, "the session is given back");
  assert.equal(provider.sessions[0]!.inputs[0]!.trigger?.body, "Say hello.");
  assert.deepEqual(provider.sessions[0]!.inputs[0]!.history, []);
});

test("a Personal turn prefers the owner's subscription sign-in over an API key", async () => {
  const { h, provider } = scene({ providers: [key(), sub()] });
  const out = await run(h);
  assert.equal(out.keyUsed, "#My_Claude");
  assert.equal(provider.specs[0]!.account?.driver, "claude_code");
});

test("a Personal turn pays with the owner's main key first and the key they named as backup last, whichever is listed first", async () => {
  const main = key({ id: "prv_m", handle: "#Main", itemId: "vit_m", name: "Main" });
  const spare = key({ id: "prv_b", handle: "#Spare", itemId: "vit_b", name: "Spare" });
  const closed = sub({ spaceMayUse: false });
  const defaults = (...refs: string[]) => ({
    "engine.defaults.get": () => ({ fallback: refs.map((accountRef) => ({ accountRef })) }),
  });
  for (const providers of [
    [closed, main, spare],
    [closed, spare, main],
  ]) {
    const { h } = scene({ providers, extra: defaults("#Spare") });
    assert.equal((await run(h)).keyUsed, "#Main");
  }
  const broken = scene({ providers: [spare, { ...main, state: "failing" }], extra: defaults("#Spare") });
  assert.equal((await run(broken.h)).keyUsed, "#Spare", "the backup pays when the main key cannot");
  // naming an account as backup opens nothing that an automation may not use
  const chats = team({ uses: { teamChats: { who: "everyone" } } });
  const other = key({ id: "prv_o", handle: "#OpenAI", itemId: "vit_o", providerKey: "openai", engine: "openai" });
  const shut = scene({ providers: [chats, closed], extra: defaults("#Team_Key", "#My_Claude") });
  assert.equal(codeOf(await run(shut.h).catch((e: unknown) => e)), "provider.auth_failed");
  const wrong = scene({ providers: [other], extra: defaults("#OpenAI") });
  assert.equal(codeOf(await run(wrong.h, { agentId: "agt_intake" }).catch((e: unknown) => e)), "provider.auth_failed");
  // a step that names its key keeps to it
  const kept = scene({ providers: [{ ...main, state: "failing" }, spare], extra: defaults("#Spare") });
  assert.equal(codeOf(await run(kept.h, { keyId: "#Main" }).catch((e: unknown) => e)), "provider.auth_failed");
  // and so does an agent that has its own key
  const own = scene({
    providers: [{ ...main, state: "failing" }, spare],
    agent: { accountPolicy: "key", accountKey: "#Main" },
    extra: defaults("#Spare"),
  });
  assert.equal(codeOf(await run(own.h, { agentId: "agt_intake" }).catch((e: unknown) => e)), "provider.auth_failed");
});

test("a subscription the Space may not use, a broken key and no key at all are refused, naming what to add", async () => {
  for (const providers of [
    [],
    [sub({ spaceMayUse: false })],
    [key({ state: "failing" })],
    [key({ state: "needs_sign_in" })],
  ]) {
    const { h, provider } = scene({ providers });
    await assert.rejects(run(h), (e) => {
      assert.equal(codeOf(e), "provider.auth_failed");
      assert.match((e as { error: { message: string } }).error.message, /AI account/);
      assert.match((e as { error: { message: string } }).error.message, /AI settings/);
      return true;
    });
    assert.equal(provider.specs.length, 0, "nothing was opened");
  }
});

test("a step key picks the account, and the backup covers a key that is not there", async () => {
  const { h } = scene({ providers: [key(), key({ id: "prv_2", handle: "#Other", itemId: "vit_2" })] });
  assert.equal((await run(h, { keyId: "#Other", idempotencyKey: "k2" })).keyUsed, "#Other");
  assert.equal(
    (await run(h, { keyId: "#Missing", backupKeyId: "#Other", idempotencyKey: "k3" })).keyUsed,
    "#Other",
    "the backup is used when the key is not there",
  );
  await assert.rejects(
    run(h, { keyId: "#Missing", idempotencyKey: "k4" }),
    (e) => codeOf(e) === "provider.auth_failed",
  );
});

test("a key named by provider id, Vault item id or name is the account with that handle", async () => {
  const { h } = scene({
    providers: [key({ id: "prv_other", handle: "#Other", itemId: "vit_other", name: "Other key" }), key()],
  });
  assert.equal((await run(h, { keyId: "prv_other", idempotencyKey: "p1" })).keyUsed, "#Other");
  assert.equal((await run(h, { keyId: "vit_other", idempotencyKey: "p2" })).keyUsed, "#Other");
  assert.equal((await run(h, { keyId: "Other key", idempotencyKey: "p3" })).keyUsed, "#Other");
  assert.equal(
    (await run(h, { keyId: "prv_nope", backupKeyId: "prv_1", idempotencyKey: "p4" })).keyUsed,
    "#Mine_Anthropic",
  );
});

test("a Space automation runs as its service on a Space-shared key only", async () => {
  const svc = { kind: "service" as const, id: "svc_abc" };
  const ok = scene({ principal: svc, providers: [team(), key()] });
  const out = await run(ok.h, { keyId: "#Team_Key" });
  assert.equal(out.keyUsed, "#Team_Key");
  assert.equal(ok.provider.specs[0]!.asker, "svc_abc");
  assert.equal(ok.provider.specs[0]!.account?.payer, "svc_abc");
  const mine = scene({ principal: svc, providers: [key()] });
  await assert.rejects(run(mine.h, { keyId: "#Mine_Anthropic" }), (e) => {
    assert.equal(codeOf(e), "provider.auth_failed");
    assert.match((e as { error: { message: string } }).error.message, /Space-shared/);
    return true;
  });
  const none = scene({ principal: svc, providers: [team()] });
  await assert.rejects(run(none.h), (e) => {
    assert.match(
      (e as { error: { message: string } }).error.message,
      /Space automation needs a Space AI account that pays for automations/,
    );
    return true;
  });
  assert.equal(none.provider.specs.length, 0);
});

test("a Space automation never looks at anybody's own backup list", async () => {
  const uses = { automations: true };
  const list = { "engine.defaults.get": () => ({ fallback: [{ accountRef: "#Mine_Anthropic" }] }) };
  const space = scene({
    principal: { kind: "service", id: "svc_abc" },
    providers: [key(), team({ uses })],
    extra: list,
  });
  assert.equal((await run(space.h)).keyUsed, "#Team_Key");
  assert.equal(space.seen.includes("engine.defaults.get"), false);
  const own = scene({ extra: list });
  await run(own.h);
  assert.equal(own.seen.includes("engine.defaults.get"), true, "a person's own automation does read theirs");
});

test("as an agent: its name, role and the memory the asker may read lead the prompt, and its model is the session's", async () => {
  const { h, provider, seen } = scene({ facts: ["The firm is closed on Fridays.", "Dana prefers short answers."] });
  await run(h, { agentId: "agt_intake" });
  const body = provider.sessions[0]!.inputs[0]!.trigger!.body;
  assert.match(body, /^You are Intake, an agent in Vyre\. You answer intake questions\./);
  assert.match(body, /- The firm is closed on Fridays\./);
  assert.match(body, /Say hello\.$/);
  assert.equal(provider.specs[0]!.agent.id, "agt_intake");
  assert.equal(provider.specs[0]!.agent.model, "claude-sonnet-5-5");
  assert.ok(seen.includes("memory.facts.list"));
  assert.equal(provider.specs[0]!.tools, "none", "an agent's tools are not given to a step");
});

test("a paused agent cannot be used", async () => {
  const { h, provider } = scene({ agent: { status: "paused" } });
  await assert.rejects(run(h, { agentId: "agt_intake" }), (e) => codeOf(e) === "permission.limit");
  assert.equal(provider.specs.length, 0);
});

test("the same attempt key returns the stored answer and asks the model nothing; the next attempt asks again", async () => {
  const { h, provider } = scene();
  const first = await run(h);
  const again = await run(h);
  assert.deepEqual(again, first);
  assert.equal(provider.sends(), 1);
  await run(h, { idempotencyKey: "run_1:ask:2" });
  assert.equal(provider.sends(), 2);
});

test("a vendor error comes back by its catalogued code and carries neither the prompt nor the key", async () => {
  const { h } = scene({
    script: [{ type: "error", code: "provider.rate_limited", message: "Rate limited. Slow down." }],
  });
  await assert.rejects(run(h, { prompt: "SECRET-PROMPT-TEXT" }), (e) => {
    assert.equal(codeOf(e), "provider.rate_limited");
    assert.equal(JSON.stringify(e).includes("SECRET-PROMPT-TEXT"), false);
    assert.equal(JSON.stringify(e).includes("Slow down"), false, "the provider's own words are not passed on");
    return true;
  });
  const odd = scene({ script: [{ type: "error", code: "engine.weird", message: "boom" }] });
  await assert.rejects(run(odd.h), (e) => codeOf(e) === "provider.unavailable");
  const auth = scene({ script: [{ type: "error", code: "auth.expired", message: "Sign in again." }] });
  await assert.rejects(run(auth.h), (e) => codeOf(e) === "provider.auth_failed");
});

test("a step whose person cannot be reached by the Vault says so in the words a chat uses, and is not tried again", async () => {
  for (const code of ["engine.vault_locked", "engine.signin_missing"]) {
    const { h } = scene({ script: [{ type: "error", code, message: "locked" }] });
    await assert.rejects(run(h), (e) => {
      assert.equal(codeOf(e), "provider.auth_failed", "not 'the provider could not answer', and not a retryable error");
      const said = String((e as { message?: unknown }).message ?? "");
      assert.match(
        said,
        code === "engine.vault_locked"
          ? /^Your Vault key is not on this server\. Open Vyre on your computer and unlock your Vault\.$/
          : /^Your sign-in for this AI is missing\. Sign in to it again in Settings, under AI accounts\.$/,
      );
      return true;
    });
  }
});

test("a step whose key the Vault refuses says that, does not blame the provider, and is not tried again", async () => {
  const { h } = scene({ script: [{ type: "error", code: "permission.no_grant", message: "You cannot use #Dana here." }] });
  await assert.rejects(run(h), (e) => {
    assert.equal(codeOf(e), "provider.auth_failed");
    assert.equal(
      String((e as { message?: unknown }).message ?? ""),
      "This step is not allowed to use its AI key. Ask the person who manages the key to share it again, or choose another key.",
    );
    return true;
  });
});

test("a tool request is refused: the step gives the model none", async () => {
  const { h, provider } = scene({
    script: [{ type: "tool_call", id: "c1", name: "mail.send", input: {} }, { type: "done" }],
  });
  await assert.rejects(run(h), (e) => codeOf(e) === "provider.unavailable");
  assert.equal(provider.sessions[0]!.cancelled, true);
  assert.equal(provider.sessions[0]!.toolResults.length, 0);
});

test("an answer cut short because the server stops is not the answer of the step: it fails as one to try again, and nothing is kept", async () => {
  const { h, provider } = scene({ script: [{ type: "text", text: "Hello " }] });
  await assert.rejects(run(h), (e) => codeOf(e) === "provider.unavailable");
  await assert.rejects(run(h), (e) => codeOf(e) === "provider.unavailable", "the half is not handed out for the same try either");
  assert.equal(provider.sends(), 2);
});

test("a turn that never answers times out at the step's limit", async () => {
  setMinuteForTests(20);
  const hang = scriptedProvider({ script: answer, beforeEvent: () => new Promise<void>(() => {}) });
  const { h } = scene();
  bindStepOpen(hang.openSession);
  await assert.rejects(run(h, { timeoutMinutes: 1 }), (e) => codeOf(e) === "timeout.deadline");
  assert.equal(hang.sessions[0]!.closed, true);
});

test("the turn is counted: usage by person, agent and model, and the meters can stop the next one", async () => {
  const { h } = scene();
  await run(h);
  const u = await usageQuery(h.ctx, { by: "person" });
  assert.deepEqual(
    u.rows.map((r) => [r.key, r.totals.turns, r.totals.tokensIn, r.totals.tokensOut]),
    [["usr_dana", 1, 40, 7]],
  );
  assert.deepEqual(
    (await usageQuery(h.ctx, { by: "agent" })).rows.map((r) => r.key),
    [STEP_AGENT],
  );
  // two answers a day: one is counted above, the second runs, the third does not
  capsSet(h.ctx, { scope: "person", caps: { turnsPerDay: 2 } });
  await run(h, { idempotencyKey: "n2" });
  await assert.rejects(run(h, { idempotencyKey: "n3" }), (e) => {
    assert.equal(codeOf(e), "permission.limit");
    return true;
  });
});

test("paused AI spend refuses the step before it asks anything", async () => {
  const { h, provider } = scene();
  pauseAll(h.ctx, {});
  await assert.rejects(run(h), (e) => codeOf(e) === "permission.limit");
  assert.equal(provider.specs.length, 0);
});

test("without the agent runtime the step says so", async () => {
  const { h } = scene();
  bindStepOpen(null);
  await assert.rejects(run(h), (e) => codeOf(e) === "internal.unavailable");
});

test("the Space's label rule is asked of every record the run read: a provider it forbids refuses the step", async () => {
  const asked: unknown[] = [];
  const { h, provider } = scene();
  const base = h.ctx.call;
  h.ctx.call = async (cap: string, i: unknown) => {
    if (cap === "access.provider_check") {
      asked.push(i);
      return {
        blocked: (i as { resources: { id: string }[] }).resources
          .filter((r) => r.id === "rec_secret")
          .map((r) => ({ id: r.id, label: "restricted" })),
      };
    }
    return base(cap, i);
  };
  await assert.rejects(run(h, { recordIds: ["rec_ok", "rec_secret"], idempotencyKey: "l1" }), (e) => {
    assert.equal(codeOf(e), "permission.provider_label");
    assert.match((e as { error: { message: string } }).error.message, /restricted records in its input/);
    return true;
  });
  assert.equal(provider.specs.length, 0, "nothing was sent to the provider");
  assert.deepEqual((asked[0] as { provider: string }).provider, "anthropic");
  assert.equal((await run(h, { recordIds: ["rec_ok"], idempotencyKey: "l2" })).keyUsed, "#Mine_Anthropic");
  assert.equal((await run(h, { idempotencyKey: "l3" })).keyUsed, "#Mine_Anthropic");
  assert.equal(asked.length >= 2, true);
});

test("an automation's AI account pays only when the Space kept it for automations, and its cap and backup are honoured; a step's own key keeps the old rule", async () => {
  const svc = { kind: "service" as const, id: "svc_abc" };
  const credits = team({
    id: "prv_c",
    handle: "#Team_Credits",
    itemId: "vit_c",
    name: "Team credits",
    uses: { automations: true },
  });
  const chatsOnly = team({
    id: "prv_o",
    handle: "#Chats_Only",
    itemId: "vit_o",
    name: "Chats only",
    uses: { teamChats: { who: "everyone" } },
  });
  const backup = team({
    id: "prv_b",
    handle: "#Backup_Credits",
    itemId: "vit_b",
    name: "Backup credits",
    uses: { automations: true },
  });
  const withAccount = { keyFrom: "automation" as const };
  // the picked account pays, ahead of a cheaper one kept for the same thing
  const a = scene({ principal: svc, providers: [backup, credits] });
  const out = await run(a.h, { ...withAccount, keyId: "prv_c", idempotencyKey: "a1" });
  assert.equal(out.keyUsed, "#Team_Credits");
  assert.equal(a.provider.specs[0]!.account?.ref, "#Team_Credits");
  assert.equal(a.provider.specs[0]!.account?.payer, "svc_abc");
  // a pick kept for team chats only is passed over: Automatic (the account kept for automations) takes the step
  const b = scene({ principal: svc, providers: [chatsOnly, credits] });
  assert.equal((await run(b.h, { ...withAccount, keyId: "prv_o", idempotencyKey: "b1" })).keyUsed, "#Team_Credits");
  // and with nothing else kept for automations the step is refused, naming the account and what to tick
  const c = scene({ principal: svc, providers: [chatsOnly] });
  await assert.rejects(run(c.h, { ...withAccount, keyId: "prv_o", idempotencyKey: "c1" }), (e) => {
    assert.equal(codeOf(e), "provider.auth_failed");
    assert.match((e as { error: { message: string } }).error.message, /Chats only.*not set to pay for automations/);
    return true;
  });
  assert.equal(c.provider.specs.length, 0, "nothing ran on the wrong account");
  // a main at its cap hands the step to the backup, and with no backup the refusal names the cap
  const d = scene({ principal: svc, providers: [{ ...credits, capped: true }, backup] });
  assert.equal(
    (await run(d.h, { ...withAccount, keyId: "prv_c", backupKeyId: "prv_b", idempotencyKey: "d1" })).keyUsed,
    "#Backup_Credits",
  );
  const e = scene({ principal: svc, providers: [{ ...credits, capped: true }] });
  await assert.rejects(run(e.h, { ...withAccount, keyId: "prv_c", idempotencyKey: "e1" }), (x) => {
    assert.match((x as { error: { message: string } }).error.message, /Team credits.*reached its monthly cap/);
    return true;
  });
  assert.equal(e.provider.specs.length, 0);
  // a backup that is not kept for automations does not pay
  const f = scene({ principal: svc, providers: [{ ...credits, capped: true }, chatsOnly] });
  await assert.rejects(
    run(f.h, { ...withAccount, keyId: "prv_c", backupKeyId: "prv_o", idempotencyKey: "f1" }),
    (x) => codeOf(x) === "provider.auth_failed",
  );
  // a key named on the step itself (no keyFrom) keeps the old rule: it pays even where uses would not reach
  const g = scene({ principal: svc, providers: [chatsOnly, credits] });
  assert.equal((await run(g.h, { keyId: "prv_o", idempotencyKey: "g1" })).keyUsed, "#Chats_Only");
});

test("an account that needs a model and gets none: the step fails in its own words, not as a provider error, and is not retried", async () => {
  const { h } = scene({
    script: [{ type: "error", code: "engine.no_model", message: "No model is set for this chat." }],
  });
  await assert.rejects(run(h), (e: unknown) => {
    const err = (e as { error?: { code?: string; message?: string; retryable?: boolean } }).error;
    assert.equal(err?.code, "validation.precondition_failed");
    assert.equal(
      err?.message,
      "This AI step has no model. Give it an agent that has a model, or set a model on its agent.",
    );
    assert.notEqual(err?.retryable, true);
    return true;
  });
});

test("an agent-less step on OpenRouter runs on OpenRouter's own default; a Space policy that limits models or excludes OpenRouter refuses it before anything is sent", async () => {
  const router = key({ handle: "#Mine_Router", providerKey: "openrouter", engine: "openrouter" });
  const free = scene({ providers: [router], agent: { model: undefined } });
  await run(free.h);
  assert.equal(free.provider.specs.length, 1);
  assert.equal(free.provider.specs[0]!.agent.model, undefined, "no model is named: OpenRouter picks its own");
  for (const limits of [{ allowedModels: ["anthropic/claude-sonnet-5-5"] }, { allowedProviders: ["anthropic"] }]) {
    const s = scene({ providers: [router], agent: { model: undefined }, limits });
    await assert.rejects(
      () => run(s.h),
      (e: unknown) =>
        (e as { error?: { code?: string; details?: { reason?: string } } }).error?.code ===
          "permission.provider_label" &&
        (e as { error: { details: { reason?: string } } }).error.details.reason === "policy_model",
      JSON.stringify(limits),
    );
    assert.equal(s.provider.specs.length, 0, "nothing was sent");
  }
});

test("an agent-less step on a person's API key runs on the key's default chat model (its own list, read once, no completion); a subscription keeps its CLI's own default", async () => {
  const asked: string[] = [];
  const extra = {
    "providers.test": () => {
      asked.push("providers.test");
      return { ok: true, models: ["dall-e-3", "whisper-1", "text-embedding-3-small", "gpt-4o-mini"] };
    },
    "engine.complete": () => {
      asked.push("engine.complete");
      return {};
    },
  };
  const s = scene({
    providers: [key({ handle: "#Mine_OpenAI", providerKey: "openai", engine: "openai" })],
    agent: { model: undefined },
    extra,
  });
  await run(s.h);
  assert.equal(s.provider.specs[0]!.agent.model, "gpt-4o-mini");
  assert.deepEqual(asked, ["providers.test"], "no completion was spent choosing");
  const blocked = scene({
    providers: [key({ handle: "#Mine_OpenAI", providerKey: "openai", engine: "openai" })],
    agent: { model: undefined },
    extra,
    limits: { allowedModels: ["claude-sonnet-5-5"] },
  });
  await assert.rejects(
    () => run(blocked.h),
    (e: unknown) => (e as { error?: { details?: { reason?: string } } }).error?.details?.reason === "policy_model",
  );
  assert.equal(blocked.provider.specs.length, 0);
  const cli = scene({ providers: [sub()], agent: { model: undefined }, extra });
  await run(cli.h);
  assert.equal(cli.provider.specs.length, 1);
  assert.equal(
    cli.provider.specs[0]!.agent.model,
    undefined,
    "a subscription sends no model: its CLI keeps its own default",
  );
});

test("a step the Space's rule stops says which rule, and is not worth trying again", async () => {
  const { h } = scene();
  bindStepOpen(() => Promise.reject(Object.assign(new Error("This Space's AI rule stops this: it only allows openai."), { code: "engine.policy_model" })));
  await assert.rejects(run(h), (e: unknown) => {
    const err = (e as { error: { code: string; message: string; retryable: boolean } }).error;
    assert.deepEqual([err.code, err.retryable], ["validation.precondition_failed", false]);
    assert.match(err.message, /it only allows openai/);
    return true;
  });
});

test("a repeat key is the sender's own: another person with the same key gets their own answer, never the stored one", async () => {
  const { h, provider } = scene();
  await run(h);
  const eli = { ...h.ctx, principal: { kind: "person" as const, id: "usr_eli" } };
  const input = { prompt: "Say hello.", runId: "run_1", stepId: "ask", idempotencyKey: "run_1:ask:1" };
  const own = await stepTurn(eli, input);
  assert.equal(provider.sends(), 2, "the model was asked for them");
  assert.deepEqual(await stepTurn(eli, input), own);
  assert.equal(provider.sends(), 2, "their own repeat asks nothing");
});

const ALL = { teamChats: { who: "everyone" }, automations: true, goals: true, agentWork: { which: "all" } };
const GPT = { agent: { model: "gpt-4o-mini" } };
const openai = (over: Partial<Prov> = {}): Prov => team({ providerKey: "openai", engine: "openai", spaceMayUse: true, uses: ALL, ...over });

test("a shared key with no list serves its own maker's model only, and only when it may pay for automations", async () => {
  const good = scene({ ...GPT, providers: [openai()] });
  assert.equal((await run(good.h, { agentId: "agt_intake" })).keyUsed, "#Team_Key");
  assert.equal(good.provider.specs[0]!.agent.model, "gpt-4o-mini");
  for (const p of [
    openai({ uses: { teamChats: { who: "everyone" } } }),
    openai({ uses: {}, spaceMayUse: false }),
    openai({ capped: true }),
    team({ uses: ALL, spaceMayUse: true }), // Anthropic
  ]) {
    const { h, provider } = scene({ ...GPT, providers: [p] });
    assert.equal(codeOf(await run(h, { agentId: "agt_intake" }).catch((e: unknown) => e)), "provider.auth_failed");
    assert.equal(provider.specs.length, 0, "nothing was opened");
  }
});

test("a list this engine saved for a shared key is believed: a model that is not on it does not run there", async () => {
  const { h, provider } = scene({ ...GPT, providers: [openai()] });
  saveTested(h.ctx.db as never, "#Team_Key", "openai", h.ctx.now(), ["gpt-4o"]);
  assert.equal(codeOf(await run(h, { agentId: "agt_intake" }).catch((e: unknown) => e)), "provider.auth_failed");
  assert.equal(provider.specs.length, 0);
});

test("a job that can run on its owner's own key stays on it when a shared key has no list", async () => {
  const own = key({ providerKey: "openai", engine: "openai", handle: "#Own" });
  const { h } = scene({ ...GPT, providers: [openai(), own] });
  assert.equal((await run(h, { agentId: "agt_intake" })).keyUsed, "#Own");
});
