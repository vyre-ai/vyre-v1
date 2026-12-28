import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import { inSpace } from "../../agent/src/tools/catalog.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// mcp module entry (lane L2). The host loads the generated stubs while host/modules.json says `status: 'stub'` and this file once it says `live` (ruling 25).
// Also here: the runtime that puts the MCP server (agent/src/mcp) on this module's tables. The host mounts `runtime.handle` at the Space's /mcp address and on loopback for CLI engines, and `runtime.oauth` at /oauth/* and the
// /.well-known addresses a client signs in through. What an outside agent does is written here too: one activity row per call, its status, and its steps as a message in the chat it is working in.
import {
  CONNECTION_TOOLS,
  CONNECTOR_CHAT,
  CONNECTOR_TOOLS,
  CREW_TOOLS,
  CRM_CHAT,
  CRM_TOOLS,
} from "../../lib/connector-chat.ts";
import { ABOUT_VYRE_TOOLS } from "../../lib/about-vyre.ts";
import { agentRefusedNeedsYou } from "../../lib/needs-you.ts";
import { createBackgroundPort } from "../engine/background-jobs.ts";
import { createMcpServer } from "../../agent/src/mcp/server.ts";
import { forgetChat, toldNames } from "./told.ts";
import { modePair } from "../../agent/src/tools/local.ts";
import { recordWork, sessionWorkKey } from "../../agent/src/tools/work-cards.ts";
import type { McpCaller, McpServer, McpServerDeps } from "../../agent/src/mcp/types.ts";
import { rulesOf } from "../../agent/src/tools/access.ts";
import type { Invoke } from "../../host/src/invoke.ts";
import { handlers as table } from "./handlers/index.ts";
import { createGuardedFetch } from "../../lib/net-guard.ts";
import { fetchDoc, isDocId, keepDoc } from "./client-doc.ts";
import { WATCHED_EVENTS, changeOf } from "../../agent/src/mcp/watch.ts";
import { onAgentDeleted, onHoldAnswered, onKeyAnswered } from "./handlers/oauth.ts";
import type { OauthCtx } from "./handlers/oauth.ts";
import type { Handler } from "../../host/src/invoke.ts";
import {
  bindEndpoint,
  bindServer,
  boundServer,
  driverForToken,
  ensure,
  insertSession,
  isLive,
  loadGenerated,
  mintId,
  keepThread,
  lastThread,
  outsideCaller,
  sessionBy,
  touchSession,
} from "./projections.ts";
import type { Db, Endpoint, McpCtx } from "./projections.ts";
import { allowTab, refusalPage } from "./allow-page.ts";
import { noteSetupUse, setupGrantFor } from "./setup-grant.ts";
import {
  beginAuthorize,
  challenge,
  clientBy,
  collect,
  createLimiter,
  exchange,
  grantForAccess,
  protectedResource,
  registerClient,
  serverMetadata,
} from "./oauth.ts";

export const handlers: Record<string, Handler> = table as unknown as Record<string, Handler>;

export interface RuntimeOptions {
  db: Db;
  space: string;
  /** A Personal Space: its Team Space tools say that they do not work here. */
  personal?: boolean;
  invoke: Invoke;
  now?: () => number;
  endpoint?: Endpoint | (() => Endpoint);
  /** Are this agent and the person it acts for still active members? Read on every request, so a person removed or suspended ends their agents at once. Unset means no. */
  active?: (agentId: string, person: string) => boolean;
  /** Does this person still hold the rights to give a setup grant (Owner or Admin)? Read on every call, so a giver who was moved down gives the agent nothing more. Unset: the person's own access is still checked when the call runs. */
  manages?: (person: string) => boolean;
  /** How a client metadata document is read (tests give their own); default is the guarded fetch that refuses private addresses. */
  clientDocGet?: Parameters<typeof fetchDoc>[1];
  /** The Space's name, for the page a client opens. */
  spaceName?: () => Promise<string>;
  /** A capability called as the host itself. */
  system?: (cap: string, input: unknown) => Promise<unknown>;
  /** A web app a person with no Vyre app can sign in with, shown on the tab a client opens. */
  webApp?: string;
  info?: McpServerDeps["info"];
  allowedOrigins?: McpServerDeps["allowedOrigins"];
}

