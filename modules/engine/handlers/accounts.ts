// engine accounts (spec 4.14, 2.17; ARCH 6.4): engine.account.resolve, engine.accounts.list, engine.probe_account.
// The decisions live in @vyre/agent (agent/src/accounts); these handlers gather what they need through capabilities (providers.list, threads.get, agents.get,
// engine.policy.get, engine.defaults.get, engine.placement.decide, providers.test) and never read a Vault value. providers.list answers for the person the call acts for,
// so the worker calls engine.account.resolve acting for the payer (the steerer or the starter): a Mine account of anyone else is never in the list.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import {
  resolveAccount,
  probeAccount,
  providerOfModel,
  UnknownAccount,
  usableHere,
} from "../../../agent/src/accounts/index.ts";
import type { AccountRow, AccountStatus, ProbeResult, SpaceUses, Trigger } from "../../../agent/src/accounts/index.ts";
import { costTier } from "../../../agent/src/accounts/cost.ts";
import { savedTested } from "../live-models.ts";
import { unavailableFor } from "../model-health.ts";
import { stateOf } from "./control.ts";
import { myModel } from "../my-model.ts";
import { eitherModel } from "../second-model.ts";
import { ruleRefusal, spaceAllows } from "../space-rule.ts";
import { modelLimits } from "./usage.ts";
import { raise } from "../projections.ts";
import { defaultModelFor, listedName } from "../first-model.ts";
import { PROVIDER_DEFAULT_DRIVERS, PROVIDER_DEFAULT_WORDS, providerDefaultBlocked } from "./extra/config.ts";

interface ProviderRow {
  id: string;
  providerKey: string;
  name: string;
  connection: "subscription" | "api_key" | "local_model";
  scope: "mine" | "shared";
  handle?: string;
  itemId: string;
  engine: string;
  spaceMayUse: boolean;
  state: "ok" | "needs_sign_in" | "failing";
  keepsNothing?: boolean;
  address?: string;
  keyless?: boolean;
  itemName?: string;
  spaceKey?: boolean;
  /** A sign-in's name: the one the person gave it, else the provider and its account. */
  displayName?: string;
  /** Handles of sign-ins of the same account folded into this row. */
  aliases?: string[];
  /** An older sign-in of the same provider whose account cannot be read: the provider id of the row it is listed under. */
  olderOf?: string;
  /** A Space AI account (owner ruling 9): what it pays for, whether team chats reach this person, whether it hit its cap, and the models it serves. */
  uses?: SpaceUses;
  teamChatsForMe?: boolean;
  capped?: boolean;
  capCents?: number | null;
  models?: string[];
}
interface ThreadOut {
  thread: {
    label?: string;
    starter: string;
    agents: Array<{ agentId: string; accountRef?: string; accountPickedBy?: string; provider?: string; model?: string; plain?: boolean }>;
  };
}
interface AgentOut {
  agent: {
    accountPolicy: "asker" | "key";
    accountKey?: string;
    accountPickedBy?: string;
    workPickedBy?: string;
    workKey?: string;
    accountFallback?: string[];
    model?: string;
    fallbackModel?: string;
  };
}
interface PolicyOut {
  allowedAccounts: "any" | "company";
  allowedModels?: string[];
  allowedProviders?: string[];
  labelProviders?: Record<string, string[]>;
}
interface DefaultsOut {
  fallback: Array<{ accountRef?: string }>;
  accountOrder?: string[];
}
interface PlacementOut {
  placement: "host" | "device" | "wait";
}

const STATUS: Readonly<Record<ProviderRow["state"], AccountStatus>> = {
  ok: "ok",
  needs_sign_in: "expired",
  failing: "failed",
};
const DRIVERS = new Set([
  "anthropic",
  "openai",
  "openrouter",
  "google",
  "xai",
  "opencode_go",
  "local",
  "custom",
  "claude_code",
  "codex",
  "grok",
]);

function driverOf(p: ProviderRow): string {
  const e = p.engine.replace(/-/g, "_");
  if (DRIVERS.has(e)) return e;
  if (p.connection === "local_model") return "local";
  return DRIVERS.has(p.providerKey) ? p.providerKey : "openrouter";
}

