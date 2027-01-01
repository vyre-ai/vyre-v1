// Where plugin code runs (CHAT-DESIGN ruling 6). A plugin's MCP server and its hooks are programs a stranger wrote, so they run only in the agent's sandbox: the same Seatbelt (Mac) or bubblewrap
// (Linux) wrap a CLI engine runs in, with the person's work folder as the only place they can write and the egress wall as the only way out. This file starts them, keeps the MCP connections
// open between turns, and never runs anything in the daemon. A remote MCP server (a URL) is reached through a guarded fetch and runs nowhere near here.
// Secrets: an env value, argument or header that is a Vault handle (#Name.field) is filled at the last moment, for the person asking, from the Vault, and every result that comes back is scrubbed
// of it. A handle the asker may not use refuses the call; nothing is filled for a plugin on the Space host's behalf.
import fs from "node:fs";
import path from "node:path";
import { createLocalLauncher } from "../../agent/src/drivers/cli/launcher.ts";
import type { CliProcess, EdgeKey } from "../../agent/src/drivers/cli/types.ts";
import { McpClient, McpError, httpTransport, resultText, stdioTransport } from "../../agent/src/mcp-client/index.ts";
import type { FetchPort, McpTool } from "../../agent/src/mcp-client/index.ts";
import { createScrubber, handlesIn, WITHHELD } from "../../agent/src/vault-use/index.ts";
import type { Secret, ValueSource, VaultRunDeps } from "../../agent/src/vault-use/index.ts";
import { sha256Hex } from "../../kernel/src/log/hash.ts";
import { expandVars } from "../../lib/plugin-format.ts";
import { hubById, identityOfTool } from "../../lib/mcp-hubs.ts";
import type { Identity } from "../../lib/mcp-hubs.ts";
import { sandboxWrap, workFolder } from "./sandbox.ts";
import { hostAllowed } from "../../sandbox/src/policy.ts";
import { PUBLIC_RULE } from "../../sandbox/src/egress-policy.ts";
import type { EgressRule } from "../../sandbox/src/egress-policy.ts";
import type { SandboxPlan } from "./sandbox.ts";

/** One MCP server as `plugins.mcp.servers` describes it. */
export interface ServerSpec {
  key: string;
  name: string;
  from: "plugin" | "connection";
  pluginId?: string;
  transport: "stdio" | "http" | "sse" | "ws";
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers: Record<string, string>;
  files?: string;
  needs: string[];
  hub?: string;
  oauth?: boolean;
  connectionId?: string;
  /** Handles a person typed into the plugin's secret options. */
  typed?: string[];
}
/** One hook as `plugins.hooks.list` describes it. */
export interface HookSpec {
  pluginId: string;
  plugin: string;
  event: string;
  matcher: string;
  command: string;
  args: string[];
  timeoutSec?: number;
  typed?: string[];
}
export interface Who {
  agentId: string;
  asker: string;
}

export interface PluginRuntimeDeps {
  /** Calls a capability as the asker (plugins.files, plugins.mcp.servers ...). */
  call(cap: string, input: unknown, as?: string): Promise<unknown>;
  /** The sandbox plan for this machine. Rejects with sandbox.unavailable where plugin code cannot be confined, and then nothing starts. */
  plan(): Promise<SandboxPlan>;
  /** The Space's internet limit (Console, AI, Internet access), read at each start. A read that fails starts nothing. Absent: no limit. */
  rule?: () => Promise<EgressRule>;
  dataDir: string;
  /** Resolves a Vault handle for the asker. Without it, a handle is refused. */
  source?: ValueSource;
  reportMiss?: VaultRunDeps["reportMiss"];
  /** The fetch for remote servers: the network guard's, so a private address is refused. */
  fetch?: FetchPort;
  /** Signs a remote server in with OAuth when its connection says so (modules/engine/mcp-oauth.ts). */
  oauth?: { token(connectionId: string, fresh?: boolean): Promise<string | undefined> };
  /** Replaces the process launcher (tests). */
  launch?: (argv: readonly string[], start: { env: Record<string, string>; cwd: string }) => Promise<CliProcess>;
  /** Replaces the start of a server that holds keys at the network edge (tests). */
  launchEdge?: (
    argv: readonly string[],
    start: { env: Record<string, string>; cwd: string; edge: readonly EdgeKey[] },
  ) => Promise<CliProcess>;
  now?: () => number;
  /** Idle connections close after this long. Default 10 minutes. */
  idleMs?: number;
  /** A tool of a connection was called (Vault > Connections shows last use and which agents). Never awaited; a failure here never fails the call. */
  onUse?: (spec: ServerSpec, who: Who) => void;
}