/**
 * A CLI engine's session works for one chat. The chat's mode (Ask first, Auto, Plan) decides what its tools may do, so it is read when the session opens: the engine opens a new session, with a new token, whenever
 * the mode changes (the pool key holds it). A chat that cannot be read leaves the caller as it was; the Gate and access checks still stand.
 */
export async function withChatMode(o: RuntimeOptions, caller: McpCaller): Promise<McpCaller> {
  if (caller.kind !== "driver" || caller.threadId === undefined) return caller;
  try {
    const seed = {
      space: o.space,
      principal: caller.principal,
      ...(caller.actingFor ? { actingFor: caller.actingFor } : {}),
      origin: "mcp" as const,
    };
    const r = await o.invoke("threads.get", { threadId: caller.threadId }, seed);
    const thread =
      r.status === "ok"
        ? (
            r.output as {
              thread?: { mode?: unknown; title?: unknown; kind?: unknown; scopeType?: unknown; scopeId?: unknown };
            } | null
          )?.thread
        : undefined;
    const mode = thread?.mode;
    // the same facts the API tools read for a turn (modules/engine/api-tools.ts), so an Ask or a task thread is the same on every driver
    const facts: Partial<McpCaller> =
      typeof thread?.kind !== "string"
        ? {}
        : {
            threadKind: thread.kind as McpCaller["threadKind"],
            ...(typeof thread.scopeType === "string" && typeof thread.scopeId === "string"
              ? { scope: { type: thread.scopeType, id: thread.scopeId } }
              : {}),
          };
    if (thread?.kind === "ask" && facts.scope) {
      const l = await o.invoke("chat.ask_level", { threadId: caller.threadId }, seed).catch(() => null);
      facts.askLevel =
        l?.status === "ok" ? ((l.output as { level?: McpCaller["askLevel"] } | null)?.level ?? null) : null;
    }
    // a chat that builds a connector lists the builder's tools from the start: the CLI cannot pick up a tool found later with tool_search. A plain chat lists the crew tools, the reads
    // that check this Space before the agent says what Vyre can do here (lib/about-vyre.ts), and the tools that call the agent's outside tool servers and connections.
    const preload =
      typeof thread?.title === "string" && CONNECTOR_CHAT.test(thread.title)
        ? { preload: CONNECTOR_TOOLS }
        : typeof thread?.title === "string" && CRM_CHAT.test(thread.title)
          ? { preload: CRM_TOOLS }
          : thread?.kind === "chat"
            ? { preload: [...CREW_TOOLS, ...ABOUT_VYRE_TOOLS, ...CONNECTION_TOOLS] }
            : {};
    // the owner's floor on the terminal: a local tool in this session follows the chat's mode up to it
    const setting = await o
      .invoke(
        "settings.get",
        { key: "security.terminal_mode" },
        {
          space: o.space,
          principal: caller.principal,
          ...(caller.actingFor ? { actingFor: caller.actingFor } : {}),
          origin: "mcp",
        },
      )
      .catch(() => null);
    const row =
      setting?.status === "ok"
        ? (setting.output as { row?: { value?: unknown; floor?: unknown } } | null)?.row
        : undefined;
    if (row) caller = { ...caller, localFloor: modePair(row, o.space) };
    if (mode === "ask" || mode === "auto" || mode === "plan" || mode === "never")
      return { ...caller, ...facts, mode, planMode: mode === "plan", ...preload };
    if ("preload" in preload || facts.threadKind !== undefined) return { ...caller, ...facts, ...preload };
  } catch {
    /* the chat is not readable here: no mode is applied */
  }
  return caller;
}

export interface OauthRequest {
  method: string;
  path: string;
  search: string;
  headers: Readonly<Record<string, string | undefined>>;
  body: string;
  origin: string | null;
  visitor: string;
}
export interface McpRuntimeServer extends McpServer {
  /** A request to the sign-in addresses, or null when the path is not one of them. */
  oauth(req: OauthRequest): Promise<{ status: number; headers: Record<string, string>; body: string } | null>;
}

const STEP_MS = 1500;
const SEEN_MS = 15_000;
const KEEP_ACTIVITY = 1000;
const MAX_STEP_BLOCKS = 18;
/** Tools that are the work itself in a chat, or that only look around: a step line for them says nothing the chat does not show. */
const NO_STEP: ReadonlySet<string> = new Set([
  "chat.post",
  "agents.next",
  "mcp.tool.search",
  "mcp.tool.describe",
  "mcp.script.run",
  "mcp.tools.list",
  "mcp.toolsets.list",
]);

