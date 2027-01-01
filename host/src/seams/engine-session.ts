// The host ports the engine's session opener stands on (packet P-L2_23c; the opener itself is agent/src/drivers/open, which the engine module builds with these).
// Layer rule (boundaries.json): host never imports agent or modules, so everything here is a plain structural port the module passes on, the way events-ports.ts is.
//
//   source     Vault lookup for a handle, for an agent acting for a person. Access is the vault.use capability through the invoke pipeline (level use, the label-vs-provider rule, the audit
//              row); only after it says yes is the value read from the Vault port. The value leaves this file in one return and is never logged, stored or put in an error.
//   reportMiss vault.report_scrub_miss with ids and place only.
//   mcp        mcp.session.mint and mcp.session.close for the loopback endpoint of a CLI engine: a token that encodes the agent, the person it acts for and the thread.
//   saveSignin sign-in files a CLI rewrote during a turn, saved back to the Vault item they came from (signin-refresh.ts). Present only when the daemon wires the save.
import { lookup as dnsLookup } from "node:dns/promises";
import { setKeyUseSink } from "../../../sandbox/src/egress-ledger.ts";
import { setSpendSink } from "../../../sandbox/src/egress-meter.ts";
import { setSweep } from "../../../sandbox/src/egress-sweep.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";
import type { CtxSeed, Invoke } from "../invoke.ts";
import { HANDLE } from "./ports.ts";
import { ENGINE_KEY_PURPOSE } from "../../../lib/outside.ts";
import type { VaultPort } from "./ports.ts";
import type { SigninRefresh } from "./signin-refresh.ts";

export type VaultLookup =
  | {
      kind: "value";
      itemId: string;
      value: string;
      spaceOnly: boolean;
      injectIntoDeployments: boolean;
      allowedHosts?: readonly string[];
      allowedPaths?: readonly string[];
      allowedMethods?: readonly string[];
      allowedPlaces?: readonly string[];
      signinNo?: string;
    }
  | { kind: "unknown" }
  | {
      kind: "denied";
      reason:
        | "no_access"
        | "provider_label"
        | "other"
        | "team_agent"
        | "team_shared"
        | "team_unknown_agent"
        | "person_cannot_see"
        | "needs_approval";
      /** The Gate task a use held for approval waits on (reason needs_approval). */
      taskId?: string;
    };

export interface EngineSessionHost {
  source: {
    exists?(
      handle: string,
      who: { agentId: string; asker: string; where: "host" | "device" | "computer"; place?: string; device?: string },
    ): Promise<{ exists: boolean; allowsHosts: boolean }>;
    lookup(
      handle: string,
      who: {
        agentId: string;
        asker: string;
        where: "host" | "device" | "computer";
        account?: boolean;
        /** A person wrote this handle into a connected app: the server opens it for the app, as it does for the AI account. */
        app?: boolean;
        /** The chat the use is made in: a use held for approval is then a card in it, and a pass that approval leaves is for it alone. */
        threadId?: string;
        place?: string;
        device?: string;
      },
    ): Promise<VaultLookup>;
  };
  reportMiss(r: {
    itemId: string;
    place: "terminal" | "http" | "browser" | "file" | "chat";
    traceId: string;
  }): Promise<void>;
  mcp: {
    mint(i: {
      principal: string;
      actingFor: string;
      threadId: string;
      traceId: string;
    }): Promise<{ sessionId: string; sessionToken: string; url: string; expiresAt: number }>;
    close(sessionId: string): Promise<void>;
  };
  saveSignin?: SigninRefresh["save"];
  /** The addresses a host name answers with: the engine tells a keyless local server given by name from a remote one with it. */
  resolveHost?(host: string): Promise<string[]>;
  /** A key use held for approval was approved (by its Gate task): keep the answer the Gate got, so the turn that waits for it goes on without asking the Gate again. False when nothing here waits on that task. */
  approveUse?(taskId: string, output: unknown): boolean;
  /**
   * The budget door for a model step (K9): `reserve` holds a ceiling for the chat (the door takes the project from it once) and the hold is settled with the step's real cost or released; `line` is the
   * plain sentence for a refusal. Absent: steps are not reserved and a turn is metered when it ends.
   */
  stepBudget?: {
    reserve(r: { thread: string | null; asker: string | null; agentId?: string | null; ceilingMicros: number; lifeMs: number }): Promise<
      | {
          ok: true;
          project: string | null;
          settle(
            actualMicros: number,
            record: (actualMicros: number, project: string | null) => unknown,
          ): Promise<number>;
          release(): void;
        }
      | { ok: false; hit: unknown }
    >;
    line(hit: unknown): string;
    /** The refusal's own reason when it has one: a goal's budget, which the turn waits for. */
    code?(hit: unknown): string | undefined;
  };
}

