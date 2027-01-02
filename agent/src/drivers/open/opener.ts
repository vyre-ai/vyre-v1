// The real session opener of the turn engine (ARCH 6.6, spec 4.14): the engine calls it with the account the accounts module already resolved, and it returns a leased session on the
// warm pool (agent/src/pool). Which driver runs is the account's: an API driver (Anthropic, OpenAI, OpenRouter, Google, xAI) for an API key, a CLI driver (Claude Code, Codex, Grok) for an
// engine on the asker's own computer or sandbox.
//
//   the key      goes in through the Vault fill (vault-use) and only there: into the CLI process's environment (fill-launcher.ts) or the request header (fill-authorizer.ts). The engine, the
//                event log, the transcript and every log line see the handle.
//   the tools    a CLI engine reaches Vyre over the loopback MCP endpoint with a token minted for this session: the agent as principal, the asker as the person it acts for, this thread.
//                The token is revoked when the session closes (pool eviction, idle timeout, shutdown).
//   the pool     a session is a lease on a warm one; closing it at the end of the turn gives it back. It is keyed by driver, account, model and (agent, asker), so a warm session is never
//                shared between two people's access.
import { createPool, poolOpenSession, warmHint } from "../../pool/index.ts";
import type { EnginePool, PoolDriver, PoolOptions, PoolSpec, ResolveSpec } from "../../pool/index.ts";
import type { OpenSession, SessionSpec } from "../../turn-engine/types.ts";
import type { Used, ValueSource, VaultRunDeps, Where } from "../../vault-use/index.ts";
import { ADAPTERS, DriverError, createApiDriver } from "../api/driver.ts";
import type { ApiDriverDeps } from "../api/driver.ts";
import type { SessionDeps } from "../api/session.ts";
import { API_IDS } from "../api/types.ts";
import type { ApiId, Clock, Fetch } from "../api/types.ts";
import { CLI_ADAPTERS, createCliDriver } from "../cli/driver.ts";
import type { CliDriverDeps } from "../cli/driver.ts";
import { listCliModels } from "../cli/models.ts";
import type { LiveModel } from "../cli/models.ts";
import { CLI_IDS } from "../cli/types.ts";
import type { CliId, Launcher, McpEndpoint, NativePlugins } from "../cli/types.ts";
import { claudeSigninSlot, cliCredential } from "./credentials.ts";
import type { CredentialKind } from "./credentials.ts";
import { createFillAuthorizer } from "./fill-authorizer.ts";
import { createFillLauncher } from "./fill-launcher.ts";
import { BRINGS_ENV, NOTES_MINE_ENV, PLUGIN_AT } from "../../../../lib/folder-brought.ts";
import { createLastRan } from "./last-ran.ts";
import { signedInHere } from "../../../../lib/claude-signin.ts";
import { createGuardedFetch } from "../../../../lib/net-guard.ts";
import type { FillLauncherDeps, FillWho } from "./fill-launcher.ts";

/** The account a turn runs on, as the accounts module resolved it (SessionSpec.account, agent/src/turn-engine/types.ts). `ref` is a Vault handle, never a value. */
export interface OpenAccount {
  ref: string;
  driver: string;
  kind: CredentialKind;
  payer?: string;
  base?: string;
  keyless?: boolean;
}

/** A session spec as the opener reads it: the engine adds the account and the turn's ids. A spec without an account never opens. */
export type OpenerSpec = SessionSpec & { account?: OpenAccount; turnId?: string; traceId?: string };

/** The loopback MCP sessions of CLI engines, as the host offers them (mcp.session.mint and mcp.session.close through the invoke pipeline). */
export interface McpPort {
  mint(i: {
    principal: string;
    actingFor: string;
    threadId: string;
    traceId: string;
  }): Promise<{ sessionId: string; sessionToken: string; url: string; expiresAt: number }>;
  close(sessionId: string): Promise<void>;
}

