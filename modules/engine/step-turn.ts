// An automation's AI step turn (spec 2.12; ARCH 6.6). One turn through the same session opener a chat uses (the same drivers, the same Vault fill, the same account rules and the same meters),
// without a chat thread, a queue or a bridge:
//   who pays      a Personal automation runs as its owner and uses the owner's own account (a subscription sign-in first, then an API key). A Space automation runs as its own service and may use only
//                 a Space-shared key, the one named in the step (keyId) or its backup. With neither, the turn is refused and the message names what to add.
//   as an agent   agentId adds the agent's name, role line and the memory facts the asker may read to the prompt, and its model to the session. The agent's tools are not given: the turn has none.
//   no tools      the session is opened with tools "none": no Vyre tools, no MCP session, and for a CLI engine none of its own either. The turn answers in words and sends nothing.
//   the key       is a handle all the way: the opener fills it into the request at the last moment. Neither the prompt, the result nor the error holds it.
//   a repeat      of the same attempt key returns the stored answer and asks nothing again, so a retry, a reviewer's wait or a recovered Run never pays twice.
import { resolveAccount, providerOfModel, sameProviderFamily } from "../../agent/src/accounts/index.ts";
import type { AccountRow } from "../../agent/src/accounts/index.ts";
import type { DriverEvent, EngineAgent, SessionSpec, StoredMessage } from "../../agent/src/turn-engine/types.ts";
import { canonical, load } from "./handlers/accounts.ts";
import { isPaused, limitReached, recordStepUsage } from "./handlers/spend.ts";
import { ensure, raise, stepOpenOf } from "./projections.ts";
import type { EngineCtx } from "./projections.ts";
import { AI_PAUSED, SPEND_LIMIT, failureWhy } from "../../lib/words/failure.ts";
import { providerOfDriver } from "./runtime.ts";
import { PROVIDER_DEFAULT_DRIVERS, PROVIDER_DEFAULT_WORDS, providerDefaultBlocked } from "./handlers/extra/config.ts";
import { defaultModelFor, listedName } from "./first-model.ts";
import { savedTested } from "./live-models.ts";
import { fitModel } from "./space-key-turns.ts";
import { ownKey } from "../../lib/own-key.ts";

export interface StepTurnIn {
  prompt: string;
  agentId?: string;
  keyId?: string;
  backupKeyId?: string;
  /** The key and backup came from the automation's own AI account setting (not a step): each is a Space account that pays only when its "Used for" includes automations. */
  keyFrom?: "automation";
  timeoutMinutes?: number;
  /** The records the run read before this step: their data may be in the prompt, so the Space's label rule is asked of each. */
  recordIds?: string[];
  runId: string;
  stepId: string;
  idempotencyKey: string;
}
export interface StepTurnOut {
  text: string;
  keyUsed: string;
  modelUsed: string;
  tokensIn: number;
  tokensOut: number;
  agentName?: string;
}

/** The agent id of a turn that runs as no agent in particular. The Vault lookup reads it as "the person or service itself". */
export const STEP_AGENT = "step";
const MEMORY_FACTS = 30;
const MEMORY_CHARS = 3_000;
const DEFAULT_MINUTES = 5;
let msPerMinute = 60_000;
/** Tests shorten a minute so a stuck turn can be proved to time out. */
export function setMinuteForTests(ms: number): void {
  msPerMinute = ms;
}

interface AgentOut {
  agent: {
    agentId: string;
    name: string;
    role?: string;
    model?: string;
    accountPolicy: "asker" | "key";
    accountKey?: string;
    status?: string;
  };
}
interface PolicyOut {
  allowedAccounts: "any" | "company";
  allowedModels?: string[];
  allowedProviders?: string[];
}
interface DefaultsOut {
  fallback: Array<{ accountRef?: string }>;
  accountOrder?: string[];
}
interface FactsOut {
  facts?: Array<{ text?: string; layer?: string }>;
}