export interface Loaded {
  rows: AccountRow[];
  idByRef: Map<string, string>;
  itemByRef: Map<string, string>;
  where: Map<string, { base?: string; keyless?: boolean }>;
  names: Map<string, string>;
  /** A folded handle to the ref of the row that kept the account. */
  aliasOf: Map<string, string>;
  /** An older sign-in's ref to the ref of the row it is listed under. */
  underOf: Map<string, string>;
  /** The monthly cap of a Space account, in cents, by ref. */
  capOf: Map<string, number | null>;
}

/** The ref that pays for a pin: a handle that was folded into another row of the same account names that row. */
export function canonical(l: Pick<Loaded, "aliasOf">, ref: string): string {
  const [handle = "", ...field] = ref.split(".");
  const to = l.aliasOf.get(ref) ?? l.aliasOf.get(handle);
  return to === undefined ? ref : [to, ...field].join(".");
}

export async function load(ctx: Pick<Ctx, "actingFor" | "principal" | "call">): Promise<Loaded> {
  const me = ctx.actingFor ?? ctx.principal.id;
  const out = (await ctx.call("providers.list", {})) as { providers: ProviderRow[] };
  const rows: AccountRow[] = [];
  const idByRef = new Map<string, string>();
  const itemByRef = new Map<string, string>();
  const where = new Map<string, { base?: string; keyless?: boolean }>();
  const names = new Map<string, string>();
  const aliasOf = new Map<string, string>();
  const underOf = new Map<string, string>();
  const capOf = new Map<string, number | null>();
  const refById = new Map(out.providers.map((p) => [p.id, p.handle ?? p.itemId] as const));
  for (const p of out.providers) {
    const ref = p.handle ?? p.itemId;
    idByRef.set(ref, p.id);
    itemByRef.set(ref, p.itemId);
    if (p.capCents !== undefined) capOf.set(ref, p.capCents);
    for (const a of p.aliases ?? []) aliasOf.set(a, ref);
    const under = p.olderOf ? refById.get(p.olderOf) : undefined;
    if (under) underOf.set(ref, under);
    // a sign-in reads by the name the person gave it or its account, never "Claude Code 4"; the Space AI key reads as its provider, like any other
    // Codex on an OpenAI key reads in plain words next to the ChatGPT sign-in, unless the person named it
    const plain =
      p.providerKey === "codex" && p.connection === "api_key" && (!p.itemName || /^codex( \d+)?$/i.test(p.itemName))
        ? "Codex, with an API key"
        : undefined;
    const name = p.displayName ?? plain ?? p.itemName;
    if (name && p.spaceKey !== true) names.set(ref, name);
    if (p.address || p.keyless)
      where.set(ref, { ...(p.address ? { base: p.address } : {}), ...(p.keyless ? { keyless: true } : {}) });
    rows.push({
      ref,
      driver: driverOf(p),
      provider: p.providerKey,
      kind: p.connection === "subscription" ? "subscription" : "api_key",
      title: p.name,
      mine: p.scope === "mine",
      ownerId: p.scope === "mine" ? me : null,
      status: STATUS[p.state],
      lastProbeAt: null,
      spaceMayUse: p.spaceMayUse,
      ...(p.spaceKey === true ? { spaceKey: true } : {}),
      ...(under ? { older: true } : {}),
      ...(p.keepsNothing === true || p.connection === "local_model" ? { keepsNothing: true } : {}),
      ...(p.scope === "shared" && p.uses
        ? {
            uses: p.uses,
            ...(p.teamChatsForMe !== undefined ? { teamChatsForMe: p.teamChatsForMe } : {}),
            ...(p.capped === true ? { capped: true } : {}),
            cost: costTier(driverOf(p)),
          }
        : {}),
      ...(p.models?.length ? { models: p.models } : {}),
    });
  }
  return { rows, idByRef, itemByRef, where, names, aliasOf, underOf, capOf };
}