/** One outside agent's unfinished line in a chat: its steps gather for a moment and post as one message, the way a turn's steps sit together. */
interface Steps {
  threadId: string;
  caller: McpCaller;
  blocks: Array<{ type: string; v: number; data: unknown }>;
  timer: ReturnType<typeof setTimeout> | null;
}

const formOf = (body: string): Record<string, string | undefined> | null => {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(body)) {
    if (k in out) return null;
    out[k] = v;
  } // a parameter sent twice is refused (RFC 6749 3.2)
  return out;
};

/** The MCP server on this host's tables. Binds itself so mcp.session.close also ends the live session. */
/** When each client page was last tried (this process): a kept page is read again after a day, a page that failed is not tried again for a minute, and an address is never fetched on every request. */
const docTried = new Map<string, number>();
const DOC_REFRESH_MS = 24 * 3_600_000;
/** How many new apps one source may name in a day (this process): one actor cannot fill the table or make the Space fetch without end; another actor's first is never refused for it. */
const NEW_DOCS_PER_SOURCE = 20;
const sourceDocs = new Map<string, number[]>();
function sourceMay(space: string, visitor: string, at: number): boolean {
  const key = `${space} ${visitor}`;
  const recent = (sourceDocs.get(key) ?? []).filter((t) => at - t < DOC_REFRESH_MS);
  if (recent.length >= NEW_DOCS_PER_SOURCE) {
    sourceDocs.set(key, recent);
    return false;
  }
  recent.push(at);
  sourceDocs.set(key, recent);
  if (sourceDocs.size > 5000) sourceDocs.delete(sourceDocs.keys().next().value as string);
  return true;
}
const DOC_RETRY_MS = 60_000;
function docDue(db: Db, space: string, clientId: string, at: number): boolean {
  const key = `${space} ${clientId}`;
  const last = docTried.get(key);
  const known = clientBy(db, clientId) !== null;
  if (last !== undefined && at - last < (known ? DOC_REFRESH_MS : DOC_RETRY_MS)) return false;
  if (docTried.size > 5000) docTried.delete(docTried.keys().next().value as string);
  docTried.set(key, at);
  return true;
}