export interface EngineSessionHostDeps {
  /** Where a failure is explained: the handle and the field NAME it asked for and the code, never a value. */
  log?(msg: string, attrs?: Record<string, unknown>): void;
  invoke: Invoke;
  vault: VaultPort;
  /** The Space the Vault is read for. */
  space: string;
  /** How long a turn waits for a locked Vault key to arrive (the person unlocks in place, or the app is still handing it over after a start) before it reports the Vault as locked. Default 0: the first read that finds no key (after one try to get it back) fails with engine.vault_locked at once, the chat parks the turn and shows Unlock, and the turn goes on by itself when the key arrives. A turn that looked busy for 45 s (owner, 2 Dec) looked broken. */
  lockedWaitMs?: number;
  /** How often it looks again while waiting. Default 2 s. */
  lockedPollMs?: number;
  /** Whether this node holds the person's Vault key right now (the keyring). Absent: not known. */
  keyHeld?(person: string): boolean;
  /** Ask for the key to be there again (the node reopens it from the sign-in's wrap, or the app hands it over): true when it is held afterwards. Tried once before a turn waits. */
  rehand?(person: string): Promise<boolean>;
  /** The daemon sets it: the paid runs kept before a restart are taken back at start (host/src/seams/engine.ts). Absent (tests): at the first sweep. */
  restoreWatched?: boolean;
  /** Called once with what must end when the server stops, before its databases close. */
  atStop?(end: () => void): void;
  /** For tests. */
  sleep?(ms: number): Promise<void>;
  /** The addresses a host name answers with (tests replace it). Default: the system's lookup. */
  lookup?(host: string): Promise<string[]>;
  /** How long a name may take to look up, in ms (tests shorten it). Default 2,000. */
  lookupMs?: number;
  now?(): number;
  /** The host's save of refreshed CLI sign-in files (signin-refresh.ts). Omitted: a refresh is not saved back. */
  saveSignin?: SigninRefresh["save"];
  /** The Space's budget door for model steps (host/src/daemon/step-budget-port.ts). Omitted: no step reserves anything. */
  stepBudget?: EngineSessionHost["stepBudget"];
}

/** The agent id of an automation AI step that runs as no agent in particular (the same word as modules/engine/step-turn.ts STEP_AGENT; host never imports a module). */
const STEP_AGENT = "step";
/** The model menu asking a CLI engine for its own list (agent/src/drivers/open/opener.ts LIST_AGENT): no agent is in it, the person's own sign-in is read. */
const MODEL_LIST_AGENT = "model-list";
/** Work that has no agent of its own and asks as the person it is for: an AI step, and a one-shot request (the room digest: modules/engine/runtime.ts oneShot, agentId "room-digest"). A pseudo-agent id is no member of the Space, so the Vault would refuse it. */
const NOT_AN_AGENT: ReadonlySet<string> = new Set([STEP_AGENT, "room-digest", "memory-upkeep", MODEL_LIST_AGENT]);
const SYSTEM = { kind: "service", id: "svc_host" } as const;
const TRACE_ID = /^[0-9a-f]{32}$/;

