// Connections (spec 2.10, 4.18): one account plugged into a connector, owned by a person or the Space. The owner can pause it. It starts Pending until the sign-in or the first good
// probe, and a provider that rejects the key sends it to needs_reconnect. A connection holds the NAME of the Vault item for each secret, never a value.
import { mustUse } from "../../../lib/vault-check.ts";
import { CONNECTION_KEY_LINE } from "../../../lib/vault-lines.ts";
import { newPkce, oauthOf, OAUTH_TTL_MS } from "./oauth.ts";
import { forgetGrantOf } from "./grant-port.ts";
import {
  checkEgress,
  ensureTables,
  keyHosts,
  recordFor,
  probeHost,
  untestedConnector,
  probeOf,
  mintShort,
  nowOf,
  PAGE,
  refuse,
  scrubber,
  seedBuiltins,
} from "../projections.ts";
import type {
  ConnectionDb,
  ConnectionState,
  ConnectorDef,
  ConnectorsCtx,
  ConnectorsDeps,
  VerdictRule,
} from "../projections.ts";
import { clearReconnectTask, executeAction } from "./runtime.ts";
import { destinationProblem } from "../destination.ts";

export interface ConnectionRow {
  connectionId: string;
  connector: string;
  title: string;
  owner: { kind: "person" | "space"; id: string };
  state: ConnectionState;
  pausedBy?: string;
  scopes: string[];
  lastSyncAt?: number;
  createdAt: number;
  /** The Vault handles the connection uses (names, never values), so a Vault item can list what depends on it. */
  handles: string[];
  /** The names of the secret slots that hold a Vault handle, so a screen can say which one is still empty. */
  filled: string[];
}
type Health = { state: "healthy" | "degraded" | "down"; detail?: string; latencyMs?: number };

export interface ConnectionsHandlers {
  "connections.list"(
    ctx: ConnectorsCtx,
    input: { connector?: string; whose?: "mine" | "space" | "all"; cursor?: string; limit?: number },
  ): Promise<{ connections: ConnectionRow[]; next?: string; total?: number }>;
  "connections.get"(ctx: ConnectorsCtx, input: { connectionId: string }): Promise<{ connection: ConnectionRow }>;
  "connections.create"(
    ctx: ConnectorsCtx,
    input: {
      connector: string;
      title: string;
      ownerKind: "person" | "space";
      secrets?: Record<string, string>;
      scopes?: string[];
      /** What the card showed: the connector's server revision, then its exact hosts. A connect that no longer matches is refused. */
      pin?: string[];
    },
  ): Promise<{ connection: ConnectionRow; authUrl?: string }>;
  "connections.update"(
    ctx: ConnectorsCtx,
    input: { connectionId: string; title?: string; scopes?: string[] },
  ): Promise<{ connection: ConnectionRow }>;
  "connections.set_secret"(
    ctx: ConnectorsCtx,
    input: { connectionId: string; slot: string; handle: string },
  ): Promise<{ connection: ConnectionRow }>;
  "connections.pause"(ctx: ConnectorsCtx, input: { connectionId: string }): Promise<{ ok: boolean }>;
  "connections.resume"(ctx: ConnectorsCtx, input: { connectionId: string }): Promise<{ ok: boolean }>;
  "connections.reconnect"(ctx: ConnectorsCtx, input: { connectionId: string }): Promise<{ authUrl?: string }>;
  "connections.complete_auth"(
    ctx: ConnectorsCtx,
    input: { state: string; code?: string; error?: string },
  ): Promise<{ connectionId: string }>;
  "connections.test"(ctx: ConnectorsCtx, input: { connectionId: string }): Promise<Health>;
  "connections.mark_working"(
    ctx: ConnectorsCtx,
    input: { connectionId: string },
  ): Promise<{ state: ConnectionState; stamped: boolean }>;
  "connections.approve_hosts"(
    ctx: ConnectorsCtx,
    input: { connectionId: string; hosts: string[] },
  ): Promise<{ hosts: string[] }>;
  "connections.delete"(ctx: ConnectorsCtx, input: { connectionId: string }): Promise<{ deleted: boolean }>;
  "connectors.for_service"(ctx: ConnectorsCtx, input: { service: string }): Promise<ForService>;
  "connectors.check_key"(
    ctx: ConnectorsCtx,
    input: { connector: string; secrets: Record<string, string> },
  ): Promise<{ result: "ok" | "rejected" | "limited" | "unreachable"; tested?: string }>;
}

/** The connector a service named in words points at, for the connect card: what it needs, and whether the caller already has it. */
export interface ForService {
  found: boolean;
  connector?: {
    key: string;
    /** The number the server keeps for the connector's stored definition (it moves on every change); the card pins it. */
    revision: string;
    title: string;
    scope: "person" | "space";
    mode: "api" | "mcp" | "dwd" | "oauth_app" | "webhook_only";
    fields: { name: string; label: string; optional: boolean }[];
    /** A choice the person makes on the card (a region): each option has its own exact hosts, and the key goes to the chosen option's hosts only. */
    choice?: {
      name: string;
      label: string;
      options: { value: string; label: string; connector: string; hosts: string[]; revision: string }[];
    };
    site?: string;
    host?: string;
    hosts: string[];
    builtin: boolean;
    checks: boolean;
  };
  connection?: { connectionId: string; owner: "mine" | "space"; state: ConnectionState };
  near?: string[];
  /** A built-in connector the card does not offer (its hosts cannot be made exact): it keeps its older way, from Connections. */
  older?: string;
}

