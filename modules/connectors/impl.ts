// @reads /modules/connectors/migrations/0001_connectors.sql
// Connectors module (lane L3). The host loads these handlers once the manifest status is live (ARCH 12.4).
// Secrets arrive through deps.resolveSecret (the Vault, resolved server side at call time); this module stores only handles. Standalone (tests, the loader entry below) it opens a kernel
// store for a database handle; the host passes the Space's tx when it builds the handle.
import { readFileSync } from "node:fs";
import { registry } from "../../generated/registry.ts";
import { openRecordStore } from "../../kernel/src/store/records.ts";
import type { ProjectionHost, Tx } from "../../kernel/src/store/projection.ts";
import type { SeamSetters } from "../../host/src/seams/index.ts";
import { perSpaceStore } from "../../host/src/daemon/store.ts";
import type { SpaceStoreSeam } from "../../host/src/daemon/store.ts";
import { hostOnly } from "../../host/src/ctx/host-only.ts";
import { isTrustedService } from "../../lib/trust.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { CONNECT_OFF_CODE, CONNECT_OFF_MESSAGE, connectCardOn, isConnectCap } from "../../lib/connect-switch.ts";
import { writeConnectorFolder, writeSourceFolder } from "./handlers/files.ts";
import { readSource } from "./handlers/source.ts";
import { createConnectorsHandlers } from "./handlers/index.ts";
import type { ConnectorsHandlers } from "./handlers/index.ts";
import { ensureTables, seedBuiltins } from "./projections.ts";
import { checkEgress, refuse, scrubber } from "./projections.ts";
import { accessToken, forgetAllHeld, grantKey, GrantError } from "./refresh-grant.ts";
import { forgetAllKept } from "./handlers/runtime.ts";
import type { BuiltinRow, ConnectorsCtx, ConnectionDb, ConnectorDef } from "./projections.ts";
import type { SyncDeps, SyncEngine } from "./handlers/sync.ts";
import { runCadence } from "./handlers/cadence.ts";

const NO_PORT = "This server cannot check keys yet, so the request was not sent.";
/** Does this request carry a credential: the connector's own auth header, or any header that is plainly one? */
function carriesCredential(
  def: { auth?: { type?: string; header?: string } } | undefined,
  headers?: Record<string, string>,
): boolean {
  if (!headers) return false;
  const own = (def?.auth?.header ?? "Authorization").toLowerCase();
  return Object.keys(headers).some((h) => h.toLowerCase() === own || /authorization|api[-_]?key|token|secret/i.test(h));
}

export function loadBuiltins(path?: URL): BuiltinRow[] {
  // the registry the host already read (4 MB of JSON: reading and parsing it again held the loop for 40 ms the first time a connector job ran)
  if (!path) return (registry as unknown as { connectors: BuiltinRow[] }).connectors;
  return (JSON.parse(readFileSync(path, "utf8")) as { connectors: BuiltinRow[] }).connectors;
}

export interface ConnectorsHandle {
  deps: SyncDeps;
  tx: Tx;
  host?: ProjectionHost;
  handlers: ConnectorsHandlers;
}

export function openConnectors(
  o: Partial<Omit<SyncDeps, "tx">> & { tx?: Tx; path?: string; space?: string } = {},
): ConnectorsHandle {
  let tx = o.tx;
  let host: ProjectionHost | undefined;
  if (!tx) {
    const opened = openRecordStore({ path: o.path ?? ":memory:", space: o.space ?? "sp_connectors" });
    host = opened.host;
    tx = opened.host.tx;
  }
  const { tx: _t, path: _p, space: _s, builtins, ...rest } = o as Partial<SyncDeps> & { path?: string; space?: string };
  void _t;
  void _p;
  void _s;
  const deps: SyncDeps = { ...rest, tx, builtins: builtins ?? loadBuiltins() };
  ensureTables(tx);
  seedBuiltins(deps);
  return { deps, tx, ...(host ? { host } : {}), handlers: createConnectorsHandlers(deps) };
}

// ---- loader entry ----