/** The code of a failed invoke (a HostError carries the shaped error), or null for anything else. */
/** The reason a refusal carries in its details, when it has one. */
function reasonOf(e: unknown): string | null {
  const x = e as { details?: { reason?: unknown }; error?: { details?: { reason?: unknown } } } | null;
  const r = x?.error?.details?.reason ?? x?.details?.reason;
  return typeof r === "string" ? r : null;
}

function codeOf(e: unknown): string | null {
  const x = e as { error?: { code?: unknown }; code?: unknown } | null;
  const c = x?.error?.code ?? x?.code;
  return typeof c === "string" ? c : null;
}

/** A vault key that is closed: by its reason, or in the words the vault module uses (use.ts) when it throws a plain error. */
function vaultLocked(e: unknown): boolean {
  const x = e as {
    message?: unknown;
    details?: { reason?: unknown };
    error?: { message?: unknown; details?: { reason?: unknown } };
  } | null;
  const reason = x?.error?.details?.reason ?? x?.details?.reason;
  const message = x?.error?.message ?? x?.message;
  return (
    reason === "vault_locked" ||
    (typeof message === "string" &&
      /vault key is locked|sign-ins are locked|Vault key is not on this server/i.test(message))
  );
}

/** Plain words for a Vault refusal that is not about access: what is wrong with the item or the field the turn asked for. */
function whyUnusable(e: unknown, code: string | null): string {
  const x = e as { message?: unknown; error?: { message?: unknown } } | null;
  const m = String(x?.error?.message ?? x?.message ?? "");
  const field = /no field (\w+)/i.exec(m)?.[1];
  if (field) return `That account's Vault item has no ${field} field. Sign in to it again.`;
  return code === "validation.not_found"
    ? "The Vault item for that account is gone or not shared with you. Sign in to it again."
    : "The Vault could not use that account's item. Sign in to it again.";
}

/** What failed, with no text the Vault or a provider sent (it can carry a secret): the code when there is one, else the kind of error. */
function plainCause(e: unknown, code: string | null): string {
  if (code !== null) return `${code}.`;
  const kind = e instanceof Error && e.name !== "" ? e.name : "an unknown error";
  return `the read failed (${kind}).`;
}