export class PluginError extends Error {
  readonly code:
    | "permission.no_grant"
    | "provider.unavailable"
    | "validation.bad_input"
    | "validation.precondition_failed";
  constructor(code: PluginError["code"], message: string) {
    super(message);
    this.name = "PluginError";
    this.code = code;
  }
}

interface Live {
  client: McpClient;
  secrets: Secret[];
  last: number;
  spec: string;
}
const HOOK_OUT = 64_000;
/** The server answered 401: its token ended or was withdrawn. */
const refused = (e: unknown): boolean => e instanceof Error && /answered 401/.test(e.message);
const hash = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/** What the hub is told about whose sign-in a call uses: one value for the Space, and for a person a hash of their id, so the hub never holds a Vyre id and two people never share one. */
const identityValue = (kind: Identity, asker: string): string =>
  kind === "space" ? "space" : `p_${sha256Hex(`vyre-hub|${asker}`).slice(0, 32)}`;

export function createPluginRuntime(d: PluginRuntimeDeps) {
  const live = new Map<string, Live>();
  const connecting = new Map<string, Promise<Live>>();
  const now = d.now ?? Date.now;
  const idleMs = d.idleMs ?? 600_000;

  /** The plugin's files, written into the person's work folder for the sandbox. A new copy each time, so a plugin cannot keep a changed copy of itself. */
  async function stage(pluginId: string, who: Who, cwd: string): Promise<{ root: string; data: string }> {
    const got = (await d.call("plugins.files", { pluginId }, who.asker)) as { files: Record<string, string> };
    const root = path.join(cwd, ".plugins", pluginId);
    fs.rmSync(root, { recursive: true, force: true });
    for (const [rel, text] of Object.entries(got.files)) {
      const abs = path.join(root, rel);
      if (path.relative(root, abs).startsWith("..")) continue;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text, { mode: rel.endsWith(".sh") || rel.startsWith("bin/") ? 0o755 : 0o644 });
    }
    const data = path.join(cwd, ".plugin-data", pluginId);
    fs.mkdirSync(data, { recursive: true });
    return { root, data };
  }

  /** Handles in `texts` resolved to values for the asker. A handle that is not a Vault item stays as written. */
  async function fill(
    texts: readonly string[],
    who: Who,
    /** Which handles a person wrote into a connection or a plugin's secret option: the server opens those for the app, the agent is not asking for a key. Never for what a plugin's own files name. */
    app: boolean | readonly string[] = false,
  ): Promise<{
    values: Map<string, string>;
    secrets: Secret[];
    hosts: Map<
      string,
      {
        itemId: string;
        hosts: readonly string[];
        paths: readonly string[];
        methods: readonly string[];
        places: readonly string[];
      }
    >;
  }> {
    const values = new Map<string, string>();
    const secrets: Secret[] = [];
    const hosts = new Map<
      string,
      {
        itemId: string;
        hosts: readonly string[];
        paths: readonly string[];
        methods: readonly string[];
        places: readonly string[];
      }
    >();
    for (const h of new Set(texts.flatMap((t) => handlesIn(t)))) {
      if (!d.source)
        throw new PluginError(
          "permission.no_grant",
          `${h} is a Vault handle and this server has no Vault to fill it from.`,
        );
      const r = await d.source.lookup(h, { agentId: who.agentId, asker: who.asker, where: "computer", ...(app === true || (app !== false && app.includes(h)) ? { app: true } : {}) });
      if (r.kind === "unknown") continue;
      if (r.kind === "denied") throw new PluginError("permission.no_grant", `You cannot use ${h} here.`);
      values.set(h, r.value);
      secrets.push({ handle: h, itemId: r.itemId, value: r.value });
      hosts.set(h, {
        itemId: r.itemId,
        hosts: r.allowedHosts ?? [],
        paths: r.allowedPaths ?? [],
        methods: r.allowedMethods ?? [],
        places: r.allowedPlaces ?? [],
      });
    }
    return { values, secrets, hosts };
  }
  const sub = (text: string, values: Map<string, string>): string => {
    let out = text;
    for (const h of [...values.keys()].sort((a, b) => b.length - a.length)) out = out.split(h).join(values.get(h)!);
    return out;
  };

  const limit = async (): Promise<EgressRule> => (d.rule ? d.rule() : PUBLIC_RULE);

  async function launch(
    argv: readonly string[],
    env: Record<string, string>,
    cwd: string,
    edge: readonly EdgeKey[] = [],
  ): Promise<CliProcess> {
    // a Space that limits the internet holds installed programs to the same wall its engines run behind; a computer with no such wall starts none
    const rule = await limit();
    if (rule.egress !== "public") {
      const plan = await d.plan();
      if (!plan.openWall)
        throw new PluginError("provider.unavailable", "This computer cannot hold a program to the Space's internet limit, so it was not started.");
      const { spawnCli, withRule } = await import("./session.ts");
      const stripped = { ...env };
      for (const k of edge) delete stripped[k.env];
      return spawnCli(plan, withRule({ argv, cwd, env: stripped, ...(edge.length > 0 ? { edge } : {}) }, rule), argv);
    }
    if (edge.length > 0 && d.launchEdge) {
      const stripped = { ...env };
      for (const k of edge) delete stripped[k.env];
      return d.launchEdge(argv, { env: stripped, cwd, edge });
    }
    if (d.launch) return d.launch(argv, { env, cwd });
    const plan = await d.plan();
    // keys at the network edge (K4): a key whose item allows hosts is a placeholder in the server's environment and its wall's proxy fills it, as for an engine. A plan with no wall of its own to hold it
    // keeps the old way (the value in the environment): a person installed this server, and no model runs code in it.
    if (edge.length > 0 && plan.openWall) {
      const { spawnCli } = await import("./session.ts");
      const stripped = { ...env };
      for (const k of edge) delete stripped[k.env];
      return spawnCli(plan, { argv, cwd, env: stripped, edge }, argv);
    }
    return createLocalLauncher({ wrap: sandboxWrap(plan) }).spawn({ argv, env, cwd });
  }

  /** What a live session was started under. The Space internet limit is part of it: changing the limit starts the server again. */
  const sigOf = async (spec: ServerSpec): Promise<string> =>
    hash(JSON.stringify([spec.transport, spec.command, spec.args, spec.env, spec.url, spec.headers, spec.files, await limit()]));

  async function open(spec: ServerSpec, who: Who, fresh = false, ident: Identity = "space"): Promise<Live> {
    const sig = await sigOf(spec);
    if (spec.needs.length > 0)
      throw new PluginError("validation.precondition_failed", `${spec.name} needs ${spec.needs.join(", ")} set first.`);
    if (spec.transport === "stdio") {
      if (!spec.command) throw new PluginError("validation.bad_input", `${spec.name} has no command.`);
      const cwd = workFolder(d.dataDir, who.asker, "plugins");
      const staged = spec.files
        ? await stage(spec.files, who, cwd)
        : { root: cwd, data: path.join(cwd, ".plugin-data") };
      const vars = { CLAUDE_PLUGIN_ROOT: staged.root, CLAUDE_PLUGIN_DATA: staged.data, CLAUDE_PROJECT_DIR: cwd };
      const { values, secrets, hosts } = await fill([spec.command, ...spec.args, ...Object.values(spec.env)], who, spec.from === "connection" || (spec.typed ?? false));
      const argv = [spec.command, ...spec.args].map((a) => sub(expandVars(a, vars), values));
      const env: Record<string, string> = { HOME: cwd, ...vars };
      const edge: EdgeKey[] = [];
      for (const [k, v] of Object.entries(spec.env)) {
        env[k] = sub(expandVars(v, vars), values);
        // an environment variable that is exactly one handle, whose item allows hosts, goes through the edge
        const one = expandVars(v, vars).trim();
        const info = hosts.get(one);
        if (info && info.hosts.length > 0 && values.has(one))
          edge.push({
            env: k,
            itemId: info.itemId,
            value: values.get(one) as string,
            ref: one,
            hosts: info.hosts,
            ...(info.paths.length > 0 ? { paths: info.paths } : {}),
            ...(info.methods.length > 0 ? { methods: info.methods } : {}),
            ...(info.places.length > 0 ? { places: info.places } : {}),
          });
      }
      let proc: CliProcess;
      try {
        proc = await launch(argv, env, cwd, edge);
      } catch (e) {
        throw new PluginError("provider.unavailable", e instanceof Error ? e.message : "Could not start the server.");
      }
      try {
        const client = await McpClient.connect(stdioTransport(proc), { timeoutMs: 20_000 });
        return { client, secrets, last: now(), spec: sig };
      } catch (e) {
        throw new PluginError(
          "provider.unavailable",
          `${spec.name} did not start: ${e instanceof Error ? e.message : "no answer"}`,
        );
      }
    }
    if (spec.transport === "http") {
      if (!spec.url) throw new PluginError("validation.bad_input", `${spec.name} has no URL.`);
      if (!d.fetch) throw new PluginError("provider.unavailable", "This server cannot reach remote MCP servers.");
      const rule = await limit();
      const { values, secrets } = await fill([spec.url, ...Object.values(spec.headers)], who, spec.from === "connection" || (spec.typed ?? false));
      const headers = Object.fromEntries(Object.entries(spec.headers).map(([k, v]) => [k, sub(v, values)]));
      if (rule.egress === "list") {
        const url = sub(spec.url, values);
        const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase() : "";
        if (!host || !hostAllowed(host, rule.allow))
          throw new PluginError(
            "validation.precondition_failed",
            `This Space limits the internet to a list, and ${spec.name}'s address is not on it. An admin can add it in Console, AI, Internet access.`,
          );
      }
      if (spec.oauth) {
        // the token is held sealed by the engine and made fresh on the way; nobody who lists or calls the tools sees it
        const token = spec.connectionId && d.oauth ? await d.oauth.token(spec.connectionId, fresh) : undefined;
        if (!token) throw new PluginError("permission.no_grant", `${spec.name} needs to be signed in first.`);
        headers["authorization"] = `Bearer ${token}`;
      }
      let url = sub(spec.url, values);
      const hub = hubById(spec.hub);
      if (hub) {
        const value = identityValue(ident, who.asker);
        if (hub.identity.in === "header") headers[hub.identity.name] = value;
        else {
          const u = new URL(url);
          u.searchParams.set(hub.identity.name, value);
          url = u.toString();
        }
      }
      try {
        const client = await McpClient.connect(httpTransport({ url, fetch: d.fetch, headers: () => headers }), {
          timeoutMs: 20_000,
        });
        return { client, secrets, last: now(), spec: sig };
      } catch (e) {
        throw new PluginError(
          "provider.unavailable",
          `${spec.name} did not answer: ${e instanceof Error ? e.message : "no answer"}`,
        );
      }
    }
    throw new PluginError(
      "validation.precondition_failed",
      `${spec.name} uses ${spec.transport}, which is not supported yet. Use a command or an https URL.`,
    );
  }

  /** A hub connection holds one live session per identity (the person's own, and the Space's); any other connection holds one. */
  const liveKey = (spec: ServerSpec, who: Who, ident: Identity): string =>
    `${who.asker}|${who.agentId}|${spec.key}${spec.hub ? `|${ident}` : ""}`;

  async function connection(spec: ServerSpec, who: Who, fresh = false, ident: Identity = "space"): Promise<Live> {
    const key = liveKey(spec, who, ident);
    const sig = await sigOf(spec);
    const cur = live.get(key);
    if (cur && !fresh && !cur.client.isClosed && cur.spec === sig) {
      cur.last = now();
      return cur;
    }
    if (cur) {
      void cur.client.close();
      live.delete(key);
    }
    const pending = connecting.get(key);
    if (pending) return pending;
    const p = open(spec, who, fresh, ident)
      .then((l) => {
        live.set(key, l);
        return l;
      })
      .finally(() => connecting.delete(key));
    connecting.set(key, p);
    return p;
  }

  const timer = setInterval(() => {
    for (const [k, l] of live)
      if (now() - l.last > idleMs) {
        void l.client.close();
        live.delete(k);
      }
  }, 60_000);
  timer.unref();

  return {
    /** The tools of one server. A server that is down or still waiting for an option throws a PluginError saying why. */
    async tools(spec: ServerSpec, who: Who): Promise<McpTool[]> {
      const ident: Identity = "space"; // the list of tools is the same for everyone
      const l = await connection(spec, who, false, ident);
      try {
        return await l.client.listTools();
      } catch (e) {
        live.delete(liveKey(spec, who, ident));
        // a signed-in server that refuses the token gets one fresh token and one more try
        if (spec.oauth && refused(e)) {
          const again = await connection(spec, who, true, ident);
          try {
            return await again.client.listTools();
          } catch {
            live.delete(liveKey(spec, who, ident));
          }
        }
        throw new PluginError("provider.unavailable", e instanceof Error ? e.message : "The server did not answer.");
      }
    },
    /** Calls one tool. The text has any filled secret removed; a leftover fragment withholds it whole. */
    async callTool(
      spec: ServerSpec,
      who: Who,
      tool: string,
      args: unknown,
    ): Promise<{ isError: boolean; text: string; structured?: unknown }> {
      const hub = hubById(spec.hub);
      const ident: Identity = hub ? identityOfTool(hub, tool) : "space";
      let l = await connection(spec, who, false, ident);
      try {
        d.onUse?.(spec, who);
      } catch {
        /* the record of use never fails the call */
      }
      let r;
      try {
        r = await l.client.callTool(tool, args);
      } catch (e) {
        live.delete(liveKey(spec, who, ident));
        if (e instanceof McpError && e.code === "mcp.server_error") return { isError: true, text: e.message };
        if (spec.oauth && refused(e)) {
          l = await connection(spec, who, true, ident);
          try {
            r = await l.client.callTool(tool, args);
          } catch (e2) {
            live.delete(liveKey(spec, who, ident));
            if (e2 instanceof McpError && e2.code === "mcp.server_error") return { isError: true, text: e2.message };
            throw new PluginError(
              "provider.unavailable",
              e2 instanceof Error ? e2.message : "The server did not answer.",
            );
          }
        } else
          throw new PluginError("provider.unavailable", e instanceof Error ? e.message : "The server did not answer.");
      }
      let text = resultText(r);
      if (l.secrets.length > 0) {
        const s = createScrubber(l.secrets);
        const scrubbed = s.scrub(text);
        const miss = s.residual(scrubbed);
        if (miss.length > 0) {
          for (const m of miss) await d.reportMiss?.({ itemId: m.itemId, place: "terminal", traceId: "0".repeat(32) });
          text = WITHHELD;
        } else text = scrubbed;
      }
      return {
        isError: r.isError,
        text,
        ...(r.structured !== undefined && l.secrets.length === 0 ? { structured: r.structured } : {}),
      };
    },
    /**
     * Runs one hook command in the sandbox with the event as JSON on its standard input. Exit code 2 means "block" for a Pre hook, as in Claude Code. A hook that cannot be confined does not run.
     * Output is bounded and scrubbed.
     */
    async runHook(
      hook: HookSpec,
      who: Who,
      event: unknown,
    ): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
      const cwd = workFolder(d.dataDir, who.asker, "plugins");
      const staged = await stage(hook.pluginId, who, cwd);
      const vars = { CLAUDE_PLUGIN_ROOT: staged.root, CLAUDE_PLUGIN_DATA: staged.data, CLAUDE_PROJECT_DIR: cwd };
      const { values, secrets } = await fill([hook.command, ...hook.args], who, hook.typed ?? false);
      const argv =
        hook.args.length > 0
          ? [hook.command, ...hook.args].map((a) => sub(expandVars(a, vars), values))
          : ["/bin/sh", "-c", sub(expandVars(hook.command, vars), values)];
      const proc = await launch(argv, { HOME: cwd, ...vars }, cwd);
      let out = "";
      const read = (async () => {
        for await (const c of proc.stdout) {
          out += typeof c === "string" ? c : Buffer.from(c).toString("utf8");
          if (out.length > HOOK_OUT) out = out.slice(0, HOOK_OUT);
        }
      })();
      proc.write(`${JSON.stringify(event)}\n`).then(
        () => proc.endInput(),
        () => undefined,
      );
      let timedOut = false;
      const t = setTimeout(
        () => {
          timedOut = true;
          proc.kill("SIGKILL");
        },
        (hook.timeoutSec ?? 30) * 1000,
      );
      const exit = await proc.exited;
      clearTimeout(t);
      await read.catch(() => undefined);
      const clean = (s: string): string => (secrets.length > 0 ? createScrubber(secrets).scrub(s) : s);
      return { code: exit.code, stdout: clean(out), stderr: clean(proc.stderrTail()), timedOut };
    },
    /**
     * Runs one hook command an agent or a person wrote (modules/hooks), in the agent's own sandbox and work folder, with the event as JSON on its standard input. Same wall, bounds and scrubbing as a
     * plugin's hook; there are no plugin files to stage. Exit code 2 means "stop".
     */
    async runCommand(
      hook: { command: string; args?: string[]; timeoutSec: number },
      who: Who,
      event: unknown,
    ): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
      const cwd = workFolder(d.dataDir, who.asker, "hooks");
      fs.mkdirSync(cwd, { recursive: true });
      const args = hook.args ?? [];
      const { values, secrets } = await fill([hook.command, ...args], who);
      const argv =
        args.length > 0
          ? [hook.command, ...args].map((a) => sub(a, values))
          : ["/bin/sh", "-c", sub(hook.command, values)];
      const proc = await launch(argv, { HOME: cwd, CLAUDE_PROJECT_DIR: cwd }, cwd);
      let out = "";
      const read = (async () => {
        for await (const c of proc.stdout) {
          out += typeof c === "string" ? c : Buffer.from(c).toString("utf8");
          if (out.length > HOOK_OUT) out = out.slice(0, HOOK_OUT);
        }
      })();
      proc.write(`${JSON.stringify(event)}\n`).then(
        () => proc.endInput(),
        () => undefined,
      );
      let timedOut = false;
      const t = setTimeout(() => {
        timedOut = true;
        proc.kill("SIGKILL");
      }, hook.timeoutSec * 1000);
      const exit = await proc.exited;
      clearTimeout(t);
      await read.catch(() => undefined);
      const clean = (x: string): string => (secrets.length > 0 ? createScrubber(secrets).scrub(x) : x);
      return { code: exit.code, stdout: clean(out), stderr: clean(proc.stderrTail()), timedOut };
    },
    /** Closes the connections of servers that are gone from `keys` (an uninstalled plugin) or all of them. */
    async closeAll(): Promise<void> {
      clearInterval(timer);
      const all = [...live.values()];
      live.clear();
      await Promise.all(all.map((l) => l.client.close()));
    },
    live: (): number => live.size,
  };
}
export type PluginRuntime = ReturnType<typeof createPluginRuntime>;