/** Causes only the person can fix (the Vault is locked, a sign-in is missing): a step is never tried again for them, and it says which one in the words a chat and a goal use. */
const PERSON_CAUSES: ReadonlySet<string> = new Set([
  "engine.vault_locked",
  "engine.signin_missing",
  "engine.signin_unopenable",
]);
/** The Vault refused the key when the request was about to go out: said as that, since the provider was never asked. */
const KEY_REFUSED = "permission.no_grant";
const KEY_REFUSED_WORDS =
  "This step is not allowed to use its AI key. Ask the person who manages the key to share it again, or choose another key.";
const personWords = (code: string): string | undefined => {
  if (code === KEY_REFUSED) return KEY_REFUSED_WORDS;
  if (!PERSON_CAUSES.has(code)) return undefined;
  const w = failureWhy(code);
  return `${w.what} ${w.fix}`;
};
const codeOfDriver = (code: string): { code: string; retryable: boolean } => {
  if (code === "provider.rate_limited" || code === "provider.overloaded") return { code, retryable: true };
  if (code.startsWith("provider.") || code.startsWith("timeout.")) return { code, retryable: false };
  if (
    code === "auth.expired" ||
    code === "engine.no_account" ||
    code === "engine.account_unsupported" ||
    code === KEY_REFUSED ||
    PERSON_CAUSES.has(code)
  )
    return { code: "provider.auth_failed", retryable: false };
  if (code === "engine.timeout") return { code: "timeout.deadline", retryable: false };
  return { code: "provider.unavailable", retryable: true };
};

/** What a person reads for a failed turn. Words are fixed by code: nothing the provider wrote, and nothing from the prompt, goes into an error. */
const WHY: Readonly<Record<string, string>> = {
  "provider.rate_limited": "The AI provider is rate limiting this account. Try again in a moment.",
  "provider.overloaded": "The AI provider is overloaded. Try again in a moment.",
  "provider.auth_failed":
    "The AI provider did not accept the key or sign-in for this step. Reconnect it in AI settings.",
  "provider.context_too_long": "The input to this AI step is longer than the model accepts.",
  "provider.content_filtered": "The AI provider filtered this request.",
  "timeout.deadline": "The AI step did not answer in time.",
};
const whyOf = (code: string): string => WHY[code] ?? "The AI provider could not answer this step.";
/** The step's own words when the AI account needs a model and the step gives it none (the API driver refuses an empty model before sending). */
export const NO_MODEL_STEP =
  "This AI step has no model. Give it an agent that has a model, or set a model on its agent.";

const hex = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};

async function agentContext(ctx: EngineCtx, agentId: string): Promise<{ agent: AgentOut["agent"]; header: string }> {
  const got = (await ctx.call("agents.get", { agentId })) as AgentOut;
  const a = got.agent;
  if (a.status === "paused")
    raise(ctx, "permission.limit", `${a.name} is paused, so this step cannot run as that agent.`, {
      reason: "agent_paused",
    });
  let facts = "";
  try {
    const out = (await ctx.call("memory.facts.list", {
      agentId,
      status: ["current"],
      // the next step may post the answer anywhere, and nothing there says which memory a line came from
      forEveryone: true,
      limit: MEMORY_FACTS,
    })) as FactsOut;
    for (const f of out.facts ?? []) {
      if (typeof f.text !== "string" || f.text === "") continue;
      if (facts.length + f.text.length > MEMORY_CHARS) break;
      facts += `- ${f.text}\n`;
    }
  } catch {
    /* memory the asker may not read is simply not in the prompt */
  }
  const header = [
    `You are ${a.name}, an agent in Vyre.${a.role ? ` ${a.role}` : ""}`,
    facts !== "" ? `What you remember that applies:\n${facts.trimEnd()}` : "",
  ]
    .filter((x) => x !== "")
    .join("\n\n");
  return { agent: a, header };
}

/**
 * The same row, with the agent's model in its list when the shared key serves it. A key only switched on for the Space has no list in the Vault, so the one this engine saved is read, as a chat does;
 * with none anywhere, a key of the model's own maker is taken to serve it. "openai/gpt-4o" is "gpt-4o" on an OpenAI key. What the key may pay for is not touched here: the resolver still asks that.
 */