type HostCtx = Omit<ConnectorsCtx, "actor"> & {
  authorize(
    action: { perm: string | null; level: "use" | "view" | "edit" | "manage"; forApp?: boolean },
    resource: { type: string; id: string | null },
  ): { effect: string };
  rememberVaultItem?(id: string): void;
  assertAuthorized?(): void;
  schedule?(at: number | string, cap: string, input: unknown, opts?: { as?: string }): Promise<string>;
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string;
  depth: number;
  trace: { traceId: string; spanId: string };
};
interface ConnectorsHost {
  publicBase(): string;
  fill(
    ctx: HostCtx,
    binding: { connector: string; connectionId: string; slot: string; handle: string },
  ): Promise<string>;
  http(
    ctx: HostCtx,
    domains: readonly string[],
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ): ReturnType<ConnectorsCtx["http"]>;
}
let connectorHost: ConnectorsHost | null = null;
export function setConnectorsHost(host: ConnectorsHost | null): void {
  connectorHost = host;
}
let engine: SyncEngine | null = null;
const handles = new Set<ConnectorsHandle>();
// One handle per Space store (two daemons in one process each have their own); a call is served from the one its ctx.db belongs to.
const stores = perSpaceStore<ConnectorsHandle>((seam) => {
  const h = openConnectors(seam ? { tx: seam.open().tx } : {});
  if (engine) h.deps.engine = engine;
  handles.add(h);
  return h;
});
/** The host hands the Space store (P-H_08, ruling 31). */
export function setConnectorsSpaceStore(seam: SpaceStoreSeam | null): void {
  stores.set(seam);
}
export const hostSeams: SeamSetters = { setConnectorsSpaceStore, setSyncEngine, setConnectorsHost };
const live = (ctx?: { db?: unknown }): ConnectorsHandle => stores.get(ctx);
/** The host hands the sync engine (modules/sources) to the live handlers: preview, undo, conflict settling, replay, confirm deletes and push need it (boundary B1 keeps this module from importing it). */
export function setSyncEngine(e: SyncEngine | null): void {
  engine = e;
  for (const h of handles) {
    if (e) h.deps.engine = e;
    else delete h.deps.engine;
  }
}