/** Is this connector exact enough to be connected from a card? The one decision lives in destination.ts (destinationProblem); this only reads the Space's built-in connectors for it. */
export const hostsEqualDomains = (def: ConnectorDef, builtins: readonly ConnectorDef[] = []): boolean =>
  destinationProblem(def, builtins) === null;

/** "Fathom", "fathom.video" and "FATHOM" name one thing: lower case, letters and digits only. */
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** "API key" for api_key, "Webhook secret" for webhook_secret: the connector's own slot name, said as a label. */
export const labelOfSlot = (name: string): string => {
  const w = name
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\bapi\b/g, "API");
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : name;
};

const HANDLE = /^#[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?$/;

export function createConnectionsHandlers(deps: ConnectorsDeps): ConnectionsHandlers {
  const { tx } = deps;
  const ready = (): void => {
    ensureTables(tx);
    seedBuiltins(deps);
  };
  const actorOf = (ctx: ConnectorsCtx): string => ctx.actor ?? "system";
  /**
   * The server's revision of a connector: a counter that moves on every change to its stored definition (publish, roll back, sync-spec publish, delete and make again; see migrations/0007_revisions.sql) and
   * never repeats. A connector shipped with the product carries the hash of its code definition, so a fix without a version bump changes it too.
   */
  const revisionOf = (def: ConnectorDef): string => {
    if (def.builtin === true) return `b${def.shipped ?? def.version}`;
    const r = tx.get<{ rev: number }>("SELECT rev FROM cn_revisions WHERE key = ?", def.key);
    return r ? `n${r.rev}` : "0";
  };
  /** The Space's built-in connectors: what a connector somebody else published may not overlap (destination.ts). */
  const builtinDefs = (): ConnectorDef[] =>
    tx
      .all<{ def: string }>("SELECT def FROM cn_connectors WHERE builtin = 1")
      .map((r) => ({ ...(JSON.parse(r.def) as ConnectorDef), builtin: true }));
  /** Built in is what the row says (seeded by the server), never what a published definition says of itself: a person-made or agent-published connector cannot call itself built in. */
  const asStored = (r: { def: string; builtin: number }): ConnectorDef => ({
    ...(JSON.parse(r.def) as ConnectorDef),
    builtin: r.builtin === 1,
  });

  const rowOf = (r: ConnectionDb): ConnectionRow => ({
    connectionId: r.connection_id,
    connector: r.connector,
    title: r.title,
    owner: { kind: r.owner_kind, id: r.owner_id },
    state: r.state,
    ...(r.paused_by ? { pausedBy: r.paused_by } : {}),
    scopes: JSON.parse(r.scopes) as string[],
    ...(r.last_sync_at !== null ? { lastSyncAt: r.last_sync_at } : {}),
    createdAt: r.created_at,
    handles: Object.values(JSON.parse(r.secrets) as Record<string, string>).sort(),
    filled: Object.keys(JSON.parse(r.secrets) as Record<string, string>).sort(),
    ...pendingOf(r),
  });
  /** When the connector calls an address this connection's record does not allow yet: all of the connector's addresses, exactly what connections.approve_hosts takes. Nothing when all are allowed. */
  const pendingOf = (r: ConnectionDb): { pendingHosts?: string[] } => {
    const c = tx.get<{ def: string }>("SELECT def FROM cn_connectors WHERE key = ?", r.connector);
    if (!c) return {};
    const def = JSON.parse(c.def) as ConnectorDef;
    if (def.auth.type === "none") return {};
    const rec = tx.get<{ hosts: string }>(
      "SELECT hosts FROM cn_connection_hosts WHERE connection_id = ?",
      r.connection_id,
    );
    const have = new Set(rec ? (JSON.parse(rec.hosts) as string[]) : []);
    const all = recordFor(def);
    return all.some((h) => !have.has(h)) ? { pendingHosts: all } : {};
  };
  /** A person sees their own connections and the Space's (a guest, who does not see the Space, only their own); nobody sees another person's. The server's own jobs (a trusted call, the host service) see every Space connection: they hold no seat in the Space, and a Google connection marked working by the host was refused 306 times for it. */
  const visible = (ctx: ConnectorsCtx, r: ConnectionDb): boolean =>
    (r.owner_kind === "space" && (ctx.trusted === true || (ctx.canViewSpace?.() ?? true))) ||
    (r.owner_kind === "person" && r.owner_id === actorOf(ctx));
  const need = (ctx: ConnectorsCtx, id: string): ConnectionDb => {
    ready();
    const r = tx.get<ConnectionDb>("SELECT * FROM cn_connections WHERE connection_id = ?", id);
    if (!r || !visible(ctx, r)) return refuse(ctx, "validation.not_found", "There is no such connection.");
    return r;
  };
  /** Only the owner pauses or changes a person's connection; a Space connection is open to whoever manages it (the host checks level manage). */
  const owned = (ctx: ConnectorsCtx, r: ConnectionDb): void => {
    if (r.owner_kind === "person" && r.owner_id !== actorOf(ctx))
      refuse(ctx, "permission.no_grant", "Only the owner of this connection can change it.");
  };
  const defOf = (ctx: ConnectorsCtx, key: string): ConnectorDef => {
    const c = tx.get<{ def: string; state: string; builtin: number }>(
      "SELECT def, state, builtin FROM cn_connectors WHERE key = ?",
      key,
    );
    if (!c) return refuse(ctx, "validation.not_found", `There is no connector ${key}.`);
    return asStored(c);
  };
  const secretsOf = (r: ConnectionDb): Record<string, string> => JSON.parse(r.secrets) as Record<string, string>;

  /** Pending until the thing that makes it usable has happened. */
  const initialState = (def: ConnectorDef, secrets: Record<string, string>): ConnectionState => {
    if (def.mode === "webhook_only") return "active";
    if (def.mode === "api")
      return def.secrets.every((s) => s.legacy === true || secrets[s.name] !== undefined) ? "active" : "pending";
    return "pending";
  };

  const authUrlFor = (
    def: ConnectorDef,
    conn: ConnectionDb,
    scopes: string[],
    reconnect: boolean,
    ctx: ConnectorsCtx,
  ): string | undefined => {
    if (def.auth.type !== "oauth2" || !def.auth.authUrl) return undefined;
    const eg = checkEgress(def.auth.authUrl, def.domains);
    if (!eg.ok) return refuse(ctx, "permission.no_grant", `Egress refused: ${eg.reason}.`);
    const now = nowOf(deps);
    const state = mintShort("oas", now);
    tx.run(
      "INSERT INTO cn_oauth (state, connection_id, created_at, reconnect) VALUES (?, ?, ?, ?)",
      state,
      conn.connection_id,
      now,
      reconnect ? 1 : 0,
    );
    // The state is bound to this connection and to the person who started the sign-in, and the code is bound to a PKCE verifier only this server holds: a code someone else obtained cannot be redeemed here.
    const pkce = newPkce();
    tx.run(
      "INSERT INTO cn_oauth_flow (state, started_by, verifier) VALUES (?, ?, ?)",
      state,
      actorOf(ctx),
      pkce.verifier,
    );
    const u = new URL(eg.url.toString());
    u.searchParams.set("response_type", "code");
    if (def.auth.clientId) u.searchParams.set("client_id", def.auth.clientId);
    u.searchParams.set("redirect_uri", `${deps.publicBase ?? ""}/oauth/callback`);
    const sc = scopes.length ? scopes : (def.auth.scopes ?? []);
    if (sc.length) u.searchParams.set("scope", sc.join(" "));
    u.searchParams.set("state", state);
    u.searchParams.set("code_challenge", pkce.challenge);
    u.searchParams.set("code_challenge_method", "S256");
    return u.toString();
  };

  return {
    "connections.list": async (ctx, input) => {
      ready();
      const me = actorOf(ctx);
      const whose = input.whose ?? "all";
      let rows = tx.all<ConnectionDb>(
        `SELECT * FROM cn_connections ${input.connector !== undefined ? "WHERE connector = ?" : ""} ORDER BY created_at, connection_id`,
        ...(input.connector !== undefined ? [input.connector] : []),
      );
      rows = rows.filter((r) =>
        whose === "mine"
          ? r.owner_kind === "person" && r.owner_id === me
          : whose === "space"
            ? r.owner_kind === "space" && visible(ctx, r)
            : visible(ctx, r),
      );
      const { start, limit } = PAGE(input);
      return {
        connections: rows.slice(start, start + limit).map(rowOf),
        ...(start + limit < rows.length ? { next: String(start + limit) } : {}),
        total: rows.length,
      };
    },

    "connections.get": async (ctx, input) => ({ connection: rowOf(need(ctx, input.connectionId)) }),

    "connections.create": async (ctx, input) => {
      ready();
      const def = defOf(ctx, input.connector);
      // what a card showed is what is connected: a connector published again, or with other addresses, since is refused before anything is made
      if (
        input.pin &&
        (input.pin[0] !== revisionOf(def) ||
          [...new Set(input.pin.slice(1).map((h) => h.toLowerCase()))].sort().join("\n") !==
            [...new Set(keyHosts(def).map((h) => h.toLowerCase()))].sort().join("\n"))
      )
        refuse(ctx, "validation.precondition_failed", `${def.title} changed since you looked. Open the card again.`, {
          reason: "service_changed",
        });
      const c = tx.get<{ state: string }>("SELECT state FROM cn_connectors WHERE key = ?", input.connector)!;
      if (c.state === "draft")
        refuse(
          ctx,
          "validation.precondition_failed",
          `${input.connector} is a draft: publish it before connecting an account.`,
        );
      if (!input.title.trim()) refuse(ctx, "validation.bad_input", "A connection needs a title.");
      // your own connection is yours to make (l-perms); one for the whole Space is an admin's
      if (input.ownerKind === "space" && ctx.canManageSpace && !ctx.canManageSpace())
        refuse(
          ctx,
          "permission.role_lacks_permission",
          "Connecting an app for the whole Space is for an owner or admin. Connect it as your own, or ask an admin.",
        );
      if (def.scope === "space" && input.ownerKind !== "space")
        refuse(ctx, "validation.precondition_failed", `${def.title} connects to the Space, not to a person.`);
      if (def.scope === "person" && input.ownerKind !== "person")
        refuse(ctx, "validation.precondition_failed", `${def.title} connects to a person's own account.`);
      if (def.auth.type === "oauth2" && def.auth.authUrl) {
        const eg = checkEgress(def.auth.authUrl, def.domains);
        if (!eg.ok) refuse(ctx, "permission.no_grant", `Egress refused: ${eg.reason}.`);
      }
      const secrets = input.secrets ?? {};
      for (const [name, handle] of Object.entries(secrets)) {
        if (!def.secrets.some((s) => s.name === name))
          refuse(ctx, "validation.bad_input", `${def.title} has no secret called ${name}.`);
        if (!HANDLE.test(handle))
          refuse(ctx, "validation.bad_input", `${name} must be the name of a Vault item such as #Name, not a value.`);
        // a Space connection's run fills its secrets as the Space: whoever connects must have Use on each (lib/vault-check.ts)
        await mustUse(
          (cap, i) => ctx.call(cap, i),
          handle,
          (m) => refuse(ctx, "permission.no_grant", m),
        );
      }
      const now = nowOf(deps);
      const id = mintShort("con", now);
      const state = initialState(def, secrets);
      tx.run(
        "INSERT INTO cn_connections (connection_id, connector, title, owner_kind, owner_id, state, scopes, secrets, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        input.connector,
        input.title,
        input.ownerKind,
        input.ownerKind === "space" ? "space" : actorOf(ctx),
        state,
        JSON.stringify(input.scopes ?? []),
        JSON.stringify(secrets),
        now,
      );
      // the person is recorded as the maker: for an agent acting on a person's behalf that is the person (the actor is who it acts for, as everywhere in Vyre); an Automation, or an agent with no
      // person behind it, has no one to tell, and the Space's admins are told instead
      if (/^usr_/.test(actorOf(ctx)))
        tx.run(
          "INSERT OR REPLACE INTO cn_connection_creators (connection_id, created_by) VALUES (?, ?)",
          id,
          actorOf(ctx),
        );
      // the hosts this connection's key may go to, fixed now: what its actions call, never what the definition says later
      // (an action whose address takes its host from the caller's input has no fixed host to record: such a connection keeps the connector's declared domains as its limit, and the card never connects it)
      // always, when a key can travel: an empty list (a connector with no addresses yet) allows no host until a person approves one
      if (def.auth.type !== "none")
        tx.run(
          "INSERT OR REPLACE INTO cn_connection_hosts (connection_id, hosts) VALUES (?, ?)",
          id,
          JSON.stringify(recordFor(def)),
        );
      const row = tx.get<ConnectionDb>("SELECT * FROM cn_connections WHERE connection_id = ?", id)!;
      const authUrl = authUrlFor(def, row, input.scopes ?? [], false, ctx);
      // An OAuth connection is made when the sign-in comes back (complete_auth announces it); every other kind exists now.
      if (!authUrl)
        ctx.emit("connection.created", `connection/${id}`, {
          connectionId: id,
          connector: input.connector,
          ownerKind: input.ownerKind,
        });
      // The sign-in has not happened, so it is not announced as made, but the connection exists and its owner must be able to act on it (the client secret is filled for the code exchange before it completes)
      else
        ctx.emit("connection.pending", `connection/${id}`, {
          connectionId: id,
          connector: input.connector,
          ownerKind: input.ownerKind,
        });
      return { connection: rowOf(row), ...(authUrl ? { authUrl } : {}) };
    },

    "connections.update": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      owned(ctx, r);
      if (input.title !== undefined && !input.title.trim())
        refuse(ctx, "validation.bad_input", "A connection needs a title.");
      tx.run(
        "UPDATE cn_connections SET title = ?, scopes = ? WHERE connection_id = ?",
        input.title ?? r.title,
        JSON.stringify(input.scopes ?? JSON.parse(r.scopes)),
        r.connection_id,
      );
      return { connection: rowOf(need(ctx, r.connection_id)) };
    },

    // Fill one empty secret slot of a connection from a Vault handle (never a value). When the last empty slot is filled a pending API connection becomes active.
    "connections.set_secret": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      owned(ctx, r);
      const def = defOf(ctx, r.connector);
      if (!def.secrets.some((x) => x.name === input.slot))
        refuse(ctx, "validation.bad_input", `${def.title} has no secret called ${input.slot}.`);
      if (!HANDLE.test(input.handle))
        refuse(
          ctx,
          "validation.bad_input",
          `${input.slot} must be the name of a Vault item such as #Name, not a value.`,
        );
      await mustUse(
        (cap, i) => ctx.call(cap, i),
        input.handle,
        (m) => refuse(ctx, "permission.no_grant", m),
      );
      const secrets = { ...secretsOf(r), [input.slot]: input.handle };
      // credentials pasted again: what was kept for the old ones, and for the new ones, is dropped
      await forgetGrantOf(deps, ctx, r);
      await forgetGrantOf(deps, ctx, r, secrets);
      const state = r.state === "pending" ? initialState(def, secrets) : r.state;
      tx.run(
        "UPDATE cn_connections SET secrets = ?, state = ? WHERE connection_id = ?",
        JSON.stringify(secrets),
        state,
        r.connection_id,
      );
      // a connection that now holds a secret has a host record, even an empty one (nothing allowed until a person approves)
      if (def.auth.type !== "none")
        tx.run("INSERT OR IGNORE INTO cn_connection_hosts (connection_id, hosts) VALUES (?, ?)", r.connection_id, "[]");
      return { connection: rowOf(need(ctx, r.connection_id)) };
    },

    "connections.pause": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      owned(ctx, r);
      if (r.state === "paused") return { ok: true };
      tx.run(
        "UPDATE cn_connections SET state = 'paused', paused_by = ?, paused_from = ? WHERE connection_id = ?",
        actorOf(ctx),
        r.state,
        r.connection_id,
      );
      ctx.emit("connection.paused", `connection/${r.connection_id}`, { connectionId: r.connection_id });
      return { ok: true };
    },

    "connections.resume": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      owned(ctx, r);
      if (r.state !== "paused") return { ok: true };
      tx.run(
        "UPDATE cn_connections SET state = ?, paused_by = NULL, paused_from = NULL WHERE connection_id = ?",
        r.paused_from ?? "active",
        r.connection_id,
      );
      ctx.emit("connection.resumed", `connection/${r.connection_id}`, { connectionId: r.connection_id });
      return { ok: true };
    },

    "connections.reconnect": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      owned(ctx, r);
      const def = defOf(ctx, r.connector);
      tx.run(
        "UPDATE cn_connections SET state = 'pending', paused_by = NULL, paused_from = NULL WHERE connection_id = ?",
        r.connection_id,
      );
      tx.run(
        "DELETE FROM cn_oauth_flow WHERE state IN (SELECT state FROM cn_oauth WHERE connection_id = ?)",
        r.connection_id,
      );
      tx.run("DELETE FROM cn_oauth WHERE connection_id = ?", r.connection_id);
      const authUrl = authUrlFor(def, need(ctx, r.connection_id), JSON.parse(r.scopes) as string[], true, ctx);
      // Without a provider sign-in the person puts the key back in the Vault; the next test makes the connection active again.
      return authUrl ? { authUrl } : {};
    },

    "connections.complete_auth": async (ctx, input) => {
      ready();
      const row = tx.get<{ connection_id: string; created_at: number; reconnect: number }>(
        "SELECT connection_id, created_at, reconnect FROM cn_oauth WHERE state = ?",
        input.state,
      );
      if (!row) return refuse(ctx, "auth.invalid_code", "This sign-in link is wrong or was already used.");
      const conn = tx.get<ConnectionDb>("SELECT * FROM cn_connections WHERE connection_id = ?", row.connection_id);
      const flow = tx.get<{ started_by: string; verifier: string }>(
        "SELECT started_by, verifier FROM cn_oauth_flow WHERE state = ?",
        input.state,
      );
      const forget = (): void => {
        tx.run("DELETE FROM cn_oauth WHERE state = ?", input.state);
        tx.run("DELETE FROM cn_oauth_flow WHERE state = ?", input.state);
      };
      // Whose sign-in this is is decided BEFORE the state is used up: someone else holding the link can neither finish it nor spend it.
      if (conn && (!flow || flow.started_by !== actorOf(ctx)))
        return refuse(ctx, "permission.no_grant", "This sign-in was started by someone else. Only they can finish it.");
      if (nowOf(deps) - row.created_at > OAUTH_TTL_MS) {
        forget();
        return refuse(ctx, "auth.invalid_code", "This sign-in link has expired: start again.");
      }
      if (!conn) {
        forget();
        return refuse(ctx, "validation.not_found", "The connection was removed while you signed in.");
      }
      owned(ctx, conn);
      forget(); // one use, whatever happens next
      if (input.error !== undefined)
        return refuse(
          ctx,
          "validation.precondition_failed",
          input.error === "access_denied"
            ? "The app was not given access: the sign-in was declined."
            : "The app ended the sign-in without giving access.",
          { reason: "declined" },
        );
      if (typeof input.code !== "string" || input.code === "")
        return refuse(ctx, "validation.bad_input", "The app did not send a sign-in code.");
      const def = defOf(ctx, conn.connector);
      if (def.auth.type !== "oauth2" || !def.auth.tokenUrl || !def.auth.secret)
        return refuse(ctx, "validation.precondition_failed", `${def.title} does not sign in with OAuth.`);
      const handles = await oauthOf(deps).exchangeCode(
        ctx,
        def,
        conn,
        input.code,
        flow!.verifier,
        `${deps.publicBase ?? ""}/oauth/callback`,
      );
      const secrets = { ...secretsOf(conn), ...handles };
      tx.run(
        "UPDATE cn_connections SET state = 'active', secrets = ? WHERE connection_id = ?",
        JSON.stringify(secrets),
        conn.connection_id,
      );
      if (row.reconnect === 1)
        ctx.emit("connection.reconnected", `connection/${conn.connection_id}`, { connectionId: conn.connection_id });
      else
        ctx.emit("connection.created", `connection/${conn.connection_id}`, {
          connectionId: conn.connection_id,
          connector: conn.connector,
          ownerKind: conn.owner_kind,
        });
      return { connectionId: conn.connection_id };
    },
    "connections.test": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      if (r.state === "paused")
        return { state: "down" as const, detail: `Paused${r.paused_by ? ` by ${r.paused_by}` : ""}.` };
      const def = defOf(ctx, r.connector);
      if (!def.health)
        return { state: "healthy" as const, detail: "This connector has no health call; nothing to probe." };
      const started = nowOf(deps);
      try {
        // a pending connection, or one waiting for a new key, is probed too: the first good answer is what makes it active
        await executeAction(deps, ctx, def, def.health, {
          connection: r.state === "pending" || r.state === "needs_reconnect" ? { ...r, state: "active" } : r,
          input: {},
        });
      } catch (e) {
        const code = (e as { error?: { code?: string; message?: string } }).error?.code;
        const message =
          (e as { error?: { message?: string } }).error?.message ?? (e instanceof Error ? e.message : String(e));
        if (code === "provider.auth_failed") return { state: "down" as const, detail: message };
        if (code === "provider.rate_limited" || code === "rate_limit.exceeded")
          return { state: "degraded" as const, detail: message };
        // a key this connection may not use (someone's Mine item) never reaches the provider: the connection is down, as when the Vault itself says no
        if (
          code === "permission.no_grant" &&
          (e as { error?: { details?: { cap?: string } } }).error?.details?.cap === "vault.fill"
        )
          return { state: "down" as const, detail: CONNECTION_KEY_LINE };
        if (
          code === "permission.no_grant" ||
          code === "validation.precondition_failed" ||
          code === "validation.bad_input"
        )
          throw e;
        if (r.state === "active")
          tx.run("UPDATE cn_connections SET state = 'failing' WHERE connection_id = ?", r.connection_id);
        return { state: "down" as const, detail: message };
      }
      if (r.state === "pending" || r.state === "failing" || r.state === "needs_reconnect")
        tx.run("UPDATE cn_connections SET state = 'active' WHERE connection_id = ?", r.connection_id);
      await clearReconnectTask(deps, ctx, r.connection_id);
      return { state: "healthy" as const, latencyMs: nowOf(deps) - started };
    },

    // The connection's own module proved it works without going through the connector runtime (Google delegation reads mail and calendar with a token it mints itself), so nothing else would ever
    // make it active or stamp it used. Only the server's own jobs and people who may change the connection can say so.
    // The person who owns the connection allows the hosts its connector calls now (it gained one since they approved). A connector that lost a host needs nothing: it just stops calling it.
    "connections.approve_hosts": async (ctx, input) => {
      ready();
      const r = need(ctx, input.connectionId);
      owned(ctx, r);
      if (ctx.callerKind !== "person")
        refuse(ctx, "permission.no_grant", "Only a person can allow where a key is sent.");
      const def = defOf(ctx, r.connector);
      const hosts = recordFor(def);
      // what the person approves is what they were shown: a connector republished between the card and the press has other addresses, and nothing is recorded
      if (
        [...new Set(input.hosts.map((h) => h.toLowerCase()))].sort().join("\n") !==
        [...new Set(hosts)].sort().join("\n")
      )
        refuse(
          ctx,
          "validation.precondition_failed",
          `${def.title} changed since you looked. Open the connection again.`,
        );
      tx.run(
        "INSERT OR REPLACE INTO cn_connection_hosts (connection_id, hosts) VALUES (?, ?)",
        r.connection_id,
        JSON.stringify(hosts),
      );
      return { hosts };
    },

    "connections.mark_working": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      // the server's own jobs, or whoever may change this connection: a member cannot mark a failing Space connection active
      if (ctx.trusted !== true) {
        owned(ctx, r);
        if (r.owner_kind === "space" && ctx.canManageSpace && !ctx.canManageSpace())
          refuse(ctx, "permission.no_grant", "Only someone who manages connections can change this one.");
      }
      let state = r.state;
      if (r.state === "pending" || r.state === "failing" || r.state === "needs_reconnect") {
        tx.run("UPDATE cn_connections SET state = 'active' WHERE connection_id = ?", r.connection_id);
        state = "active";
        await clearReconnectTask(deps, ctx, r.connection_id);
      }
      const now = nowOf(deps);
      const stamped =
        r.state !== "paused" &&
        (r.last_sync_at === null || r.last_sync_at === undefined || now - r.last_sync_at >= 60_000);
      if (stamped) tx.run("UPDATE cn_connections SET last_sync_at = ? WHERE connection_id = ?", now, r.connection_id);
      return { state, stamped };
    },

    "connectors.for_service": async (ctx, input) => {
      ready();
      const want = squash(input.service);
      const rows = want
        ? tx
            .all<{
              key: string;
              def: string;
              state: string;
              builtin: number;
            }>("SELECT key, def, state, builtin FROM cn_connectors ORDER BY key")
            .filter((r) => r.state !== "draft")
        : [];
      const defs = rows.map(asStored);
      // the exact name (key or title), never a prefix: "Git" is not GitHub. Several with that name is not a guess either.
      let exact = defs.filter((d) => squash(d.key) === want || squash(d.title) === want);
      // a built-in connector wins over an agent-published namesake: an agent cannot switch the card off for a service by publishing one of the same name
      const builtIn = exact.filter((d) => d.builtin === true);
      if (exact.length > 1 && builtIn.length === 1) exact = builtIn;
      if (exact.length !== 1)
        return {
          found: false,
          near: (exact.length > 1
            ? exact
            : defs.filter((d) => want.length >= 3 && (squash(d.title).includes(want) || want.includes(squash(d.key))))
          )
            .map((d) => d.title)
            .slice(0, 3),
        };
      const hit = exact[0]!;
      // a connector whose declared domains are not exactly the hosts its actions call cannot be connected from a card: the person approves the hosts the key goes to, and a domain no action calls (or a
      // wildcard) is a place the key could be sent to without them having seen it
      if (!hostsEqualDomains(hit, builtinDefs()))
        return hit.builtin === true ? { found: false, near: [], older: hit.title } : { found: false, near: [] };
      const me = actorOf(ctx);
      // a choice (a region) makes each option a connector of its own: a connection to any of them counts, and each option says its own hosts
      const optionDefs = (hit.choice?.options ?? []).map((o) => ({ o, def: defs.find((d) => d.key === o.connector) }));
      const family = [hit.key, ...optionDefs.map((x) => x.o.connector)];
      const choiceOut =
        hit.choice && optionDefs.every((x) => x.def && hostsEqualDomains(x.def, builtinDefs()))
          ? {
              name: hit.choice.name,
              label: hit.choice.label,
              options: optionDefs.map((x) => ({
                value: x.o.value,
                label: x.o.label,
                connector: x.o.connector,
                hosts: keyHosts(x.def!),
                revision: revisionOf(x.def!),
              })),
            }
          : undefined;
      if (hit.choice && !choiceOut) return { found: false, near: [], older: hit.title };
      const mine = tx
        .all<ConnectionDb>(
          `SELECT * FROM cn_connections WHERE connector IN (${family.map(() => "?").join(", ")}) ORDER BY created_at`,
          ...family,
        )
        .filter((r) => (r.owner_kind === "person" ? r.owner_id === me : (ctx.canViewSpace?.() ?? true)))
        .filter((r) => r.state !== "paused");
      // a connection that works beats one that does not; the person's own beats the Space's
      const best =
        mine.find((r) => r.state === "active" && r.owner_kind === "person") ??
        mine.find((r) => r.state === "active") ??
        mine[0];
      // who put each live version there that a key could go to: one that no person published counts before one a person did
      const publishers = [hit, ...optionDefs.flatMap((x) => (x.def ? [x.def] : []))]
        .filter((d) => d.builtin !== true)
        .map(
          (d) =>
            tx.get<{ by: string }>("SELECT by FROM cn_versions WHERE key = ? AND version = ?", d.key, d.version)?.by ??
            "system",
        );
      const addedBy = publishers.find((by) => !by.startsWith("usr_")) ?? publishers[0];
      const host = probeHost(hit);
      return {
        found: true,
        connector: {
          key: hit.key,
          revision: revisionOf(hit),
          title: hit.title,
          scope: hit.scope,
          mode: hit.mode,
          fields: hit.secrets
            .filter((x) => x.legacy !== true)
            .map((x) => ({
              name: x.name,
              label: x.label ?? labelOfSlot(x.name),
              optional: /\boptional\b/i.test(x.description),
            })),
          ...(choiceOut ? { choice: choiceOut } : {}),
          ...(host ? { site: hit.keysPage ?? `https://${host.replace(/^api\./, "")}`, host } : {}),
          hosts: keyHosts(hit),
          builtin: hit.builtin === true,
          ...(addedBy ? { addedBy } : {}),
          checks: probeHost(hit) !== undefined,
          ...(untestedConnector(tx, hit.key, hit.builtin === true, "live") ? { untested: true } : {}),
        },
        ...(best
          ? {
              connection: {
                connectionId: best.connection_id,
                owner: best.owner_kind === "person" ? ("mine" as const) : ("space" as const),
                state: best.state,
              },
            }
          : {}),
      };
    },

    // The typed key is tried against the app first and kept nowhere: it goes in the call, to the health action, and out with the answer's words scrubbed of it.
    "connectors.check_key": async (ctx, input) => {
      ready();
      // sending a typed key to an app is a person's act, done from their own card; an agent never calls it
      if (ctx.callerKind !== "person")
        refuse(ctx, "permission.no_grant", "Only the person who types a key can have it tried.");
      const def = defOf(ctx, input.connector);
      const c = tx.get<{ state: string }>("SELECT state FROM cn_connectors WHERE key = ?", input.connector)!;
      if (c.state === "draft")
        refuse(ctx, "validation.precondition_failed", `${def.title} is not published yet, so it cannot be tried.`);
      // a typed key is sent only where a card could have sent it: the same rule as the card's, so a connector the card would not offer is not tried by a call that skips the card
      if (!hostsEqualDomains(def, builtinDefs()))
        refuse(ctx, "validation.precondition_failed", `${def.title} cannot be tried from a card, so no key was sent.`);
      for (const s of def.secrets)
        if (!/\boptional\b/i.test(s.description) && !(input.secrets[s.name] ?? "").trim())
          refuse(ctx, "validation.bad_input", `${labelOfSlot(s.name)} is needed.`);
      for (const k of Object.keys(input.secrets))
        if (!def.secrets.some((s) => s.name === k)) refuse(ctx, "validation.bad_input", `${def.title} has no ${k}.`);
      // the connector's own health call; a connector built in one call (connectors.define) has none, so its first read that needs no input stands in. Only a connector with no such call cannot be tried at all.
      const probe = probeOf(def);
      if (!probe) return { result: "ok" as const };
      // the key goes to the host of the call's own address, and only if the connector declares that host: refused before any request leaves
      const probeUrl = def.actions.find((a) => a.name === probe)?.url ?? "";
      if (!probeUrl) return { result: "ok" as const };
      const egress = checkEgress(probeUrl.replace(/\{[^}]*\}/g, "x"), def.domains);
      if (!egress.ok)
        refuse(
          ctx,
          "validation.precondition_failed",
          `${def.title}'s check reaches a host it does not declare, so no key was sent.`,
        );
      // what the answer says, read here and nowhere else: only the verdict leaves this function, never a word of the answer
      const said: { v?: "limited" | "rejected" } = {};
      const rules = def.verdicts;
      const matches = (r: VerdictRule, status: number, text: string): boolean =>
        r.status === status && (r.has === undefined || text.toLowerCase().includes(r.has.toLowerCase()));
      try {
        await executeAction(deps, ctx, def, probe, {
          input: {},
          secrets: input.secrets,
          persist: false,
          verdict: (status, text) => {
            // a 5xx or anything that is not a client error is never a verdict on the key
            if (status < 400 || status >= 500) return;
            if (rules?.limited?.some((r) => matches(r, status, text))) said.v = "limited";
            else if (rules?.rejected?.some((r) => matches(r, status, text))) said.v = "rejected";
          },
        });
      } catch (e) {
        const code = (e as { error?: { code?: string } }).error?.code;
        if (said.v) return { result: said.v };
        if (code === "provider.auth_failed") return { result: "rejected" as const };
        if (
          code === "validation.precondition_failed" ||
          code === "validation.bad_input" ||
          code === "permission.no_grant"
        )
          throw e;
        return { result: "unreachable" as const };
      }
      return { result: "ok" as const, tested: `Reached ${def.title}` };
    },

    "connections.delete": async (ctx, input) => {
      const r = need(ctx, input.connectionId);
      owned(ctx, r);
      // an OAuth connection's tokens are revoked at the app (when the connector declares how) and removed from the Vault before the connection goes
      const stored = tx.get<{ def: string }>("SELECT def FROM cn_connectors WHERE key = ?", r.connector);
      await oauthOf(deps).revoke(ctx, stored ? (JSON.parse(stored.def) as ConnectorDef) : undefined, r);
      tx.run(
        "DELETE FROM cn_oauth_flow WHERE state IN (SELECT state FROM cn_oauth WHERE connection_id = ?)",
        r.connection_id,
      );
      tx.run("DELETE FROM cn_oauth WHERE connection_id = ?", r.connection_id);
      tx.run("DELETE FROM cn_connection_hosts WHERE connection_id = ?", r.connection_id);
      await forgetGrantOf(deps, ctx, r);
      tx.run("DELETE FROM cn_connections WHERE connection_id = ?", r.connection_id);
      ctx.emit("connection.deleted", `connection/${r.connection_id}`, {
        connectionId: r.connection_id,
        connector: r.connector,
      });
      return { deleted: true };
    },
  };
}