export interface SessionOpenerDeps {
  source: ValueSource;
  reportMiss: VaultRunDeps["reportMiss"];
  /** Starts a CLI engine process (sandbox-wrapped on the host). The key reaches it only through the fill. */
  launcher: Launcher;
  mcp: McpPort;
  /**
   * Sandboxed engines (ruling 61): called after the MCP session is minted; returns the stdio command the engine runs as its Vyre MCP server (a shim that talks to a socket bind-mounted into the
   * sandbox) and how to close the bridge. The token stays in the process environment (VYRE_MCP_TOKEN); the shim sends it on each request. Omitted, or answering null: the engine uses the loopback URL.
   */
  mcpBridge?(
    m: { url: string; token: string },
    spec: OpenerSpec,
  ): Promise<{ stdio: { command: string; args: string[] }; close(): Promise<void> } | null>;
  /** Before a CLI engine starts: put what it reads from its folder in place (the memory guide as CLAUDE.md and AGENTS.md). A failure never stops the session. */
  prepare?(spec: OpenerSpec): Promise<void>;
  /** Plugins installed on the agent, written into a Claude Code or Codex engine's own config in its work folder (modules/engine/plugin-native.ts). A secret goes by Vault handle through the fill. */
  nativePlugins?(spec: OpenerSpec, driver: CliId): Promise<NativePlugins | null>;
  /** The system prompt and tool list an API driver sends for a turn. */
  apiContext: SessionDeps["context"];
  /** Where the process runs, for the Vault's place rules. Default "host". */
  where?: Where;
  /** A device keeps a few sessions per driver; the host a few per person. Default "host". */
  placement?: PoolOptions["placement"];
  fetch?: Fetch;
  /** True when the account is counted as free because it is a keyless server on this computer or its network (modules/engine/turn-cost.ts isPlan): its calls are then refused any address that is not private. */
  freeAccount?(account: { keyless?: boolean; base?: string } | undefined): boolean;
  /** True when the person is on their own computer (loopback and private addresses allowed for a local or custom endpoint). Default: never. */
  own?(person: string): boolean;
  clock?: Clock;
  api?: Pick<ApiDriverDeps, "summarize" | "retry" | "idleMs" | "random" | "store" | "reserve">;
  cli?: Pick<
    CliDriverDeps,
    | "system"
    | "workFolder"
    | "env"
    | "planMode"
    | "resume"
    | "checkpoint"
    | "idleMs"
    | "graceMs"
    | "prewarm"
    | "background"
  >;
  pool?: Pick<PoolOptions, "maxPerDriver" | "maxPerPerson" | "maxTotal" | "idleMs" | "now">;
  /** A Vault item was used for a session: ids and handles only (audit and usage records). */
  onUsed?(e: { spec: OpenerSpec; used: readonly Used[] }): void;
  /** Sign-in files a CLI refreshed during a turn, saved back to their Vault item by the host (fill-launcher.ts). Omitted: not saved. */
  saveSignin?: FillLauncherDeps["saveSignin"];
  /** Keys reach a CLI engine at the sandbox's network edge, never in its environment (fill-launcher.ts keysAtEdge). Set only when `launcher` honours `spec.edge`. */
  keysAtEdge?: boolean;
}

export interface SessionOpener {
  /** The engine's `openSession` option. */
  openSession: OpenSession;
  /** The composer got focus or the thread was opened: start the engine ahead of the first message. Never throws, never waits. */
  warm(spec: SessionSpec): void;
  pool: EnginePool;
  /**
   * The models a CLI account can use, asked of the engine itself the way the vendor's app asks it (agent/src/drivers/cli/models.ts): the same launcher, sandbox, work folder and Vault fill a
   * turn of `asker` gets, and no MCP session (the run uses no tools). Throws when the engine gives no answer; the caller keeps the list it had.
   */
  models(account: OpenAccount, asker: string, o?: { timeoutMs?: number }): Promise<LiveModel[]>;
  /** Close every session (shutdown): processes end and MCP tokens are revoked. */
  close(): Promise<void>;
}

function need(spec: SessionSpec): OpenerSpec & { account: OpenAccount } {
  const s = spec as OpenerSpec;
  if (!s.account) throw new DriverError("engine.no_account", "No account is set for this turn.");
  return s as OpenerSpec & { account: OpenAccount };
}