export function createMcpRuntime(o: RuntimeOptions): McpRuntimeServer {
  const now = o.now ?? Date.now;
  ensure(o.db);
  if (o.endpoint) bindEndpoint(o.endpoint);
  const g = loadGenerated();
  const lastSeen = new Map<string, number>();
  const steps = new Map<string, Steps>();

  /** The agents module hears that an outside agent is there. A note that is missed is told again at its next call, not a while later. */
  const seen = (agentId: string, how: { waiting?: true } = {}): void => {
    void o.system?.("agents.outside.seen", { agentId, ...how }).catch(() => lastSeen.delete(agentId));
  };

  const flush = (sessionId: string): Promise<void> => {
    const s = steps.get(sessionId);
    if (!s) return Promise.resolve();
    if (s.timer) clearTimeout(s.timer);
    steps.delete(sessionId);
    if (s.blocks.length === 0) return Promise.resolve();
    const seed = {
      space: o.space,
      principal: s.caller.principal,
      ...(s.caller.actingFor ? { actingFor: s.caller.actingFor } : {}),
      thread: s.threadId,
      origin: "mcp" as const,
    };
    return o
      .invoke(
        "chat.post",
        { threadId: s.threadId, body: "", blocks: s.blocks, idempotencyKey: mintId("stp", now()) },
        seed,
      )
      .then(
        () => undefined,
        () => undefined,
      );
  };

  function noteStep(
    caller: McpCaller,
    tool: string,
    outcome: "ok" | "error" | "held",
    detail: NonNullable<Parameters<NonNullable<McpServerDeps["onCall"]>>[3]>,
  ): void {
    const threadId = detail.threadId;
    if (!threadId?.startsWith("thr_")) return;
    if (detail.cap === "chat.post") {
      void flush(caller.sessionId);
      return;
    }
    const open = steps.get(caller.sessionId);
    if (open && open.threadId !== threadId) void flush(caller.sessionId);
    const s = steps.get(caller.sessionId) ?? { threadId, caller, blocks: [], timer: null };
    steps.set(caller.sessionId, s);
    if (!NO_STEP.has(detail.cap)) {
      const id = mintId("cal", now());
      s.blocks.push(
        { type: "tool_call", v: 1, data: { id, name: tool } },
        { type: "tool_result", v: 1, data: { id, ok: outcome === "ok" } },
      );
    }
    if (detail.card)
      s.blocks.push({
        type: "link_card",
        v: 1,
        data: {
          icon: detail.card.icon,
          lead: detail.card.lead,
          title: detail.card.title,
          target: detail.card.target,
          ...(detail.card.via ? { via: detail.card.via } : {}),
        },
      });
    if (s.blocks.length >= MAX_STEP_BLOCKS) {
      void flush(caller.sessionId);
      return;
    }
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      void flush(caller.sessionId);
    }, STEP_MS);
    (s.timer as { unref?: () => void }).unref?.();
  }

  function noteOutside(
    caller: McpCaller,
    tool: string,
    outcome: "ok" | "error" | "held",
    detail: NonNullable<Parameters<NonNullable<McpServerDeps["onCall"]>>[3]>,
  ): void {
    const at = now();
    const threadId = detail.threadId?.startsWith("thr_") ? detail.threadId : null;
    o.db.run(
      "INSERT INTO mcp_activity (id, agent_id, person, tool, cap, outcome, thread_id, task_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      mintId("mca", at),
      caller.principal.id,
      caller.actingFor ?? "",
      tool,
      detail.cap,
      outcome,
      threadId,
      detail.taskId ?? null,
      at,
    );
    if (at - (lastSeen.get(caller.principal.id) ?? 0) >= SEEN_MS) {
      lastSeen.set(caller.principal.id, at);
      o.db.run(
        "DELETE FROM mcp_activity WHERE agent_id = ? AND id NOT IN (SELECT id FROM mcp_activity WHERE agent_id = ? ORDER BY at DESC LIMIT ?)",
        caller.principal.id,
        caller.principal.id,
        KEEP_ACTIVITY,
      );
      seen(caller.principal.id);
    }
    noteStep(caller, tool, outcome, detail);
  }

  /** An outside agent's access token, on every request. One sign-in keeps one session across rotated tokens, so the client's session id goes on working. */
  function outside(token: string, clientName: string | undefined, origin: string | undefined): McpCaller | null {
    const grant = grantForAccess(o.db, token, origin, now());
    if (!grant || !o.active?.(grant.agentId, grant.person)) return null;
    let s = grant.sessionId ? sessionBy(o.db, "session_id", grant.sessionId) : null;
    if (!s || s.closedAt !== undefined) {
      const at = now();
      // an app that signs in again is still in the chat of its job: without it, it would read every project its person may open
      const threadId = lastThread(o.db, grant.agentId, grant.person);
      s = {
        sessionId: mintId("ses", at),
        kind: "outside",
        principal: grant.agentId,
        actingFor: grant.person,
        ...(threadId ? { threadId } : {}),
        name: (clientName ?? grant.clientName).slice(0, 120),
        startedAt: at,
        calls: 0,
      };
      insertSession(o.db, s);
      o.db.run("UPDATE mcp_oauth_grants SET session_id = ? WHERE grant_id = ?", s.sessionId, grant.grantId);
    }
    return outsideCaller(o.space, s, grant.resource);
  }

  const server = createMcpServer({
    catalog: inSpace(g.catalog, () => o.personal === true),
    defaults: g.defaults,
    invoke: o.invoke,
    now,
    toldNames: toldNames(o.db),
    // a routine's agent that is refused for something it can never do tells the person it works for, once, in Needs you
    ...(o.system
      ? {
          needsYou: (n: { agentId: string; tool: string; asker: string }): void => {
            const system = o.system!;
            void (async () => {
              const got = (await system("agents.get", { agentId: n.agentId }).catch(() => undefined)) as
                | { agent?: { name?: string } }
                | undefined;
              await agentRefusedNeedsYou(system, { ...n, ...(got?.agent?.name ? { agentName: got.agent.name } : {}) });
            })();
          },
        }
      : {}),
    ...(o.system ? { background: createBackgroundPort({ call: o.system }, `host:${o.space}`) } : {}),
    ...(o.info ? { info: o.info } : {}),
    ...(o.allowedOrigins ? { allowedOrigins: o.allowedOrigins } : {}),
    challenge,
    async open(token, clientName, origin) {
      const out = outside(token, clientName, origin);
      if (out) return out;
      const r = await driverForToken(o.db, o.space, token, now());
      if ("refused" in r) return null;
      return withChatMode(o, r.caller);
    },
    // Anything but an answer refuses the request: a limit that cannot be read is not "no limit". An outside agent is read by the server, which may see it; an engine's session as the agent itself,
    // which is how a private assistant is seen. The daemon always gives `system`; a bare runtime without it has no agents to read.
    async rulesFor(caller) {
      type Held = { agent?: Parameters<typeof rulesOf>[0] };
      const ask = { agentId: caller.principal.id };
      if (caller.kind === "outside") return o.system ? rulesOf(((await o.system("agents.get", ask)) as Held).agent) : {};
      const r = await o.invoke("agents.get", ask, {
        space: o.space,
        principal: caller.principal,
        ...(caller.actingFor ? { actingFor: caller.actingFor } : {}),
        origin: "mcp",
      });
      if (r.status !== "ok") throw new Error("the agent's tool limits could not be read");
      return rulesOf((r.output as Held).agent);
    },
    async stillValid(caller) {
      const s = sessionBy(o.db, "session_id", caller.sessionId);
      return s !== null && isLive(o.db, s, now());
    },
    onCall(caller, tool, outcome, detail) {
      touchSession(o.db, caller.sessionId, now());
      // an act that ran under the setup grant goes on the giver's list, named (it never throws: a missing line is not a failed call)
      noteSetupUse({ db: o.db, now, manages: o.manages, system: o.system }, caller, tool, outcome, detail?.cap);
      // the call is done and on the audit log: a row that cannot be written must not turn its answer into an error
      if (caller.kind === "outside" && detail) {
        try {
          noteOutside(caller, tool, outcome, detail);
        } catch {
          /* the activity list misses one row */
        }
      }
      // a CLI engine's work shows under its reply as cards, as it does on an API driver: a task, a file, and a send waiting on a yes
      else if (detail?.card && detail.threadId)
        recordWork(sessionWorkKey(detail.threadId, caller.principal.id), detail.card);
    },
    // the setup grant (owner ruling 3 Nov): read on every call, so taking it back in Settings or the Console counts at the next one
    setupGrant: (caller) => setupGrantFor({ db: o.db, now, manages: o.manages }, caller),
    async bindThread(caller, threadId) {
      const read = await withChatMode(o, { ...caller, kind: "driver", threadId });
      return {
        ...(read.mode ? { mode: read.mode } : {}),
        ...(read.planMode ? { planMode: true } : {}),
        ...(read.threadKind ? { threadKind: read.threadKind } : {}),
        ...(read.scope ? { scope: read.scope } : {}),
      };
    },
    // on the line for a job: there, and not working
    onWaiting: (caller) => seen(caller.principal.id, { waiting: true }),
    async giveBack(caller, jobId) {
      await o.system?.("agents.outside.give_back", { agentId: caller.principal.id, jobId });
    },
    keepThread: (caller, threadId) => keepThread(o.db, caller.sessionId, threadId),
    onClose(caller) {
      void flush(caller.sessionId);
      o.db.run(
        "UPDATE mcp_sessions SET closed_at = ? WHERE session_id = ? AND closed_at IS NULL",
        now(),
        caller.sessionId,
      );
    },
  });
  bindServer(server);

  const limits = {
    register: createLimiter(20, now),
    authorize: createLimiter(60, now),
    token: createLimiter(120, now),
    wait: createLimiter(120, now),
  };
  const JSON_NO_STORE = {
    "content-type": "application/json",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  };
  const send = (
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
  ): { status: number; headers: Record<string, string>; body: string } => ({
    status,
    headers: { ...JSON_NO_STORE, ...headers },
    body: JSON.stringify(body),
  });
  const oauthError = (status: number, error: string, description?: string) =>
    send(status, { error, ...(description ? { error_description: description } : {}) });
  const slow = () => oauthError(429, "slow_down", "Too many requests. Try again in a minute.");

  async function oauth(req: OauthRequest): ReturnType<McpRuntimeServer["oauth"]> {
    const paths = [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server",
      "/oauth/register",
      "/oauth/authorize",
      "/oauth/token",
      "/oauth/wait",
    ];
    if (!paths.includes(req.path)) return null;
    const origin = req.origin;
    if (origin === null) return oauthError(404, "not_found", "This Space has no address to sign in at.");
    const at = now();
    if (req.method === "OPTIONS")
      return {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type, authorization, mcp-protocol-version",
          "access-control-max-age": "600",
        },
        body: "",
      };
    if (req.path.startsWith("/.well-known/oauth-protected-resource"))
      return req.method === "GET" ? send(200, protectedResource(origin)) : oauthError(405, "method_not_allowed");
    if (req.path === "/.well-known/oauth-authorization-server")
      return req.method === "GET" ? send(200, serverMetadata(origin)) : oauthError(405, "method_not_allowed");
    if (req.path === "/oauth/register") {
      if (req.method !== "POST") return oauthError(405, "method_not_allowed");
      if (!limits.register(req.visitor)) return slow();
      let body: unknown;
      try {
        body = JSON.parse(req.body);
      } catch {
        return oauthError(400, "invalid_client_metadata", "That is not JSON.");
      }
      const r = registerClient(o.db, body, at);
      return "client" in r ? send(201, r.client) : oauthError(400, r.error, r.description);
    }
    if (req.path === "/oauth/authorize") {
      if (req.method !== "GET") return oauthError(405, "method_not_allowed");
      if (!limits.authorize(req.visitor)) {
        const page = refusalPage("Too many requests", "Try again in a minute.");
        return { status: 429, headers: { ...page.headers }, body: page.body };
      }
      const q: Record<string, string> = {};
      for (const [k, v] of new URLSearchParams(req.search)) {
        if (k in q) {
          const page = refusalPage("This link is not valid", "Start again from the app you are connecting.");
          return { status: 400, headers: { ...page.headers }, body: page.body };
        }
        q[k] = v;
      }
      // an app that names itself by an address: read its page once (guarded), keep it as a registered client; a page that cannot be read leaves the client unknown, which is the usual refusal
      const named = q["client_id"];
      if (named && isDocId(named) && clientBy(o.db, named) === null && !sourceMay(o.space, req.visitor, at)) {
        const page = refusalPage("Too many new apps", "Try again tomorrow.");
        return { status: 429, headers: { ...page.headers }, body: page.body };
      }
      if (named && isDocId(named) && docDue(o.db, o.space, named, at)) {
        const doc = await fetchDoc(named, o.clientDocGet ?? createGuardedFetch({ own: false }));
        // a page that could not be read is tried again in a minute, even for a known app
        if ("refused" in doc) docTried.set(`${o.space} ${named}`, at - DOC_REFRESH_MS + DOC_RETRY_MS);
        if (!("refused" in doc) && !keepDoc(o.db, doc, at)) {
          const full = refusalPage(
            "Too many apps",
            "This Space has no room for another app right now. Try again later.",
          );
          return { status: 503, headers: { ...full.headers }, body: full.body };
        }
      }
      const begun = beginAuthorize(o.db, q, origin, at, req.visitor);
      if (begun.kind === "refuse") {
        const page = refusalPage(begun.title, begun.text);
        return { status: 400, headers: { ...page.headers }, body: page.body };
      }
      if (begun.kind === "redirect")
        return { status: 302, headers: { location: begun.to, "cache-control": "no-store" }, body: "" };
      const page = allowTab({
        clientName: begun.client.name,
        spaceName: (await o.spaceName?.().catch(() => undefined)) ?? "this Space",
        match: begun.request.match,
        requestId: begun.request.requestId,
        proof: begun.proof,
        origin,
        ...(begun.redirectHost ? { redirectHost: begun.redirectHost } : {}),
        ...(isDocId(begun.client.clientId) ? { clientHost: new URL(begun.client.clientId).host } : {}),
        ...(o.webApp === undefined ? {} : { webApp: o.webApp }),
      });
      return { status: 200, headers: { ...page.headers }, body: page.body };
    }
    if (req.path === "/oauth/wait") {
      if (req.method !== "POST") return oauthError(405, "method_not_allowed");
      if (!limits.wait(req.visitor)) return slow();
      let b: { request?: unknown; proof?: unknown } = {};
      try {
        b = JSON.parse(req.body) as typeof b;
      } catch {
        return oauthError(400, "invalid_request");
      }
      const w =
        typeof b.request === "string" && typeof b.proof === "string"
          ? collect(o.db, b.request, b.proof, origin, at)
          : null;
      return w ? send(200, w) : oauthError(404, "invalid_request");
    }
    if (req.method !== "POST") return oauthError(405, "method_not_allowed");
    if (!limits.token(req.visitor)) return slow();
    if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers["content-type"] ?? ""))
      return oauthError(400, "invalid_request", "Send the form as application/x-www-form-urlencoded.");
    const form = formOf(req.body);
    if (!form) return oauthError(400, "invalid_request", "A parameter was sent twice.");
    const r = exchange(o.db, form, origin, at);
    if ("tokens" in r) return send(200, r.tokens);
    if (r.ended) boundServer()?.end(r.ended);
    if (r.replayed)
      void o
        .system?.("mcp.oauth.replayed", {
          agentId: r.replayed.agentId,
          person: r.replayed.person,
          why: "A used sign-in came back",
        })
        .catch(() => undefined);
    return oauthError(r.error === "invalid_client" ? 401 : 400, r.error, r.description);
  }

  return Object.assign(server, { oauth });
}