/** An error the turn engine reads the code of (agent/src/turn-engine/engine.ts), so the failure reaches the chat under that code. */
function coded(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

export function createEngineSessionHost(d: EngineSessionHostDeps): EngineSessionHost {
  // A key used at a sandbox's edge is a ledger entry (a vault use, in Activity like any other) before it goes out; the proxy fills nothing when this cannot be written (sandbox/src/egress-ledger.ts).
  // What a paid API cost at a sandbox's edge is recorded as the money of the chat it was spent in (engine.spend.record_tool). The price is the provider's own figure or a row of the proxy's table, never the agent's.
  setSpendSink(async (e) => {
    const r = await d.invoke(
      "engine.spend.record_tool",
      {
        tool: e.tool,
        costMicros: e.costMicros,
        estimated: e.estimated,
        ...(e.unknown ? { unknown: true } : {}),
        ...(e.key ? { key: e.key } : {}),
        ...(e.threadId ? { threadId: e.threadId } : {}),
        ...(e.turnId ? { turnId: e.turnId } : {}),
      },
      { space: d.space, principal: { ...SYSTEM }, preAuth: true, origin: "engine" },
    );
    if (r.status !== "ok") throw new Error("the cost of a paid tool could not be recorded");
  });
  // A run the proxy saw start and not end is asked after on the host: the Vault gives the key again for the person it belongs to (egress-sweep.ts).
  const watchCall = async (op: "add" | "done", p: { host: string; id: string } & object): Promise<void> => {
    const { id, ...rest } = p;
    const r = await d.invoke(
      "vault.watch_run",
      { op, ...rest, runId: id },
      { space: d.space, principal: { ...SYSTEM }, preAuth: true, origin: "engine" },
    );
    if (r.status !== "ok") throw new Error("the run being watched could not be kept");
  };
  // the Vault looks hourly for a key that ends within 24 hours and tells its owner (once per item per day); the daemon starts the round, which then arms itself
  if (d.restoreWatched === true) {
    // A first look 20 s after start, so a boot adds no job of its own to the queue, then every 30 s while the Vault is not up yet, a few times. The timers never hold the process open.
    // A server that stopped in between has closed its databases: the look is left to the next start.
    let over = false;
    d.atStop?.(() => {
      over = true;
    });
    const start = (left: number): void => {
      realClock
        .setTimer(left === 6 ? 20_000 : 30_000, () => {
          if (over) return;
          void d
            .invoke(
              "vault.key_expiry.sweep",
              {},
              { space: d.space, principal: { ...SYSTEM }, preAuth: true, origin: "engine" },
            )
            .then((r) => {
              if (r.status !== "ok") throw new Error("not yet");
            })
            .catch(() => {
              if (left > 0 && !over) start(left - 1);
            });
        })
        .unref?.();
    };
    start(6);
  }
  setSweep({
    restoreAtStart: d.restoreWatched === true,
    now: () => realClock.now(),
    every: (ms, fn) => {
      const t = realClock.setEvery(ms, fn);
      t.unref?.(); // the sweep's turn must not hold the process open
      return t;
    },
    fetchSecret: (ref, asker) => d.vault.secret(ref, d.space, asker),
    rulesOf: async (itemId) => {
      const r = await d.invoke(
        "vault.watch_run",
        { op: "rules", itemId },
        { space: d.space, principal: { ...SYSTEM }, preAuth: true, origin: "engine" },
      );
      if (r.status !== "ok") throw new Error("the rules of an item could not be read");
      const rules = (
        r.output as { rules?: { hosts?: string[]; paths?: string[]; methods?: string[]; places?: string[] } }
      ).rules;
      return rules ? { ...rules, hosts: rules.hosts ?? [] } : null;
    },
    store: {
      add: async (p) => {
        // the person the run is for may use this key: asked as them, as any use of it is (a Shared item's grant is theirs to hold)
        const [item = ""] = (p.ref ?? "").slice(1).split(".");
        const service = (p.asker ?? "").startsWith("svc_");
        const ok = await d.invoke(
          "vault.handle.check",
          { item },
          { space: d.space, principal: { kind: service ? "service" : "person", id: p.asker ?? "" }, origin: "engine" },
        );
        if (ok.status !== "ok" || (ok.output as { exists?: unknown } | null)?.exists !== true)
          throw new Error("that person may not use that key");
        await watchCall("add", p);
      },
      done: async (host, id) => {
        await watchCall("done", { host, id });
      },
      list: async () => {
        const r = await d.invoke(
          "vault.watch_run",
          { op: "list" },
          { space: d.space, principal: { ...SYSTEM }, preAuth: true, origin: "engine" },
        );
        if (r.status !== "ok") throw new Error("the runs being watched could not be read");
        const runs = (r.output as { runs?: Array<Record<string, unknown>> }).runs ?? [];
        return runs.map((x) => ({ ...x, id: String(x["runId"]) })) as never;
      },
    },
  });
  setKeyUseSink(
    async (e) => {
      const r = await d.invoke(
        "vault.key_used",
        { ...e },
        { space: d.space, principal: { ...SYSTEM }, preAuth: true, origin: "engine" },
      );
      if (r.status !== "ok") throw new Error("the use of a key could not be recorded");
    },
    { ledger: true },
  );
  /** An engine trace id is 32 hex; one that is not (a test double) is left out and the pipeline starts its own. */
  const traceOf = (id: string): Pick<CtxSeed, "trace"> =>
    TRACE_ID.test(id) ? { trace: { traceId: id, spanId: "0".repeat(16) } } : {};

  type Who = {
    agentId: string;
    asker: string;
    where: "host" | "device" | "computer";
    account?: boolean;
    /** A person wrote this handle into a connected app: the server opens it for the app, as it does for the AI account. */
    app?: boolean;
    threadId?: string;
    place?: string;
    device?: string;
  };
  /** Who asks the Vault: the agent acting for the person in a chat; the person, or a Space automation's own service, for an AI step that names no agent. */
  const seedOf = (who: Who) => {
    const agentic = !NOT_AN_AGENT.has(who.agentId);
    const service = !agentic && who.asker.startsWith("svc_");
    return agentic
      ? {
          space: d.space,
          principal: { kind: "agent" as const, id: who.agentId },
          actingFor: who.asker,
          origin: "engine",
          ...(who.threadId ? { thread: who.threadId } : {}),
        }
      : {
          space: d.space,
          principal: { kind: service ? ("service" as const) : ("person" as const), id: who.asker },
          origin: "engine",
          ...(service ? { preAuth: true } : {}),
        };
  };

  const clock = d.now ?? Date.now;
  /** Key uses held for approval, by their Gate task, and the approved answers waiting for the turn that asked (kept ten minutes, spent once). */
  const pendingUses = new Map<string, string>();
  const approvedUses = new Map<string, { output: unknown; until: number }>();
  /** Whose pass it is: the person, the agent and the chat of the turn, and the handle; only the turn's own account key has one. */
  const passKey = (who: { asker: string; agentId: string; threadId?: string }, handle: string): string => `${who.asker}|${who.agentId}|${who.threadId ?? ""}|${handle}`;

  /**
   * The Space AI key, for the turn's own account only (who.account: the driver's authorizer, never a tool call). Its item is Restricted, so vault.use refuses every member; providers.space_key.use
   * checks the handle is the Space AI key and leaves the audit row for the person, and the value is read here, Shared only, straight into the provider request. Null: not the Space AI key.
   */
  const spaceKeyOnce = async (handle: string, who: Who): Promise<VaultLookup | null> => {
    try {
      // a use a person approved from its hold is not asked again: the approved answer is spent once, by the turn that was waiting for it
      const useKey = passKey(who, `${handle}|space`);
      const spent = approvedUses.get(useKey);
      if (spent) approvedUses.delete(useKey);
      const r =
        spent && spent.until > clock()
          ? ({ status: "ok", output: spent.output } as const)
          : await d.invoke("providers.space_key.use", { handle }, { ...seedOf(who), keyTake: true });
      // the Space key is held for a person's approval: said as itself, with the task that decides it, so the turn waits for the answer instead of reading as a sign-in that is gone
      if (r.status === "held") {
        if (pendingUses.size >= 200) pendingUses.delete(pendingUses.keys().next().value as string);
        pendingUses.set(r.taskId, useKey);
        return { kind: "denied", reason: "needs_approval", taskId: r.taskId };
      }
      const itemId = r.status === "ok" ? (r.output as { itemId?: unknown } | null)?.itemId : undefined;
      if (typeof itemId !== "string") return null;
      const value = await d.vault.secret(handle, d.space);
      return { kind: "value", itemId, value, spaceOnly: false, injectIntoDeployments: false };
    } catch {
      return null;
    }
  };

  const lookupOnce = async (handle: string, who: Who): Promise<VaultLookup> => {
    // the turn's own account: the Space AI key is tried before saying the person's sign-in is gone, since a member cannot use that key by name (it reads as no such item to them) but
    // runs on it through providers.space_key.use (rc.26 tag blocker, 12 Nov)
    let got: VaultLookup;
    try {
      got = await useOnce(handle, who);
    } catch (e) {
      if (who.account === true && HANDLE.test(handle) && codeOf(e) === "engine.signin_missing") {
        const space = await spaceKeyOnce(handle, who);
        if (space) return space;
      }
      throw e;
    }
    if (got.kind !== "value" && who.account === true && HANDLE.test(handle))
      return (await spaceKeyOnce(handle, who)) ?? got;
    return got;
  };

  /** Is this an item the caller may use, and has it hosts? Asked of the Vault without recording a use, so a command that is refused for its rule leaves no use behind. */
  const existsOnce = async (handle: string, who: Who): Promise<{ exists: boolean; allowsHosts: boolean }> => {
    if (!HANDLE.test(handle)) return { exists: false, allowsHosts: false };
    const [item = ""] = handle.slice(1).split(".");
    try {
      const agentic = !NOT_AN_AGENT.has(who.agentId);
      const service = !agentic && who.asker.startsWith("svc_");
      const r = await d.invoke(
        "vault.handle.check",
        { item },
        agentic
          ? { space: d.space, principal: { kind: "agent", id: who.agentId }, actingFor: who.asker, origin: "engine" }
          : { space: d.space, principal: { kind: service ? "service" : "person", id: who.asker }, origin: "engine" },
      );
      const out = r.status === "ok" ? (r.output as { exists?: unknown; allowsHosts?: unknown } | null) : null;
      return { exists: out?.exists === true, allowsHosts: out?.allowsHosts === true };
    } catch {
      return { exists: false, allowsHosts: false };
    }
  };

  const useOnce = async (handle: string, who: Who): Promise<VaultLookup> => {
    // Only a Vault handle is looked up; a sealed record field or a hashtag the model wrote is not one.
    if (!HANDLE.test(handle)) return { kind: "unknown" };
    const [item = "", field] = handle.slice(1).split(".");
    try {
      // A chat turn is an agent acting for a person. An automation's AI step that names no agent has none in the chat sense: it is the person's own Run, or a Space automation's own service,
      // so the key is asked for as that principal (the step's marker is "step", as in modules/engine/step-turn.ts). A service reads Shared items only.
      const agentic = !NOT_AN_AGENT.has(who.agentId);
      const service = !agentic && who.asker.startsWith("svc_");
      // a use a person approved from its hold is not asked again: the approved answer is spent once, by the turn that was waiting for it
      // (only the turn's own account key: a tool's fill of the same handle never spends it, and never makes one)
      const useKey = who.account === true ? passKey(who, handle) : null;
      const spent = useKey === null ? undefined : approvedUses.get(useKey);
      if (spent && useKey !== null) approvedUses.delete(useKey);
      const r =
        spent && spent.until > clock()
          ? ({ status: "ok", output: spent.output } as const)
          : await d.invoke(
              "vault.use",
              { item, ...(field === undefined ? {} : { fields: [field] }), purpose: ENGINE_KEY_PURPOSE },
              agentic
                ? { space: d.space, principal: { kind: "agent", id: who.agentId }, actingFor: who.asker, origin: "engine", ...(who.threadId ? { thread: who.threadId } : {}), ...(who.account === true || who.app === true ? { keyTake: true } : {}) }
                : { space: d.space, principal: { kind: service ? "service" : "person", id: who.asker }, origin: "engine" },
            );
      // a use the person's rules hold for approval is said as itself, with the task that decides it: the turn waits for that answer (approveUse), and it is not "no access"
      if (r.status === "held") {
        if (useKey === null) return { kind: "denied", reason: "needs_approval" };
        if (pendingUses.size >= 200) pendingUses.delete(pendingUses.keys().next().value as string);
        pendingUses.set(r.taskId, useKey);
        return { kind: "denied", reason: "needs_approval", taskId: r.taskId };
      }
      if (r.status !== "ok") return { kind: "denied", reason: "no_access" };
      const itemId = (r.output as { itemId?: unknown } | null)?.itemId;
      if (typeof itemId !== "string") return { kind: "unknown" };
      const asker = service ? undefined : who.asker;
      // files of a sign-in carry its number to the engine (credential-files.ts), read with them in one step
      let signinNo: string | undefined;
      const read = async (): Promise<string> => {
        const both = field === "credentials" ? d.vault.signinSecret : undefined;
        if (!both) return d.vault.secret(handle, d.space, asker);
        const got = await both(itemId, handle, asker);
        signinNo = got.signinNo;
        return got.value;
      };
      let value: string;
      try {
        value = await read();
      } catch (first) {
        // The key is not on this node (the app was updated or restarted and has not handed it over yet): try to get it back once and read again, before the turn waits or fails
        const missing = vaultLocked(first) || (asker !== undefined && d.keyHeld !== undefined && !d.keyHeld(asker));
        if (!missing) throw first;
        d.log?.("the vault key was not on this node for a read", {
          handle: item,
          field: field ?? null,
          class: first instanceof Error ? first.name : "unknown",
        });
        if (asker === undefined || !d.rehand || !(await d.rehand(asker).catch(() => false)))
          throw Object.assign(first instanceof Error ? first : new Error(String(first)), {
            details: { reason: "vault_locked" },
          });
        value = await read();
      }
      // where the item says its key may be sent from a sandbox (vault.use names them; the sandbox proxy fills the key only toward these)
      const named = (r.output as { allowedHosts?: unknown } | null)?.allowedHosts;
      const allowedHosts = Array.isArray(named) ? named.filter((h): h is string => typeof h === "string") : [];
      const strs = (v: unknown): string[] =>
        Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
      const allowedPaths = strs((r.output as { allowedPaths?: unknown } | null)?.allowedPaths);
      const allowedMethods = strs((r.output as { allowedMethods?: unknown } | null)?.allowedMethods);
      const allowedPlaces = strs((r.output as { allowedPlaces?: unknown } | null)?.allowedPlaces);
      return {
        kind: "value",
        itemId,
        value,
        ...(signinNo ? { signinNo } : {}),
        spaceOnly: false,
        injectIntoDeployments: false,
        ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
        ...(allowedPaths.length > 0 ? { allowedPaths } : {}),
        ...(allowedMethods.length > 0 ? { allowedMethods } : {}),
        ...(allowedPlaces.length > 0 ? { allowedPlaces } : {}),
      };
    } catch (e) {
      const code = codeOf(e);
      // Vyre could not renew a sign-in that has run out (signin-renew.ts): its own words reach the chat
      if ((e as { renewal?: unknown } | null)?.renewal === true) throw e;
      if (code === "permission.provider_label") return { kind: "denied", reason: "provider_label" };
      // a name the Vault has nothing under that this person may use (gone, or not theirs: the two read alike) is the "no such item" case below, not "no access"
      const noSuchItem = code === "permission.not_found" && reasonOf(e) === "no_such_item";
      if (code !== null && code.startsWith("permission.") && !noSuchItem)
        return { kind: "denied", reason: "no_access" };
      // Not the same as "no account": the item is gone, or it has no such field. Say which, in plain words, and log the field NAME (never a value) so the next one explains itself.
      if (code === "validation.not_found" || code === "validation.bad_input" || noSuchItem) {
        // the plain words go to the log with the field NAME, never to the caller: a refusal looks the same to the one asking, so nothing is leaked and nothing changes for them
        d.log?.("the vault could not give the account its key", {
          code,
          handle: item,
          field: field ?? null,
          why: whyUnusable(e, code),
        });
        // the turn's own account has no usable sign-in in the Vault (the item is gone, or has no such field): the person signs in again. Said once, as itself: never "locked", never tried again for every message.
        if (who.account === true) throw coded("engine.signin_missing", `${whyUnusable(e, code)} [account ${item}]`);
        return { kind: "unknown" };
      }
      // a value no key this Space has can open (saved under an older key): said as itself, with the account, so the chat can offer the sign-in
      if (code === "vault.item_unopenable") {
        const name = /codex/i.test(item)
          ? "Codex"
          : /claude/i.test(item)
            ? "Claude"
            : /grok/i.test(item)
              ? "Grok"
              : "AI";
        d.log?.("the vault item could not be opened with the current keys", { handle: item, field: field ?? null });
        throw coded(
          "engine.signin_unopenable",
          `Your ${name} sign-in can't be opened on this device. Sign in to ${name} again. [account ${item}]`,
        );
      }
      // Never the original text: it may carry request text. A locked key and every other refusal carry a code of their own, so the chat shows an Unlock card or a precise reason, not "did not finish".
      if (vaultLocked(e))
        throw coded(
          "engine.vault_locked",
          "Your Vault key is not on this server, so your sign-in cannot be opened. Your Mine items open while you are signed in: open Vyre on your device and sign in.",
        );
      throw coded(
        "engine.vault_unreadable",
        `The Vault could not read the sign-in ${item}${field ? ` (${field})` : ""}: ${plainCause(e, code)}`,
      );
    }
  };

  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))); // standard-ok: the host's own default sleeper (the locked-key wait had it inline); tests give theirs

  return {
    ...(d.saveSignin ? { saveSignin: d.saveSignin } : {}),
    // the person approved a held key use: what the Gate ran is kept for the turn that waits, which asks again and is let through once
    approveUse(taskId, output) {
      const key = pendingUses.get(taskId);
      if (key === undefined) return false;
      pendingUses.delete(taskId);
      const now = clock();
      for (const [k, v] of approvedUses) if (v.until <= now) approvedUses.delete(k); // what lapsed goes when something is written, not only when it is looked up
      approvedUses.set(key, { output, until: now + 10 * 60_000 });
      return true;
    },
    // a name is looked up for at most two seconds: a lookup that hangs must not hold a step, and a name that does not answer in time is a key. The limit is a signal that ends by itself, so nothing is left
    // running when the lookup answers first
    resolveHost: (host) => {
      const limit = AbortSignal.timeout(d.lookupMs ?? 2_000);
      const tooLong = new Promise<never>((_, reject) =>
        limit.addEventListener("abort", () => reject(new Error("the lookup took too long")), { once: true }),
      );
      const found = (
        d.lookup ? d.lookup(host) : dnsLookup(host, { all: true }).then((all) => all.map((a) => a.address))
      ) as Promise<string[]>;
      return Promise.race([found, tooLong]);
    },
    source: {
      exists: existsOnce,
      async lookup(handle, who) {
        // A locked key is waited for, not failed on: right after a start the app is still handing the key over, and a person who sees Unlock can do it in place. The turn goes on by itself the moment the key is there.
        const deadline = clock() + (d.lockedWaitMs ?? 0);
        for (;;) {
          try {
            return await lookupOnce(handle, who);
          } catch (e) {
            if (codeOf(e) !== "engine.vault_locked" || clock() >= deadline) throw e;
            await sleep(d.lockedPollMs ?? 2_000);
          }
        }
      },
    },

    async reportMiss(r) {
      await d.invoke("vault.report_scrub_miss", r, {
        space: d.space,
        principal: { ...SYSTEM },
        preAuth: true,
        origin: "engine",
        ...traceOf(r.traceId),
      });
    },

    mcp: {
      async mint(i) {
        const r = await d.invoke(
          "mcp.session.mint",
          { principal: i.principal, actingFor: i.actingFor, threadId: i.threadId, traceId: i.traceId },
          {
            space: d.space,
            principal: { ...SYSTEM },
            preAuth: true,
            origin: "engine",
            thread: i.threadId,
            ...traceOf(i.traceId),
          },
        );
        if (r.status !== "ok") throw new Error("The loopback session was held instead of minted.");
        return r.output as { sessionId: string; sessionToken: string; url: string; expiresAt: number };
      },
      async close(sessionId) {
        await d.invoke(
          "mcp.session.close",
          { sessionId },
          { space: d.space, principal: { ...SYSTEM }, preAuth: true, origin: "engine" },
        );
      },
    },
    ...(d.stepBudget ? { stepBudget: d.stepBudget } : {}),
  };
}