export function createSessionOpener(d: SessionOpenerDeps): SessionOpener {
  const where = d.where ?? "host";
  const whoOf = (s: OpenerSpec): FillWho => ({
    agentId: s.agent.id,
    asker: s.asker,
    where,
    traceId: s.traceId ?? s.turnId ?? s.threadId,
    ...(s.threadId ? { threadId: s.threadId } : {}),
  });
  const used =
    (spec: OpenerSpec) =>
    (u: readonly Used[]): void =>
      d.onUsed?.({ spec, used: u });
  /** token to MCP session id, so closing a session revokes exactly its token. */
  const minted = new Map<string, string>();
  const sockets = new Map<string, () => Promise<void>>();

  async function mcpFor(spec: OpenerSpec): Promise<McpEndpoint> {
    const m = await d.mcp.mint({
      principal: spec.agent.id,
      actingFor: spec.asker,
      threadId: spec.threadId,
      traceId: spec.traceId ?? spec.turnId ?? spec.threadId,
    });
    minted.set(m.sessionToken, m.sessionId);
    if (!d.mcpBridge) return { url: m.url, token: m.sessionToken };
    const bridge = await d.mcpBridge({ url: m.url, token: m.sessionToken }, spec);
    // null: this sandbox reaches the loopback endpoint itself (a Windows Personal Space)
    if (bridge === null) return { url: m.url, token: m.sessionToken };
    sockets.set(m.sessionToken, bridge.close);
    return { url: m.url, token: m.sessionToken, stdio: bridge.stdio };
  }
  async function mcpRevoke(endpoint: McpEndpoint): Promise<void> {
    const id = minted.get(endpoint.token);
    minted.delete(endpoint.token);
    const closeSocket = sockets.get(endpoint.token);
    sockets.delete(endpoint.token);
    await closeSocket?.().catch(() => undefined);
    if (id !== undefined) await d.mcp.close(id).catch(() => undefined); // best effort: the token also expires by itself
  }

  const cliDriver = (id: CliId): PoolDriver => ({
    id,
    kind: "cli",
    async open(spec0) {
      const spec = need(spec0);
      const slot = cliCredential(id, spec.account.kind, spec.account.ref);
      if (!slot)
        throw new DriverError(
          "engine.account_unsupported",
          `${id} cannot run on this kind of account yet. Use an API key for it.`,
        );
      // a Claude sign-in taken from this computer is kept as files, not a setup token (owner decision D2)
      const cred =
        id === "claude_code" && spec.account.kind === "subscription"
          ? await claudeSigninSlot(
              slot,
              spec.account.ref,
              async (handle) =>
                (
                  await d.source
                    .lookup(handle, { ...whoOf(spec), account: true })
                    .catch(() => ({ kind: "unknown" as const }))
                ).kind === "value",
              where,
              signedInHere(spec.asker),
            )
          : slot;
      // a lean one-shot gets no guide in its folder and no plugins: its own system prompt is all it reads
      if (spec.lean !== true) {
        try {
          await d.prepare?.(spec);
        } catch {
          /* the engine runs without the guide */
        }
      }
      const native =
        spec.lean !== true && (id === "claude_code" || id === "codex")
          ? ((await d.nativePlugins?.(spec, id)) ?? null)
          : null;
      // what the chat folder on the person's computer brings, trusted: the computer puts its copy where PLUGIN_AT stands and checks the list as the program starts
      const brought = id === "claude_code" && spec.tools !== "none" && spec.lean !== true && spec.folder !== undefined ? spec.brought : undefined;
      const plugins = brought
        ? {
            ...(native ?? { secrets: {} }),
            dirs: [...(native?.dirs ?? []), ...(brought.plugin ? [PLUGIN_AT] : [])],
            mcpServers: { ...native?.mcpServers, ...brought.servers },
          }
        : native;
      const notesMine = spec.folder !== undefined && spec.notesMine === true;
      const launcher = createFillLauncher({
        inner:
          brought || notesMine
            ? { ...d.launcher, spawn: (s) => d.launcher.spawn({ ...s, env: { ...s.env, ...(brought ? { [BRINGS_ENV]: brought.fingerprint } : {}), ...(notesMine ? { [NOTES_MINE_ENV]: "1" } : {}) } }) }
            : d.launcher,
        source: d.source,
        reportMiss: d.reportMiss,
        who: whoOf(spec),
        env: { [cred.env]: cred.handle, ...(native?.secrets ?? {}) },
        accountHandle: cred.handle,
        ...(native?.appHandles ? { appHandles: native.appHandles } : {}),
        onUsed: used(spec),
        ...(d.keysAtEdge ? { keysAtEdge: true } : {}),
        ...(d.saveSignin ? { saveSignin: d.saveSignin } : {}),
      });
      const driver = createCliDriver(CLI_ADAPTERS[id], {
        ...d.cli,
        launcher,
        ...(plugins ? { plugins: () => plugins } : {}),
        mcp: () => mcpFor(spec),
        mcpClose: (_s, endpoint) => mcpRevoke(endpoint),
      });
      return driver.open(spec);
    },
  });

  const apiDriver = (id: ApiId): PoolDriver => ({
    id,
    kind: "api",
    async open(spec0) {
      const spec = need(spec0);
      // An address a person typed (local, custom) is reached only through the network guard (lib/net-guard.ts); a test that hands in its own fetch bypasses it.
      const guarded =
        (id === "local" || id === "custom") && !d.fetch
          ? { fetch: createGuardedFetch({ own: d.own?.(spec.asker) ?? false, requirePrivate: () => d.freeAccount?.(spec.account) ?? false }) as Fetch }
          : d.fetch
            ? { fetch: d.fetch }
            : {};
      const driver = createApiDriver(ADAPTERS[id], {
        ...d.api,
        context: d.apiContext,
        ...guarded,
        ...(d.clock ? { clock: d.clock } : {}),
        authorize: createFillAuthorizer({
          source: d.source,
          reportMiss: d.reportMiss,
          who: whoOf(spec),
          onUsed: used(spec),
        }),
        accountOf: (s) => {
          const a = need(s).account;
          return { ref: a.ref, ...(a.base ? { base: a.base } : {}), ...(a.keyless ? { keyless: true } : {}) };
        },
      });
      return driver.open(spec);
    },
  });

  /** The thread part of the work folder a model list runs in: one per person, never a chat's own. */
  const LIST_THREAD = "model-list";
  /** Who the Vault is told reads the sign-in for a model list: no agent of the Space, so the host asks as the person (engine-session.ts NOT_AN_AGENT). */
  const LIST_AGENT = "model-list";
  async function models(account: OpenAccount, asker: string, o: { timeoutMs?: number } = {}): Promise<LiveModel[]> {
    if (!(CLI_IDS as readonly string[]).includes(account.driver))
      throw new DriverError("engine.unknown_driver", `${account.driver} is not a CLI engine.`);
    const id = account.driver as CliId;
    const slot = cliCredential(id, account.kind, account.ref);
    if (!slot) throw new DriverError("engine.account_unsupported", `${id} cannot run on this kind of account yet.`);
    const cred =
      id === "claude_code" && account.kind === "subscription"
        ? await claudeSigninSlot(slot, account.ref, async (handle) => {
            const who = { agentId: LIST_AGENT, asker, where, traceId: "0".repeat(32) };
            const got = await d.source.lookup(handle, { ...who, account: true }).catch(() => ({ kind: "unknown" as const }));
            return got.kind === "value";
          }, where, signedInHere(asker))
        : slot;
    const spec = {
      threadId: LIST_THREAD,
      asker,
      agent: { id: LIST_AGENT, name: "Model list", mode: "lead" },
      account,
    } as unknown as OpenerSpec;
    const launcher = createFillLauncher({
      inner: d.launcher,
      source: d.source,
      reportMiss: d.reportMiss,
      who: { agentId: LIST_AGENT, asker, where, traceId: "0".repeat(32) },
      env: { [cred.env]: cred.handle },
      accountHandle: cred.handle,
      onUsed: used(spec),
      ...(d.keysAtEdge ? { keysAtEdge: true } : {}),
      ...(d.saveSignin ? { saveSignin: d.saveSignin } : {}),
    });
    const cwd = d.cli?.workFolder?.(spec) ?? null;
    return listCliModels(launcher, id, {
      ...(cwd !== null ? { cwd } : {}),
      env: CLI_ADAPTERS[id].env(),
      ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
    });
  }

  const drivers: PoolDriver[] = [...CLI_IDS.map(cliDriver), ...API_IDS.map(apiDriver)];
  const known = new Set(drivers.map((x) => x.id));
  const pool = createPool({ placement: d.placement ?? "host", drivers, ...d.pool });

  const resolve: ResolveSpec = (spec): PoolSpec => {
    const s = need(spec);
    if (!known.has(s.account.driver))
      throw new DriverError("engine.unknown_driver", `There is no engine called ${s.account.driver}.`);
    return {
      key: {
        driver: s.account.driver,
        accountRef: s.account.ref,
        model: s.agent.model ?? "",
        // a program started in one folder never answers for another
        sandboxId: s.folder === undefined ? null : `${s.folder}${s.brought ? `\u0000${s.brought.fingerprint}` : ""}${s.notesMine ? "\u0000mine" : ""}`,
        mcpProfile: `${s.agent.id}|${s.asker}${s.tools === "none" ? "|none" : ""}${s.mode !== undefined ? `|mode:${s.mode}` : ""}${s.agent.effort !== undefined ? `|effort:${s.agent.effort}` : ""}${s.builtinsOff?.length ? `|off:${s.builtinsOff.join(",")}` : ""}`,
      },
      threadId: s.threadId,
      person: s.asker,
      session: spec,
    };
  };
  const lease = poolOpenSession(pool, resolve);
  // What each chat's last message ran on, so a warm hint opens that and nothing guessed: the hint knows who and where, not the model, mode or effort.
  const ran = createLastRan();
  const open: OpenSession = async (spec) => {
    const session = await lease(spec);
    ran.keep(spec as OpenerSpec);
    return session;
  };

  return {
    openSession: open,
    warm(spec) {
      const again = ran.again(spec as OpenerSpec);
      if (again) warmHint(pool, resolve, again);
    },
    pool,
    models,
    close: () => pool.close(),
  };
}