/** The module's own reading of the event log. */
export const consumers = {
  /** An agent went to Trash, whatever the way: its sign-in ends with it. */
  "mcp.agent_gone": {
    on: ["agent.deleted"],
    run: (ctx: McpCtx, event: { payload: { agentId?: unknown } }): string[] => onAgentDeleted(ctx, event),
  },
  /** A chat erased for good: the tool names kept for its engine go with it. */
  "mcp.thread_erased": {
    on: ["thread.erased"],
    run: (ctx: McpCtx, event: { payload: { threadId?: unknown } }): void => {
      if (typeof event.payload.threadId === "string") forgetChat(ctx.db, event.payload.threadId);
    },
  },
  /** Something changed that a connected app may be watching: the open streams are told, each only after a read made as that app passes. Never throws, never waits for the event to commit. */
  "mcp.watch": {
    on: [...WATCHED_EVENTS],
    run: (_ctx: McpCtx, event: { name: string; payload: unknown }): string[] => {
      const live = boundServer();
      const change = live && live.listeners() > 0 ? changeOf(event.name, event.payload) : null;
      if (live && change) void live.changed(change).catch(() => undefined);
      return [];
    },
  },
  /** A mention, a task or an answer waits for an outside agent: if it is on the line, it hears now. */
  "mcp.job_queued": {
    on: ["agent.job_queued"],
    run: (_ctx: McpCtx, event: { payload: { agentId?: unknown } }): string[] => {
      if (typeof event.payload.agentId === "string") boundServer()?.jobQueued(event.payload.agentId);
      return [];
    },
  },
  /** A person answered a call an outside agent was held on. */
  "mcp.hold_answered": {
    on: ["gate.approved", "gate.denied", "gate.expired"],
    run: (
      ctx: OauthCtx,
      event: {
        name: string;
        payload: { taskId?: unknown; holdId?: unknown; mode?: unknown; note?: unknown; askedBy?: unknown };
      },
    ): Promise<string[]> => onHoldAnswered(ctx, event),
  },
  /** A key an outside agent asked a person to paste was saved or declined. */
  "mcp.key_answered": {
    on: ["vault.request_fulfilled", "vault.request_declined"],
    run: (
      ctx: OauthCtx,
      event: {
        name: string;
        payload: { requestId?: unknown; name?: unknown; note?: unknown; agentId?: unknown; threadId?: unknown };
      },
    ): Promise<string[]> => onKeyAnswered(ctx, event),
  },
};

export { bindEndpoint, bindServer };

/** Delete an agent for good (F77): what this module holds of it is cleared when the agents module asks (lib/erase-agent.ts). */
export const hostCalls = {
  "mcp.erase_agent": eraseTables([
    ["mcp_oauth_requests", "agent_id"],
    ["mcp_oauth_grants", "agent_id"],
    ["mcp_activity", "agent_id"],
    ["mcp_setup_grants", "agent_id"],
    ["mcp_setup_terms", "agent_id"],
    ["mcp_setup_log", "agent_id"],
    ["mcp_tokens", "actor_id"],
    ["mcp_sessions", "principal"],
  ]),
};