/** One entry per account: older sign-ins of a provider whose account cannot be read are listed under the row they show as (and can be removed there), and a pin to a folded handle or an older sign-in shows that row. */
export async function accountsList(
  ctx: Ctx,
  input: {
    place?: "chat" | "automation" | "agent" | "space";
    model?: string;
    agentId?: string;
    explicit?: boolean;
    runsAs?: "person" | "space";
  },
) {
  const { rows, where, names, idByRef, itemByRef, aliasOf, underOf, capOf } = await load(ctx);
  // with a place, every account says whether it can run there and why not (the same rule the resolver applies), so every picker lists the same accounts
  const place = input?.place;
  const me = ctx.actingFor ?? ctx.principal.id;
  const checks = place
    ? await (async () => {
        const policy = (
          await (ctx.call("engine.policy.get", {}) as Promise<PolicyOut>).catch(() => ({
            allowedAccounts: "any" as const,
          }))
        ).allowedAccounts;
        const personal = await (ctx.call("spaces.get", {}) as Promise<{ space?: { kind?: string } }>).then(
          (r) => r.space?.kind === "personal",
          () => false,
        );
        return { policy, onServer: !personal };
      })()
    : null;
  return {
    accounts: rows
      .filter((r) => !underOf.has(r.ref))
      .map((r) => {
        const older = rows
          .filter((o) => underOf.get(o.ref) === r.ref)
          .map((o) => ({ ref: o.ref, providerId: idByRef.get(o.ref)!, name: names.get(o.ref) ?? o.title }));
        const aliases = [
          ...[...aliasOf].filter(([, to]) => to === r.ref).map(([from]) => from),
          ...older.map((o) => o.ref),
        ];
        return {
          ...where.get(r.ref),
          ref: r.ref,
          driver: r.driver,
          kind: r.kind,
          title: r.title,
          ...(names.has(r.ref) ? { name: names.get(r.ref) } : {}),
          mine: r.mine,
          ...(r.ownerId ? { ownerId: r.ownerId } : {}),
          status: r.status,
          ...(r.lastProbeAt !== null ? { lastProbeAt: r.lastProbeAt } : {}),
          ...(r.spaceKey === true ? { spaceKey: true } : {}),
          ...(aliases.length > 0 ? { aliases } : {}),
          ...(older.length > 0 ? { older } : {}),
          ...(idByRef.get(r.ref) ? { providerId: idByRef.get(r.ref)! } : {}),
          provider: r.provider,
          ...(itemByRef.get(r.ref) ? { itemId: itemByRef.get(r.ref)! } : {}),
          ...(r.uses ? { uses: r.uses } : {}),
          ...(r.keepsNothing === true ? { keepsNothing: true } : {}),
          ...(r.capped === true ? { capped: true } : {}),
          ...(capOf.has(r.ref) ? { capCents: capOf.get(r.ref)! } : {}),
          ...(r.models?.length ? { models: [...r.models] } : {}),
          ...(place && checks
            ? usableHere(r, place, {
                me,
                policy: checks.policy,
                onServer: checks.onServer,
                ...(input.model ? { model: input.model } : {}),
                ...(input.agentId ? { agentId: input.agentId } : {}),
                ...(input.explicit === true ? { explicit: true } : {}),
                ...(input.runsAs ? { runsAs: input.runsAs } : {}),
              })
            : {}),
        };
      }),
  };
}

/** What caused the turn, as the turn engine says it, to the resolver's trigger. */
type TurnKind = "chat" | "wake" | "automation" | "goal" | "agent_work";
const TRIGGER: Readonly<Record<TurnKind, Trigger>> = {
  chat: "message",
  wake: "wake",
  automation: "task",
  goal: "goal",
  agent_work: "routine",
};