function servingRow(ctx: EngineCtx, row: AccountRow, model: string): AccountRow {
  if (row.mine) return row;
  const list = row.models?.length ? row.models : savedTested(ctx.db as never, row.ref);
  const maker = providerOfModel(model);
  const serves =
    list.length > 0
      ? list.includes(listedName(model, [{ provider: row.provider, models: list }]))
      : maker !== undefined && sameProviderFamily(row.provider, maker);
  return serves ? { ...row, models: [...list, model] } : row;
}

/** The account that pays, by the same rules as a chat (agent/src/accounts/resolve.ts), narrowed for a Space automation to the keys the Space shares. */
async function accountFor(
  ctx: EngineCtx,
  i: StepTurnIn,
  asker: string,
  service: boolean,
  agent: AgentOut["agent"] | undefined,
): Promise<{ row: AccountRow; itemId?: string; payer: string }> {
  const loaded = await load(ctx as never);
  const { rows, itemByRef, idByRef } = loaded;
  // The step names its key the way the place shows it: the provider id, the Vault item id, the handle or the name. The accounts are matched by handle, so the name is turned into the handle first.
  const refFor = (key: string | undefined): string | undefined => {
    if (key === undefined) return undefined;
    if (rows.some((r) => r.ref === key)) return key;
    for (const [ref, providerId] of idByRef) if (providerId === key) return ref;
    for (const [ref, itemId] of itemByRef) if (itemId === key) return ref;
    return rows.find((r) => r.title === key)?.ref ?? key;
  };
  const keyRef = refFor(i.keyId);
  const backupRef = refFor(i.backupKeyId);
  const policy = (await ctx.call("engine.policy.get", {})) as PolicyOut;
  const usable = service ? rows.filter((r) => !r.mine) : rows;
  const provider = agent?.model ? providerOfModel(agent.model) : undefined;
  // On the person's own accounts, the ones they named as backup pay last, as in a chat. Only their own that fit the agent's model: a named Space account pays here only when it is kept for automations.
  const named: string[] = [];
  let order: string[] = [];
  if (!service && !keyRef && agent?.accountPolicy !== "key") {
    const chosen = (await ctx.call("engine.defaults.get", {})) as DefaultsOut;
    order = (chosen.accountOrder ?? []).map((ref) => canonical(loaded, ref));
    for (const f of chosen.fallback) {
      const r = f.accountRef ? rows.find((x) => x.ref === canonical(loaded, f.accountRef!)) : undefined;
      if (r?.mine && (provider === undefined || sameProviderFamily(r.provider, provider))) named.push(r.ref);
    }
  }
  const pay = (accounts: AccountRow[]) => resolveAccount({
    starter: asker,
    // an automation's step: its key, then the Space AI accounts kept for automations, then the person's own (a sign-in only with "Let the Space run work on my subscription" on)
    trigger: "task",
    ...(keyRef ? { stepKey: keyRef } : {}),
    agent: {
      ...(agent?.agentId ? { agentId: agent.agentId } : {}),
      accountPolicy: agent?.accountPolicy ?? "asker",
      ...(agent?.accountKey ? { accountKey: agent.accountKey } : {}),
      ...(agent?.accountPickedBy ? { accountKeyBy: agent.accountPickedBy } : {}),
      ...(provider ? { provider } : {}),
    },
    ...(agent?.model ? { model: agent.model } : {}),
    backupRefs: [...(backupRef ? [backupRef] : []), ...named],
    ...(order.length ? { order } : {}),
    ...(i.keyFrom === "automation"
      ? { useChecked: [keyRef, backupRef].filter((x): x is string => x !== undefined) }
      : {}),
    policy: policy.allowedAccounts,
    accounts,
    onServer: true,
  });
  let res = pay(usable);
  // only when nothing could pay: a job that runs today keeps the account it runs on
  const model = agent?.model;
  if (!res.allowed && model) res = pay(usable.map((r) => servingRow(ctx, r, model)));
  const row = res.accountRef ? usable.find((r) => r.ref === res.accountRef) : undefined;
  if (!res.allowed || !row || !res.payer) {
    const pinWhy = res.pin?.why;
    const pinName = res.pin ? (rows.find((r) => r.ref === res.pin?.ref)?.title ?? res.pin.ref) : "";
    const why =
      i.keyFrom === "automation" && (pinWhy === "not_used_for" || pinWhy === "capped")
        ? pinWhy === "capped"
          ? `${pinName}, the AI account chosen for this automation, has reached its monthly cap, and no other Space AI account that pays for automations could take the step. An admin can raise the cap in the Vault under AI accounts.`
          : `${pinName}, the AI account chosen for this automation, is not set to pay for automations, and no other Space AI account that does could take the step. An admin can tick Automations for it in the Vault under AI accounts.`
        : service
          ? i.keyId
            ? "The key chosen for this AI step is not a Space-shared key that works. Share the key with the Space in the Vault (AI providers), or choose another."
            : "A Space automation needs a Space AI account that pays for automations. An owner or admin sets one in the Vault, under AI accounts, or chooses a key in the AI step."
          : "This AI step runs on your own AI account and you have none that works on the server. Sign in with Claude or Codex (and turn on Let the Space run work on my subscription), or add an API key, in AI settings.";
    raise(ctx, "provider.auth_failed", why, {
      reason: "no_account",
      next: [{ kind: "open_settings", label: "Open AI settings" }],
    });
  }
  const itemId = itemByRef.get(row.ref);
  return { row, ...(itemId ? { itemId } : {}), payer: res.payer };
}