function adapt(name: keyof ConnectorsHandlers): (ctx: HostCtx, input: never) => Promise<unknown> {
  return (ctx, input) => {
    // the two reads and writes the connect card stands on refuse for every caller while VYRE_CONNECT_CARD is off (lib/connect-switch.ts), before the connector or connection is looked up
    if (isConnectCap(name) && !connectCardOn())
      throw fail(CONNECT_OFF_CODE, ctx.trace.traceId, { message: CONNECT_OFF_MESSAGE });
    const handle = live(ctx as { db?: unknown }),
      port = connectorHost,
      args = input as Record<string, unknown>;
    const connectionId =
      typeof args["connectionId"] === "string"
        ? args["connectionId"]
        : typeof args["state"] === "string"
          ? handle.tx.get<{ connection_id: string }>(
              "SELECT connection_id FROM cn_oauth WHERE state = ?",
              args["state"],
            )?.connection_id
          : undefined;
    const connection = connectionId
      ? handle.tx.get<ConnectionDb>("SELECT * FROM cn_connections WHERE connection_id = ?", connectionId)
      : undefined;
    const key =
      typeof args["key"] === "string"
        ? args["key"]
        : typeof args["connector"] === "string"
          ? args["connector"]
          : connection?.connector;
    const stored = key
      ? handle.tx.get<{ def: string; state: string }>("SELECT def,state FROM cn_connectors WHERE key = ?", key)
      : undefined;
    const definition = stored ? (JSON.parse(stored.def) as ConnectorDef) : undefined;
    // appItems: the keys a saved connection holds, opened by the server for the app. Whoever may use the app needs no share on its key; a key the caller named (a sample read) still asks for one
    let openingApps = 0;
    const appItems = new Set<string>(),
      usedVaultItems = new Set<string>(),
      usedBindings = new Map<string, { connector: string; connectionId: string; slot: string; handle: string }>();
    const assertAuthorized = () => {
      const current = key
        ? handle.tx.get<{ def: string; state: string }>("SELECT def,state FROM cn_connectors WHERE key = ?", key)
        : undefined;
      if (!current || current.state !== "live" || current.def !== stored?.def)
        return refuse(
          cc,
          "validation.precondition_failed",
          "The connector changed while preparing this request. Try again.",
        );
      const resource =
        name === "connections.complete_auth" || name === "connectors.check_key"
          ? { type: "space", id: ctx.space }
          : name === "connectors.run" || name === "connectors.read"
            ? { type: "connector", id: key! }
            : { type: "connection", id: connectionId ?? "" };
      const action = {
        perm:
          name === "connectors.run" || name === "connectors.read" || name === "sync_types.discover"
            ? "connectors.manage"
            : null,
        level:
          name === "connectors.run" || name === "connectors.read" || name === "connections.complete_auth"
            ? ("use" as const)
            : ("view" as const),
      };
      if (ctx.authorize(action, resource).effect !== "allow")
        return refuse(cc, "permission.no_grant", "Access changed before this connector request.");
      for (const binding of usedBindings.values()) {
        const row = handle.tx.get<ConnectionDb>(
          "SELECT * FROM cn_connections WHERE connection_id = ?",
          binding.connectionId,
        );
        if (
          !row ||
          row.connector !== binding.connector ||
          (row.owner_kind === "person" && row.owner_id !== (ctx.actingFor ?? ctx.principal.id)) ||
          (JSON.parse(row.secrets) as Record<string, string>)[binding.slot] !== binding.handle ||
          (name !== "connections.complete_auth" &&
            ["paused", "pending", "needs_reconnect"].includes(row.state) &&
            !(name === "connections.test" && row.state !== "paused"))
        )
          return refuse(
            cc,
            "validation.precondition_failed",
            "The connection changed while preparing this request. Try again.",
          );
        if (
          ctx.authorize({ perm: null, level: "view" }, { type: "connection", id: row.connection_id }).effect !== "allow"
        )
          return refuse(cc, "permission.no_grant", "Connection access changed before this request.");
      }
      for (const id of usedVaultItems)
        if (ctx.authorize({ perm: null, level: "use", forApp: appItems.has(id) }, { type: "vault_item", id }).effect !== "allow")
          return refuse(cc, "permission.no_grant", "Vault access changed before this connector request.");
    };
    const rememberVaultItem = (id: string) => {
      usedVaultItems.add(id);
      if (openingApps > 0) appItems.add(id);
    };
    const execution = { ...ctx, rememberVaultItem, assertAuthorized };
    const cc: ConnectorsCtx = {
      trace: ctx.trace,
      emit: (n, s, p, o) => ctx.emit(n, s, p, o),
      call: (c, i) => ctx.call(c, i),
      // a live connector's requests go through the port (domains, and where each filled key may go). A request that carries a credential (a filled key, or a typed key in a header) never goes any other way:
      // with no port the server cannot check keys, so it is refused in words, and a connector that is not live may not send a Vault key. A request with no credential keeps the host's own guarded fetch.
      http: (url, init) => {
        const carries = usedVaultItems.size > 0 || carriesCredential(definition, init?.headers);
        if (!port) return carries ? refuse(cc, "permission.no_grant", NO_PORT) : ctx.http(url, init);
        if (definition && stored?.state === "live")
          return port.http({ ...execution, carriesCredential: carries }, definition.domains, url, init);
        if (usedVaultItems.size > 0)
          return refuse(
            cc,
            "permission.no_grant",
            "This connector is not live, so it cannot send a Vault key. Publish it first.",
          );
        return carries ? refuse(cc, "permission.no_grant", NO_PORT) : ctx.http(url, init);
      },
      ...(ctx.log ? { log: ctx.log } : {}),
      ...(ctx.schedule ? { schedule: (at, cap, input, opts) => ctx.schedule!(at, cap, input, opts) } : {}),
      ...((ctx.actingFor ?? ctx.principal?.id) ? { actor: ctx.actingFor ?? ctx.principal!.id } : {}),
      callerKind: ctx.principal?.kind,
      // who it really is, also when working for a person: a published version keeps it (an agent's publish is not the person's)
      ...(ctx.principal?.id ? { author: ctx.principal.id } : {}),
      trusted: isTrustedService(ctx.principal),
      canManageSpace: () =>
        ctx.authorize({ perm: "connectors.manage", level: "edit" }, { type: "space", id: ctx.space }).effect ===
        "allow",
      canViewSpace: () =>
        ctx.authorize({ perm: null, level: "view" }, { type: "space", id: ctx.space }).effect === "allow",
    };
    const bound = createConnectorsHandlers({
      ...handle.deps,
      writeFolder: (key, files) => writeConnectorFolder(cc, key, files),
      writeSource: (key, files, register) => writeSourceFolder(cc, key, files, register),
      // the editable source is read through the original caller's Files access, so what they may not open is never compiled
      loadFolderDef: async (key: string) => {
        const folder = handle.tx.get<{ folder_id: string }>(
          "SELECT folder_id FROM cn_source_folders WHERE key = ?",
          key,
        )?.folder_id;
        return folder ? (await readSource(cc, key, folder)).def : undefined;
      },
      assertCanPublish: (key: string) => {
        if (
          ctx.authorize({ perm: "connectors.manage", level: "edit" }, { type: "connector", id: key }).effect !== "allow"
        )
          refuse(
            cc,
            "permission.no_grant",
            "Your access to this connector changed while it was being tested. Nothing was published.",
          );
      },
      ...(port
        ? {
            publicBase: port.publicBase(),
            probe: async (_cc, req) => {
              // one read-only GET with the Vault handle as the key; the host fills it at the last moment and it is scrubbed from the answer
              const probeExec = {
                ...execution,
                assertAuthorized: () => {
                  for (const id of usedVaultItems)
                    if (ctx.authorize({ perm: null, level: "use" }, { type: "vault_item", id }).effect !== "allow")
                      return refuse(cc, "permission.no_grant", "Vault access changed before this request.");
                },
              };
              const fillField = (handle: string): Promise<string> =>
                port.fill(probeExec, { connector: "sync_spec", connectionId: "probe", slot: "probe", handle });
              // an app that issues its own OAuth client: the Vault item holds client_id, client_secret and refresh_token, and the read goes with the access token they are traded for
              const value = req.refreshFrom
                ? await accessToken(grantKey(handle.tx as object, req.handle), req.refreshFrom.tokenUrl, {
                    now: () => Date.now(),
                    fill: (field) => fillField(`${req.handle}.${field}`),
                    http: (url, init) => {
                      const eg = checkEgress(url, [req.domain, new URL(req.refreshFrom!.tokenUrl).hostname]);
                      if (!eg.ok) throw new Error(`Egress refused: ${eg.reason}.`);
                      return cc.http(eg.url.toString(), init);
                    },
                    saveRefresh: async (token) => {
                      const listed = (await cc.call("vault.items.list", { q: req.handle.replace(/^#/, "") })) as {
                        items: { id: string; handle: string }[];
                      };
                      const item = listed.items.find((i) => i.handle === req.handle);
                      if (!item) throw new Error("the Vault item was not found");
                      await cc.call("vault.item.rotate_field", { itemId: item.id, key: "refresh_token", value: token });
                    },
                  }).catch((e: unknown) =>
                    refuse(
                      cc,
                      e instanceof GrantError && e.kind === "refused" ? "provider.auth_failed" : "provider.unavailable",
                      e instanceof Error ? e.message : "The sign-in could not be renewed.",
                    ),
                  )
                : await fillField(req.handle);
              const headers: Record<string, string> = { Accept: "application/json", ...(req.headers ?? {}) };
              if (req.style === "bearer") headers["Authorization"] = `Bearer ${value}`;
              else if (req.style === "basic") headers["Authorization"] = `Basic ${value}`;
              else headers[req.header ?? "Authorization"] = `${req.prefix ?? ""}${value}`;
              const res = await port.http(probeExec, [req.domain], req.url, { method: "GET", headers });
              const text = scrubber([value]).text(await res.text());
              return { status: res.status, text, ...(res.link ? { link: res.link } : {}) };
            },
            recheckSecret: async (
              secretHandle: string,
              binding: { connector: string; connectionId: string; slot: string },
            ) => {
              const item = ITEM_OF.get(`${binding.connectionId}|${binding.slot}|${secretHandle}`);
              if (item === undefined) return false;
              // the same two checks every call makes: the connection (as the caller), and Use on the Vault item the key came from
              await ctx.call("connections.get", { connectionId: binding.connectionId });
              if (ctx.authorize({ perm: null, level: "use", forApp: true }, { type: "vault_item", id: item }).effect !== "allow")
                return refuse(cc, "permission.no_grant", "Vault access changed before this connector request.");
              usedVaultItems.add(item);
              appItems.add(item);
              usedBindings.set(`${binding.connectionId}:${binding.slot}`, { ...binding, handle: secretHandle });
              return true;
            },
            pace: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
            resolveSecret: async (
              secretHandle: string,
              binding?: { connector: string; connectionId: string; slot: string },
            ) => {
              if (!binding)
                return refuse(cc, "permission.no_grant", "Select an authorized connection before using a Vault item.");
              const selected = handle.tx.get<ConnectionDb>(
                "SELECT * FROM cn_connections WHERE connection_id = ?",
                binding.connectionId,
              );
              const row = selected
                ? handle.tx.get<{ def: string }>("SELECT def FROM cn_connectors WHERE key = ?", selected.connector)
                : undefined;
              const def = row ? (JSON.parse(row.def) as ConnectorDef) : undefined;
              if (
                !selected ||
                selected.connector !== binding.connector ||
                !def?.secrets.some((slot) => slot.name === binding.slot) ||
                (JSON.parse(selected.secrets) as Record<string, string>)[binding.slot] !== secretHandle ||
                (selected.owner_kind === "person" && selected.owner_id !== cc.actor)
              )
                return refuse(cc, "permission.no_grant", "That connection cannot use this Vault item.");
              await ctx.call("connections.get", { connectionId: selected.connection_id });
              usedBindings.set(`${binding.connectionId}:${binding.slot}`, { ...binding, handle: secretHandle });
              const before = new Set(usedVaultItems);
              openingApps += 1;
              const value = await port.fill(execution, { ...binding, handle: secretHandle }).finally(() => {
                openingApps -= 1;
              });
              const made = [...usedVaultItems].filter((id) => !before.has(id));
              if (made.length === 1) ITEM_OF.set(`${binding.connectionId}|${binding.slot}|${secretHandle}`, made[0]!);
              return value;
            },
          }
        : {}),
    });
    // a handler that throws something that is not one of the catalogue errors is a bug: say where, so it can be found (the caller only sees internal.unexpected)
    return (async () => {
      try {
        return await (bound[name] as (c: ConnectorsCtx, i: unknown) => Promise<unknown>)(cc, input);
      } catch (e) {
        if (!(e as { error?: unknown })?.error)
          cc.log?.error(`${name} threw`, {
            message: e instanceof Error ? e.message : String(e),
            stack: e instanceof Error ? String(e.stack).split("\n").slice(0, 6).join(" | ") : "",
          });
        throw e;
      }
    })();
  };
}

const NAMES = [
  "connectors.list",
  "connectors.get",
  "connectors.init",
  "connectors.define",
  "connectors.build",
  "connectors.test",
  "connectors.run",
  "connectors.read",
  "connectors.diff",
  "connectors.publish",
  "connectors.versions",
  "connectors.rollback",
  "connectors.export",
  "connectors.remove",
  "connectors.health",
  "connectors.for_service",
  "connectors.check_key",
  "connections.list",
  "connections.get",
  "connections.create",
  "connections.update",
  "connections.set_secret",
  "connections.pause",
  "connections.resume",
  "connections.reconnect",
  "connections.complete_auth",
  "connections.test",
  "connections.mark_working",
  "connections.approve_hosts",
  "connections.delete",
  "sync_types.list",
  "sync_types.get",
  "sync_types.discover",
  "sync_types.create",
  "sync_types.update",
  "sync_types.preview",
  "sync_types.pause",
  "sync_types.resume",
  "sync_types.log",
  "sync_types.schema_changes",
  "sync_types.review_schema",
  "sync_types.confirm_deletes",
  "sync_types.make_native",
  "sync_types.resolve_conflict",
  "sync_types.replay_conflict",
  "sync_types.undo_push",
  "connectors.sync_now",
  "connectors.outbox.list",
  "connectors.outbox.retry",
  "connectors.outbox.cancel",
  "connectors.push",
  "sync_specs.validate",
  "sync_specs.preview",
  "sync_specs.apply",
  "sync_specs.get",
  "sync_specs.backfill",
  "sync_specs.sample",
  "sync_specs.survey",
  "connectors.sync_run",
  "connectors.sync_poll",
  "sync_types.record_state",
  "sync_types.field_history",
  "sync_types.restore_field",
  "sync_types.status",
  "sync_specs.remove",
] as const satisfies readonly (keyof ConnectorsHandlers)[];

export const handlers = Object.fromEntries(NAMES.map((n) => [n, adapt(n)])) as Record<
  (typeof NAMES)[number],
  (ctx: HostCtx, input: never) => Promise<unknown>
>;
export { createConnectorsHandlers };
export { executeAction, runCases, diffDefs, noteSchemaChanges, syncRequest } from "./handlers/index.ts";

/**
 * POST /hooks/connectors/<token>: an app tells the Space something changed. The token in the address is the credential; it carries no data in, it only starts an incremental pass for every
 * type the connector syncs, so what the app says is always read back through the Vault key and the connector's own list, never trusted from the call.
 */
export async function acceptWebhook(
  tx: Tx,
  ctx: {
    origin: string;
    depth: number;
    trace: { traceId: string };
    call(cap: string, input: unknown): Promise<unknown>;
  },
  a: { kind?: string },
): Promise<unknown> {
  hostOnly(ctx, "connectors.accept_webhook");
  const hook = a.kind
    ? tx.get<{ connector: string }>("SELECT connector FROM cn_sync_hooks WHERE token = ?", a.kind)
    : undefined;
  if (!hook)
    throw fail("auth.bad_credentials", ctx.trace.traceId, { message: "That address is not one of this Space's." });
  const types = tx.all<{ sync_type_id: string }>(
    "SELECT sync_type_id FROM cn_synced_types WHERE connector = ? AND paused = 0",
    hook.connector,
  );
  // the call only leaves a mark: the next look (a few seconds) starts the pass as the person who set the sync up, since a pass run by the host itself would be held at the Gate
  tx.run("UPDATE cn_sync_hooks SET hit_at = ? WHERE token = ?", Date.now(), a.kind);
  return { accepted: true, types: types.length };
}

export const hostCalls = {
  "connectors.accept_webhook": (
    ctx: HostCtx & { origin: string; depth: number },
    a: { kind?: string; headers: Record<string, string | undefined>; body: string; url: string },
  ): Promise<unknown> => acceptWebhook(live(ctx as { db?: unknown }).tx, ctx, a),
};

/** The Vault item each connection slot's key came from, as the last fill said: what a kept key is checked against on every use. */
const ITEM_OF = new Map<string, string>();
export { dueSyncs, runCadence } from "./handlers/cadence.ts";

/**
 * Keeps synced types current without anyone pressing Resync (spec 2.10, 120 s / 900 s / 3600 s). Every 30 seconds the host asks which synced types have no poll coming and are due, and starts one
 * pass for each through connectors.sync_now; a pass plans the next poll itself. It never starts a pass on a connection that has one running, backs off after failures, and leaves paused or broken connections alone.
 */
export const periodic = {
  "connectors.cadence": {
    everyMs: 30_000,
    run: async (ctx: Pick<HostCtx, "call" | "log" | "schedule"> & { db?: unknown }): Promise<void> => {
      const h = live(ctx);
      await runCadence(
        {
          tx: h.tx,
          now: h.deps.now ?? Date.now,
          call: (cap, input) => ctx.call(cap, input),
          ...(ctx.schedule ? { schedule: (at, cap, input, opts) => ctx.schedule!(at, cap, input, opts) } : {}),
        },
        { warn: (msg, attrs) => ctx.log?.warn(msg, attrs) },
      );
    },
  },
};

export { SYNC_PASS_TOKEN, SEALED_HELD } from "./projections.ts";

/**
 * What the module reads from the event log (the host runs each after commit, at least once). A sync pass keeps the keys it read from the Vault for the pass (handlers/runtime.ts); a key that was
 * changed, moved, rotated, deleted or shared away, a grant that was revoked or changed, a person who was suspended or removed, or a connection that was paused, deleted or reconnected ends that
 * at once: the next request of the pass asks the Vault again, and the Vault says what it says now.
 */
export const consumers = {
  "connectors.forget_pass_keys": {
    on: [
      "vault.item_updated",
      "vault.item_moved",
      "vault.item_rotated",
      "vault.item_deleted",
      "vault.item_restored",
      "vault.folder_updated",
      "vault.folder_deleted",
      "vault.export_revoked",
      "grant.revoked",
      "grant.updated",
      "access.changed",
      "principal.suspended",
      "member.removed",
      "connection.paused",
      "connection.resumed",
      "connection.deleted",
      "connection.reconnected",
    ],
    // what a pass kept of the Vault's values, and every access token kept for an app that issues its own OAuth client: both end together. A refresh token waiting to be saved is not touched here; it is saved first on the next grant.
    run: (): void => {
      forgetAllKept();
      forgetAllHeld();
    },
  },
};