/** A person's own key that somebody else chose pays only after its owner said yes. Only a caller that stops the turn and asks is told about one (`mayAsk`); everyone else gets the next account. */
export async function accountResolve(ctx: Ctx, input: Parameters<typeof resolveFor>[1] & { mayAsk?: boolean }): ReturnType<typeof resolveFor> {
  const out = await resolveFor(ctx, input);
  if (!out.needsYes || !out.accountRef || input.mayAsk === true || input.dry === true) return out;
  const yes = ctx.db.all("SELECT 1 AS x FROM engine_paid_ok WHERE thread_id = ? AND agent_id = ? AND ref = ?", input.threadId, input.agentId, out.accountRef);
  return yes.length > 0 ? out : accountResolve(ctx, { ...input, unavailable: [...(input.unavailable ?? []), out.accountRef] });
}

async function resolveFor(
  ctx: Ctx,
  input: {
    threadId: string;
    agentId: string;
    askerId?: string;
    stepKey?: string;
    unavailable?: string[];
    kind?: TurnKind;
    dry?: boolean;
  },
) {
  const [t, seated, policy, defaults, placement, accounts] = await Promise.all([
    ctx.call("threads.get", { threadId: input.threadId }) as Promise<ThreadOut>,
    ctx.call("agents.get", { agentId: input.agentId }) as Promise<AgentOut>,
    ctx.call("engine.policy.get", {}) as Promise<PolicyOut>,
    ctx.call("engine.defaults.get", {}) as Promise<DefaultsOut>,
    ctx.call("engine.placement.decide", {
      threadId: input.threadId,
      agentId: input.agentId,
      kind: "message",
    }) as Promise<PlacementOut>,
    load(ctx),
  ]);
  const member = t.thread.agents.find((x) => x.agentId === input.agentId);
  // a plain Claude or ChatGPT chat: the person picked a service, not the agent underneath, so none of its models, keys or second choices apply and the person's own account pays
  const a: AgentOut = member?.plain ? { agent: { accountPolicy: "asker" } } : seated;
  // a pin, a key or a fallback that names a handle folded into another row of the same account pays with that row
  const c = (ref: string): string => canonical(accounts, ref);
  // the model this chat's person picked: the chat's own record, or what Set model saved for the chat (the composer's pick reaches the engine first)
  let chosen = (() => {
    try {
      return stateOf(ctx as never, input.threadId, input.agentId)?.model ?? undefined;
    } catch {
      return undefined;
    }
  })();
  // a Personal Space runs on the person's own computer, so a turn on its host is a turn on their computer: their sign-in needs no "the Space may use it" switch there
  const personal = await (ctx.call("spaces.get", {}) as Promise<{ space?: { kind?: string } }>).then(
    (r) => r.space?.kind === "personal",
    () => false,
  );
  // a Space account fits when its provider lists the turn's model: the Vault's kept list, else the one this engine saved from its last test
  for (const r of accounts.rows)
    if (!r.mine && !r.models?.length) {
      try {
        const m = savedTested(ctx.db as never, r.ref);
        if (m.length > 0) r.models = m;
      } catch {
        /* nothing saved */
      }
    }
  // a model the account refused for good (a region it is not served in, not in its plan) is never what a turn falls back to, so Auto and the account's default never land on it (model-health.ts)
  for (const r of accounts.rows) {
    if (!r.models?.length) continue;
    try {
      const bad = unavailableFor(ctx.db as never, r.ref, ctx.now());
      if (bad.size > 0) r.models = r.models.filter((m) => !bad.has(m));
    } catch {
      /* nothing marked */
    }
  }
  const trigger: Trigger = input.stepKey ? "task" : TRIGGER[input.kind ?? "chat"];
  // the composer's check before sending: the caller is the one who would ask (their own accounts, their team chats)
  const asker = input.askerId ?? (input.dry === true ? (ctx.actingFor ?? ctx.principal.id) : undefined);
  // which model answers (design part 26): what was kept for this chat, else the person's own choice for this agent, else what the agent starts with. An empty model is no model.
  const kept = chosen || member?.model || undefined;
  const asked = !input.stepKey && (input.kind === undefined || input.kind === "chat" || input.kind === "wake");
  const saved = !kept && asked && asker && !member?.plain ? (myModel(ctx.db as never, asker, input.agentId) ?? undefined) : undefined;
  // a choice saved before the Space stopped allowing it is left alone; its company is checked here by the model's own name
  const mine =
    saved &&
    spaceAllows(policy, {
      label: t.thread.label,
      model: saved.model,
      company: saved.provider ?? providerOfModel(saved.model),
    })
      ? saved
      : undefined;
  const named = kept || mine?.model || a.agent.model || undefined;
  const usual = named && listedName(named, accounts.rows);
  const pay = (
    model: string | undefined,
    provider: string | undefined,
    picked: boolean,
    passed: readonly string[] = [],
    unpinned: ReadonlySet<string> = new Set(),
  ) => {
    const chatRef = member?.accountRef && !unpinned.has(c(member.accountRef)) ? c(member.accountRef) : undefined;
    const keyed = !(a.agent.accountKey && unpinned.has(c(a.agent.accountKey)));
    const unavailable = [
      ...(input.unavailable ?? []).map(c),
      ...passed,
      // a thread with Restricted data runs only on an account that keeps nothing: every other account is passed over
      ...(t.thread.label === "restricted"
        ? accounts.rows.filter((r) => r.keepsNothing !== true).map((r) => r.ref)
        : []),
    ];
    return resolveAccount({
      starter: t.thread.starter,
      ...(asker ? { steerer: asker } : {}),
      trigger,
      ...(trigger === "routine" ? { routineOwner: input.askerId ?? t.thread.starter } : {}),
      ...(model ? { model } : {}),
      // the person chose the chat's account and its model together: a list that does not have the model fails the turn rather than run elsewhere
      ...(chatRef && member?.model ? { modelPinned: true } : {}),
      ...(picked ? { modelPicked: true } : {}),
      ...(chatRef ? { threadAccountRef: chatRef } : {}),
      ...(chatRef && member?.accountPickedBy ? { threadAccountBy: member.accountPickedBy } : {}),
      agent: {
        agentId: input.agentId,
        accountPolicy: keyed ? a.agent.accountPolicy : "asker",
        ...(a.agent.accountKey && keyed ? { accountKey: c(a.agent.accountKey) } : {}),
        ...(a.agent.workKey ? { workKey: c(a.agent.workKey) } : {}),
        ...(a.agent.accountPickedBy ? { accountKeyBy: a.agent.accountPickedBy } : {}),
        ...(a.agent.workPickedBy ? { workKeyBy: a.agent.workPickedBy } : {}),
        ...(a.agent.accountFallback?.length ? { accountFallback: a.agent.accountFallback.map(c) } : {}),
        ...(provider ? { provider } : {}),
      },
      ...(input.stepKey ? { stepKey: c(input.stepKey) } : {}),
      backupRefs: defaults.fallback.flatMap((f) => (f.accountRef ? [c(f.accountRef)] : [])),
      policy: policy.allowedAccounts,
      accounts: accounts.rows,
      ...(defaults.accountOrder?.length ? { order: defaults.accountOrder.map(c) } : {}),
      onServer: placement.placement !== "device" && !personal,
      ...(unavailable.length ? { unavailable } : {}),
    });
  };
  const providerFor = (model: string): string | undefined =>
    (model === mine?.model ? (mine.provider ?? undefined) : undefined) ?? providerOfModel(model);

  // a model nobody kept for this chat moves to the agent's second model when no account can serve the usual one, or it is full
  const second = a.agent.fallbackModel || undefined;
  const choice =
    !kept && usual && second && second !== usual
      ? eitherModel({
          usual,
          second,
          accounts: accounts.rows,
          makerOf: providerFor,
          spent: (ref, m) => modelLimits(ctx.db as never, ref, ctx.now()).has(m),
          pay: (m, passed, unpinned) => pay(m, providerFor(m), true, passed, unpinned),
          pinned: [member?.accountRef, a.agent.accountKey].flatMap((ref) => (ref ? [c(ref)] : [])),
          allowed: (m, company) => spaceAllows(policy, { label: t.thread.label, model: m, company }),
        })
      : undefined;
  let res = choice?.res;
  const model = choice?.model ?? usual;
  const full = choice?.full ?? false;
  // neither can run, or there is no second model: the usual one, with the resolver's own words and swaps
  // where the Space's rule kept the second model out, the resolver's own swap to an account's default stays out too
  const picked = Boolean(member?.model || chosen || mine || choice?.refused);
  const asUsual = (passed: readonly string[]) =>
    pay(usual, member?.provider ?? (usual ? providerFor(usual) : undefined), picked, passed);
  res ??= asUsual([]);
  // the Space's rule on whoever would answer: an account it does not allow is passed over, and when none is left the person reads why
  const rowOf = (ref: string | null) => accounts.rows.find((r) => r.ref === ref);
  const rule = (m: string | undefined, company: string | undefined) =>
    ruleRefusal(policy, { label: t.thread.label, model: m, company });
  /** The model an account would swap in for the chat's: its first one the rule allows, else its first one. */
  const swapOf = (r: NonNullable<typeof res>): string | undefined => {
    const row = rowOf(r.accountRef);
    return row?.models?.find((m) => rule(m, row.provider) === null) ?? row?.models?.[0];
  };
  // only a swap that has somewhere to go: a model the account lists, or a provider that runs one of its own (OpenRouter). An ordinary key with no list keeps the chat's model.
  const swaps = (r: NonNullable<typeof res>): boolean =>
    Boolean(r.modelFallback) && (swapOf(r) !== undefined || PROVIDER_DEFAULT_DRIVERS.has(rowOf(r.accountRef)?.driver ?? ""));
  let stopped: string | null = null;
  const passed: string[] = [];
  while (res.allowed && res.accountRef && !passed.includes(res.accountRef)) {
    const why = rule(swaps(res) ? swapOf(res) : model, rowOf(res.accountRef)?.provider);
    if (why === null) break;
    stopped ??= why;
    passed.push(res.accountRef);
    res = asUsual(passed);
  }
  // the models a refusal offers are only ones the rule allows
  const served = res.servedModels?.filter((m) =>
    accounts.rows.some((r) => r.models?.includes(m) && rule(m, r.provider) === null),
  );
  if (res.noModel && res.servedModels?.length && !served?.length)
    stopped ??= rule(
      res.servedModels[0],
      accounts.rows.find((r) => r.models?.includes(res!.servedModels![0]!))?.provider,
    );
  if (stopped !== null && (!res.allowed || passed.includes(res.accountRef ?? "")))
    raise(ctx as never, "permission.provider_label", stopped, { reason: "policy_model" });
  const toSecond = model !== usual;
  // nothing names a model, and the paying key's provider runs on its own default (OpenRouter): the Space policy is checked first, since the model is not known before the turn runs
  const payingRow = res.allowed && res.accountRef ? accounts.rows.find((r) => r.ref === res.accountRef) : undefined;
  if (model === undefined && payingRow && PROVIDER_DEFAULT_DRIVERS.has(payingRow.driver)) {
    const why = providerDefaultBlocked(
      { allowedModels: policy.allowedModels ?? [], allowedProviders: policy.allowedProviders ?? [] },
      payingRow.driver,
    ); // the driver is the provider id for these
    if (why !== null) raise(ctx as never, "permission.provider_label", PROVIDER_DEFAULT_WORDS, { reason: why });
  }
  // nothing names a model, on a person's API key: the default nobody chose, from the key's own list (first-model.ts). Resolved per turn and never written: the label shows what ran.
  let runModel = model;
  if (model === undefined && payingRow && input.dry !== true) {
    const d = await defaultModelFor(
      {
        db: ctx.db as never,
        now: typeof ctx.now === "function" ? ctx.now() : Date.now(),
        call: (cap, i) => ctx.call(cap as never, i as never),
        policy: {
          allowedModels: policy.allowedModels ?? [],
          allowedProviders: policy.allowedProviders ?? [],
          labelProviders: policy.labelProviders ?? {},
        },
      },
      {
        ref: payingRow.ref,
        driver: payingRow.driver,
        provider: payingRow.provider ?? payingRow.driver,
        kind: payingRow.kind,
        providerId: accounts.idByRef.get(payingRow.ref),
        models: payingRow.models,
      },
    );
    if (d.why === "policy")
      raise(ctx as never, "permission.provider_label", PROVIDER_DEFAULT_WORDS, { reason: "policy_model" });
    runModel = d.model;
  }
  // the Vault item behind the account, so the turn worker can meter usage against it (record_usage itemId)
  const itemId = res.accountRef ? accounts.itemByRef.get(res.accountRef) : undefined;
  // an account ahead of this one was passed over: what pays is a fallback, whatever the reason word says
  const fellBack =
    res.accountRef !== null &&
    res.tried.some(
      (a) =>
        !a.used && (a.why === "expired" || a.why === "failed" || a.why === "failed_this_turn" || a.why === "capped"),
    );
  return {
    accountRef: res.accountRef,
    payer: res.payer,
    reason: res.reason,
    allowed: res.allowed,
    ...(itemId ? { itemId } : {}),
    ...(fellBack ? { fellBack: true } : {}),
    ...(res.needsYes ? { needsYes: true } : {}),
    ...(res.pin ? { pin: res.pin } : {}),
    ...(fellBack
      ? (() => {
          const c = res.tried.find((a) => !a.used && a.why === "capped");
          return c ? { cappedFrom: c.ref } : {};
        })()
      : {}),
    ...(res.via && ["chat_key", "thread", "work", "step", "space", "backup"].includes(res.via) ? { via: res.via } : {}),
    ...(res.allowed && runModel ? { model: runModel } : {}),
    // the chat opened on the agent's own model; a turn that runs the person's choice has to say which
    ...(res.allowed && usual && !toSecond && !res.modelFallback && (usual !== named || (mine && mine.model !== a.agent.model))
      ? { useModel: usual }
      : {}),
    ...(!res.allowed && res.noModel
      ? { why: "no_model" as const, ...(model ? { model } : {}), servedModels: served ?? [] }
      : !res.allowed && res.unblock
        ? { why: res.unblock.why }
        : {}),
    ...(toSecond ? { modelFallback: { from: usual!, to: model!, ...(full ? { why: "full" as const } : {}) } } : {}),
    ...(swaps(res) && res.accountRef && model
      ? { modelFallback: { from: model, ...(swapOf(res) ? { to: swapOf(res)! } : {}) } }
      : {}),
  };
}