export async function stepTurn(ctx: EngineCtx, input: StepTurnIn): Promise<StepTurnOut> {
  ensure(ctx.db);
  const stored = ctx.db.all("SELECT result_json FROM engine_step_turns WHERE key = ?", ownKey(ctx, input.idempotencyKey))[0] as
    | { result_json?: string }
    | undefined;
  if (stored?.result_json) return JSON.parse(stored.result_json) as StepTurnOut;
  const open = stepOpenOf();
  if (!open)
    raise(ctx, "internal.unavailable", "The agent runtime is not running on this server, so an AI step cannot run.");
  if (typeof input.prompt !== "string" || input.prompt.trim() === "")
    raise(ctx, "validation.bad_input", "An AI step needs a prompt.");
  const service = ctx.principal.kind === "service";
  const asker = ctx.actingFor ?? ctx.principal.id;
  const paused = (): never =>
    raise(
      ctx,
      "permission.limit",
      "All AI spend is paused in this Space, so this AI step is waiting for it to resume.",
      { reason: "spend_paused" },
    );
  const limited = (line: string): never => raise(ctx, "permission.limit", line, { reason: "limit" });
  if (isPaused(ctx)) paused();

  const withAgent = input.agentId ? await agentContext(ctx, input.agentId) : undefined;
  const agentKey = withAgent?.agent.agentId ?? STEP_AGENT;
  const hit = limitReached(ctx, { agentId: agentKey, asker }, ctx.now());
  if (hit)
    raise(
      ctx,
      "permission.limit",
      `The ${hit.scope === "space" ? "Space" : hit.scope === "agent" ? "agent" : "person"} has reached a ${hit.limit} AI limit, so this step did not run. Raise it or wait.`,
      { reason: "limit", scope: hit.scope, limit: hit.limit },
    );

  const paid = await accountFor(ctx, input, asker, service, withAgent?.agent);
  // The label rule of a chat applies to what a step puts in the prompt: the Space's rule (label against provider) is asked of every record the run read, and one it forbids refuses the step.
  if (input.recordIds && input.recordIds.length > 0) {
    const keys = [paid.row.driver, paid.row.provider].filter((k): k is string => typeof k === "string" && k !== "");
    let blocked: Array<{ id: string; label?: string }> | null = null;
    for (const k of keys) {
      const r = (await ctx.call("access.provider_check", {
        resources: input.recordIds.map((id) => ({ type: "record", id })),
        provider: k,
      })) as { blocked?: Array<{ id: string; label?: string }> };
      const b = r.blocked ?? [];
      if (b.length === 0) {
        blocked = null;
        break;
      }
      blocked = b;
    }
    if (blocked) {
      const label = blocked.find((x) => x.label)?.label;
      raise(
        ctx,
        "permission.provider_label",
        `This AI step has ${label ? `${label} ` : "labelled "}records in its input, and this Space does not let them go to that AI provider. The step did not run.`,
        { reason: "label_provider", count: blocked.length },
      );
    }
  }
  // on the Space AI key the step runs on a model the key unlocks: the agent's when the key serves it, else the first one
  let stepModel = withAgent?.agent.model;
  if (paid.row.spaceKey === true) {
    const served = await (ctx.call("providers.space_key.get", {}) as Promise<{ models?: string[] }>).then(
      (r) => r.models ?? [],
      () => [] as string[],
    );
    stepModel = fitModel(stepModel && listedName(stepModel, [{ provider: paid.row.provider, models: served }]), served);
  }
  // no model named, on a provider that runs its own default (OpenRouter): the Space policy is checked first, before anything is sent (one rule with chat: config.ts providerDefaultBlocked)
  if (!stepModel && PROVIDER_DEFAULT_DRIVERS.has(paid.row.driver)) {
    const limits = (await ctx.call("engine.policy.get", {})) as PolicyOut;
    const why = providerDefaultBlocked(
      { allowedModels: limits.allowedModels ?? [], allowedProviders: limits.allowedProviders ?? [] },
      paid.row.driver,
    );
    if (why !== null) raise(ctx as never, "permission.provider_label", PROVIDER_DEFAULT_WORDS, { reason: why });
  }
  // nothing names a model, on a person's API key: the default nobody chose, from the key's own list (first-model.ts; one rule with chat); never written, the step's record names what ran
  if (!stepModel && paid.row.spaceKey !== true) {
    const limits = (await ctx.call("engine.policy.get", {})) as PolicyOut & {
      labelProviders?: Record<string, string[]>;
    };
    const providerId = (await load(ctx as never)).idByRef.get(paid.row.ref);
    const d = await defaultModelFor(
      {
        db: ctx.db as never,
        now: ctx.now(),
        call: (cap, i) => ctx.call(cap as never, i as never),
        policy: {
          allowedModels: limits.allowedModels ?? [],
          allowedProviders: limits.allowedProviders ?? [],
          labelProviders: limits.labelProviders ?? {},
        },
      },
      {
        ref: paid.row.ref,
        driver: paid.row.driver,
        provider: paid.row.provider ?? paid.row.driver,
        kind: paid.row.kind,
        providerId,
        models: paid.row.models,
      },
    );
    if (d.why === "policy")
      raise(ctx as never, "permission.provider_label", PROVIDER_DEFAULT_WORDS, { reason: "policy_model" });
    stepModel = d.model;
  }
  const agent: EngineAgent = {
    id: agentKey,
    ...(withAgent ? { name: withAgent.agent.name } : {}),
    mode: "lead",
    ...(stepModel ? { model: stepModel } : {}),
  };
  const slug = hex(input.idempotencyKey);
  const threadId = `thr_step${slug}`;
  const turnId = `trn_step${slug}${hex(String(ctx.now()))}`;
  const spec: SessionSpec = {
    threadId,
    agent,
    asker,
    turnId,
    traceId: ctx.trace.traceId,
    tools: "none",
    account: {
      ref: paid.row.ref,
      driver: paid.row.driver,
      provider: providerOfDriver(paid.row.driver),
      kind: paid.row.kind,
      payer: paid.payer,
      reason: input.keyId ? "step_key" : "starter",
      ...(paid.itemId ? { itemId: paid.itemId } : {}),
      ...(paid.row.spaceKey === true ? { spaceKey: true, shared: true } : {}),
    },
  };
  const text = `${withAgent ? `${withAgent.header}\n\n` : ""}${input.prompt}`;
  const trigger: StoredMessage = {
    id: `msg_step${slug}`,
    threadId,
    threadSeq: 1,
    author: { kind: "person", id: asker },
    mentions: [],
    depth: 0,
    body: text,
  };

  const minutes = Math.min(30, Math.max(1, input.timeoutMinutes ?? DEFAULT_MINUTES));
  const session = await open(spec).catch((e: unknown) => {
    const c = (e as { code?: unknown } | null)?.code;
    if (c === AI_PAUSED) paused();
    if (c === SPEND_LIMIT) limited((e as Error).message);
    if (c === "engine.no_model") raise(ctx, "validation.precondition_failed", NO_MODEL_STEP, { reason: "no_model" });
    // the Space's rule: the person reads which rule, and trying again would change nothing
    if (c === "engine.policy_model") raise(ctx, "validation.precondition_failed", (e as Error).message, { reason: "policy_model" });
    const mapped = codeOfDriver(typeof c === "string" ? c : "");
    raise(ctx, mapped.code as never, (typeof c === "string" ? personWords(c) : undefined) ?? whyOf(mapped.code), {
      reason: "open_failed",
    });
  });
  let reply = "";
  let tokensIn = 0;
  let tokensOut = 0;
  let failure: { code: string; message: string } | null = null;
  let timedOut = false;
  let finished = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void session.cancel();
  }, minutes * msPerMinute);
  try {
    for await (const ev of session.send({
      threadId,
      turnId,
      agent,
      trigger,
      asker,
      history: [],
      listeners: [],
    }) as AsyncIterable<DriverEvent>) {
      if (ev.type === "text") reply += ev.text;
      else if (ev.type === "usage") {
        tokensIn += ev.inputTokens;
        tokensOut += ev.outputTokens;
      } else if (ev.type === "error") {
        failure = { code: ev.code, message: ev.message };
        break;
      } else if (ev.type === "tool_call") {
        failure = { code: "engine.no_tools", message: "The AI engine asked for a tool, and this step gives it none." };
        await session.cancel();
        break;
      } else if (ev.type === "done") {
        finished = true;
        break;
      }
    }
    // the session was closed under the step (the server stops): what was said so far is not the answer
    if (!finished) failure ??= { code: "engine.closing", message: "The AI session was closed before it had answered." };
  } finally {
    clearTimeout(timer);
    try {
      await session.close();
    } catch {
      /* a session that will not close is dropped */
    }
  }
  // what ran is counted whether or not it answered
  const model = stepModel ?? paid.row.driver;
  recordStepUsage(ctx, {
    turnId,
    agentId: agentKey,
    asker,
    model,
    tokensIn,
    tokensOut,
    ...(paid.itemId ? { itemId: paid.itemId } : {}),
  });
  if (timedOut)
    raise(ctx, "timeout.deadline", `The AI step did not answer within ${minutes} minutes.`, { reason: "timeout" });
  if (failure) {
    // the account needs a model and the step gave it none: plain words, not "the provider could not answer" (a subscription runs on its CLI's own default and never says this)
    if (failure.code === AI_PAUSED) paused();
    if (failure.code === SPEND_LIMIT) limited(failure.message);
    if (failure.code === "engine.no_model")
      raise(ctx, "validation.precondition_failed", NO_MODEL_STEP, { reason: "no_model" });
    const mapped = codeOfDriver(failure.code);
    raise(ctx, mapped.code as never, personWords(failure.code) ?? whyOf(mapped.code), { reason: "engine" });
  }
  const out: StepTurnOut = {
    text: reply,
    keyUsed: paid.row.ref,
    modelUsed: model,
    tokensIn,
    tokensOut,
    ...(withAgent ? { agentName: withAgent.agent.name } : {}),
  };
  ctx.db.run(
    "INSERT OR IGNORE INTO engine_step_turns (key, result_json, at) VALUES (?, ?, ?)",
    ownKey(ctx, input.idempotencyKey),
    JSON.stringify(out),
    ctx.now(),
  );
  return out;
}