export async function accountProbe(ctx: Ctx, input: { accountRef: string }) {
  const loaded = await load(ctx);
  const { rows, idByRef } = loaded;
  input = { ...input, accountRef: canonical(loaded, input.accountRef) };
  const result = await probeAccount(
    {
      find: (ref) => rows.find((r) => r.ref === ref),
      run: async (row): Promise<ProbeResult> => {
        const id = idByRef.get(row.ref);
        if (!id)
          return { ok: false, error: { code: "provider.auth_failed", message: "No connection for this account." } };
        const r = (await ctx.call("providers.test", { providerId: id })) as {
          ok: boolean;
          models: string[];
          detail?: string;
        };
        if (r.ok) return { ok: true, models: r.models.length };
        const code = row.status === "expired" ? "auth.expired" : "provider.auth_failed";
        return { ok: false, error: { code, message: r.detail ?? "The provider did not accept this account." } };
      },
      record: () => {},
      now: () => ctx.now(),
    },
    input.accountRef,
  ).catch((e: unknown) => {
    if (e instanceof UnknownAccount) {
      throw new VyreErr({
        code: "validation.not_found",
        message: "There is no such account.",
        retryable: false,
        traceId: ctx.trace.traceId,
        next: [{ kind: "report", label: "Report a problem" }],
      });
    }
    throw e;
  });
  if (result.ok) return { ok: true, ...(result.models !== undefined ? { models: result.models } : {}) };
  const code = result.error?.code ?? "provider.unavailable";
  return {
    ok: false,
    error: {
      code,
      message: result.error?.message ?? "The provider did not answer.",
      next: [
        {
          kind: code === "auth.expired" ? "reconnect" : "open_settings",
          label: code === "auth.expired" ? "Sign in again" : "Open AI settings",
        },
      ],
      traceId: ctx.trace.traceId,
    },
  };
}
