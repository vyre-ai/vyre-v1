// vault store helpers (spec 2.17, 3.8; ARCH 7.8): the context subset the handlers use, the schema apply, row readers and the shapes of item metadata, folders and history. No value passes through here:
// rows hold names, kinds and field keys; sealed values live in vault_secret and are opened only in handlers/crypto.ts.
import { agentStanding } from "../../lib/agent-asker.ts";
import { readFileSync } from "node:fs";
import { seesUse } from "./last-used.ts";
import { exactHost } from "../../sandbox/src/egress-secrets.ts";
import { fileURLToPath } from "node:url";
import { fail } from "../../host/src/routes/errors.ts";
import { mintUuid } from "../../lib/ids.ts";

/** The caller's own row: an agent's own standing counts for nobody and for no one it is acting for (lib/agent-asker.ts). */
export const ownRow = (
  ctx: { principal: { kind: string; id: string }; actingFor?: string | undefined },
  r: Record<string, unknown>,
): boolean => String(r["owner"] ?? "") === ctx.principal.id && agentStanding(ctx, () => false);
export interface VaultDb {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}

export type Level = "use" | "view" | "edit" | "manage";
export const LADDER: readonly Level[] = ["use", "view", "edit", "manage"];

/** The part of the host Ctx (packages/contracts/src/ctx.ts) the vault handlers use; the host Ctx satisfies it. */
export interface VaultCtx {
  depth?: number;
  /** the module whose capability made this call, set by the pipeline */
  callerModule?: string | undefined;
  space: string;
  principal: { kind: "person" | "agent" | "actor" | "service"; id: string };
  actingFor?: string;
  trace: { traceId: string; spanId?: string; parent?: string };
  now(): number;
  db: VaultDb;
  emit(
    name: string,
    subject: string,
    payload: unknown,
    opts?: { vis?: "space" | "participants" | "owner" | "private" },
  ): unknown;
  call(cap: string, input: unknown): Promise<unknown>;
  authorize(
    action: { perm: string | null; level: Level },
    resource: { type: string; id: string | null; parent?: string },
  ): { effect: "allow" | "deny" | "hold"; reason: string; decisionId: string };
  /** Is this principal in the group or role now (the host Ctx). Without it nobody counts as an admin. */
  inSeat?(seat: { kind: "group" | "role"; id: string }, id: string): boolean;
  log: {
    info(msg: string, attrs?: Record<string, unknown>): void;
    warn(msg: string, attrs?: Record<string, unknown>): void;
  };
}

export type Val = string | number | null;
export type Row = Record<string, Val>;
export type Json = Record<string, unknown>;

export const first = (rows: unknown[]): Row | null => {
  const row = rows[0];
  return row && typeof row === "object" ? (row as Row) : null;
};
export const rowsOf = (rows: unknown[]): Row[] => rows.filter((r): r is Row => !!r && typeof r === "object");
export const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (r: Row | null, k: string): string => (r && typeof r[k] === "string" ? (r[k] as string) : "");
export const strOrNull = (r: Row | null, k: string): string | null =>
  r && typeof r[k] === "string" && r[k] !== "" ? (r[k] as string) : null;
export const num = (r: Row | null, k: string): number => (r && typeof r[k] === "number" ? (r[k] as number) : 0);
export const numOrNull = (r: Row | null, k: string): number | null =>
  r && typeof r[k] === "number" ? (r[k] as number) : null;
export const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
export const codeOf = (err: unknown): string => (err as { error?: { code?: string } } | null)?.error?.code ?? "";

export function parseJson<T>(v: Val | undefined, fallback: T): T {
  if (typeof v !== "string" || v === "") return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

export const bad = (ctx: Pick<VaultCtx, "trace">, message: string): never => {
  throw fail("validation.bad_input", ctx.trace.traceId, { message });
};
export const refuse = (ctx: Pick<VaultCtx, "trace">, message: string): never => {
  throw fail("validation.precondition_failed", ctx.trace.traceId, { message });
};
export const missing = (ctx: Pick<VaultCtx, "trace">, message: string): never => {
  throw fail("validation.not_found", ctx.trace.traceId, { message });
};
export const denied = (ctx: Pick<VaultCtx, "trace">, message: string): never => {
  throw fail("permission.no_grant", ctx.trace.traceId, { message });
};

export const newId = (prefix: string, now: number): string => `${prefix}_${mintUuid(now).replaceAll("-", "")}`;
export const isId = (prefix: string, v: unknown): v is string =>
  typeof v === "string" && new RegExp(`^${prefix}_[a-z0-9]+$`).test(v);
export function keyOf(ctx: Pick<VaultCtx, "trace">, input: unknown): string {
  const k = obj(input).idempotencyKey;
  return typeof k === "string" && k !== "" ? k : bad(ctx, "An idempotency key is required.");
}

export function pageOf<T>(
  items: readonly T[],
  cursor: string | undefined,
  limit: number | undefined,
): { page: T[]; next?: string; total: number } {
  const start = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const size = limit ?? 100;
  return {
    page: items.slice(start, start + size),
    ...(start + size < items.length ? { next: String(start + size) } : {}),
    total: items.length,
  };
}
export function paging(
  ctx: Pick<VaultCtx, "trace">,
  o: Json,
): { cursor: string | undefined; limit: number | undefined } {
  const cursor = o["cursor"];
  const limit = o["limit"];
  if (cursor !== undefined && (typeof cursor !== "string" || !/^\d+$/.test(cursor)))
    bad(ctx, "The cursor is not valid.");
  if (limit !== undefined && (!isInt(limit) || limit < 1 || limit > 500)) bad(ctx, "The limit is 1 to 500.");
  return { cursor: cursor as string | undefined, limit: limit as number | undefined };
}

// ---- schema

const ready = new WeakSet<object>();
const migrationSql = readFileSync(fileURLToPath(new URL("./migrations/0001_vault.sql", import.meta.url)), "utf8");
const hostsSql = readFileSync(fileURLToPath(new URL("./migrations/0010_allowed_hosts.sql", import.meta.url)), "utf8");
const placesSql = readFileSync(fileURLToPath(new URL("./migrations/0012_allowed_places.sql", import.meta.url)), "utf8");
const shapeSql = readFileSync(fileURLToPath(new URL("./migrations/0011_allowed_shape.sql", import.meta.url)), "utf8");
const backingSql = readFileSync(
  fileURLToPath(new URL("./migrations/0009_backing_folders.sql", import.meta.url)),
  "utf8",
);

export function statements(sql: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i] ?? "";
    if (c === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (c === ";") {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function ensure(ctx: Pick<VaultCtx, "db">): void {
  if (ready.has(ctx.db)) return;
  try {
    ctx.db.all(`SELECT "id" FROM vault_history WHERE "id" = ?`, "probe");
  } catch {
    for (const statement of statements(migrationSql)) ctx.db.run(statement);
  }
  // folders the server keeps for stored sealed record values: the table is made once, and that one time the Sealed fields folder a Space already has is marked (a later folder of that name is a person's)
  try {
    ctx.db.all(`SELECT "folderId" FROM vault_backing_folder WHERE "folderId" = ?`, "probe");
  } catch {
    for (const statement of statements(backingSql)) ctx.db.run(statement);
    markBackingFolders(ctx);
  }
  try {
    ctx.db.all(`SELECT "itemId" FROM vault_item_hosts WHERE "itemId" = ?`, "probe");
  } catch {
    for (const statement of statements(hostsSql)) ctx.db.run(statement);
  }
  try {
    ctx.db.all(`SELECT "itemId" FROM vault_item_shape WHERE "itemId" = ?`, "probe");
  } catch {
    for (const statement of statements(shapeSql)) ctx.db.run(statement);
  }
  try {
    ctx.db.all(`SELECT "places" FROM vault_item_shape WHERE "itemId" = ?`, "probe");
  } catch {
    for (const statement of statements(placesSql)) ctx.db.run(statement);
  }
  ready.add(ctx.db);
}

/** The hosts an item's key may be sent to from a sandbox, as the person set them. Empty: none. */
export function hostsOf(ctx: Pick<VaultCtx, "db">, itemId: string): string[] {
  const r = first(ctx.db.all(`SELECT "hosts" FROM vault_item_hosts WHERE "itemId" = ?`, itemId));
  return r ? parseJson<string[]>(r["hosts"], []) : [];
}

/** Where within its allowed hosts an item's key may be used: path prefixes, methods and the places in a request it may stand in; empty means any path, any method, a header only. */
export interface Shape {
  paths: string[];
  methods: string[];
  places: string[];
}
export function shapeOf(ctx: Pick<VaultCtx, "db">, itemId: string): Shape {
  const r = first(ctx.db.all(`SELECT * FROM vault_item_shape WHERE "itemId" = ?`, itemId));
  return r
    ? {
        paths: parseJson<string[]>(r["paths"], []),
        methods: parseJson<string[]>(r["methods"], []),
        places: parseJson<string[]>(r["places"], []),
      }
    : { paths: [], methods: [], places: [] };
}
export function setShape(ctx: Pick<VaultCtx, "db">, itemId: string, s: Shape): void {
  ctx.db.run(`DELETE FROM vault_item_shape WHERE "itemId" = ?`, itemId);
  if (s.paths.length > 0 || s.methods.length > 0 || s.places.length > 0)
    ctx.db.run(
      `INSERT INTO vault_item_shape ("itemId", "paths", "methods", "places") VALUES (?, ?, ?, ?)`,
      itemId,
      JSON.stringify(s.paths),
      JSON.stringify(s.methods),
      JSON.stringify(s.places),
    );
}
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const PLACE = /^(query|json|form):[A-Za-z0-9_.-]{1,64}$/;
/** Path prefixes, methods and places a person typed: prefixes start with "/" and hold no query, dot segment, backslash or encoded slash; methods are the usual verbs; a place is query:name, json:name (dotted for nesting) or form:name. At most 20 each. */
export function cleanShape(
  paths: unknown,
  methods: unknown,
  places: unknown = [],
): { ok: true; shape: Shape } | { ok: false; why: string } {
  const ps = paths === undefined ? [] : paths;
  const ms = methods === undefined ? [] : methods;
  const ls = places === undefined ? [] : places;
  if (
    !Array.isArray(ps) ||
    !Array.isArray(ms) ||
    !Array.isArray(ls) ||
    ps.length > 20 ||
    ms.length > 20 ||
    ls.length > 20
  )
    return { ok: false, why: "Only for is a list of up to 20 paths, 20 methods and 20 places." };
  const outP: string[] = [];
  for (const p of ps) {
    const t = typeof p === "string" ? p.trim() : "";
    if (!/^\/[A-Za-z0-9._~\-\/]*$/.test(t) || t.includes("//") || t.split("/").some((x) => x === "." || x === ".."))
      return {
        ok: false,
        why: `${typeof p === "string" ? `"${p}"` : "That"} is not a path prefix. Start with / and use letters, digits and - . _ ~ / only, for example /v1/messages.`,
      };
    if (!outP.includes(t)) outP.push(t);
  }
  const outM: string[] = [];
  for (const m of ms) {
    const t = typeof m === "string" ? m.trim().toUpperCase() : "";
    if (!METHODS.includes(t))
      return {
        ok: false,
        why: `${typeof m === "string" ? `"${m}"` : "That"} is not a method. Use ${METHODS.join(", ")}.`,
      };
    if (!outM.includes(t)) outM.push(t);
  }
  const outL: string[] = [];
  for (const l of ls) {
    const t = typeof l === "string" ? l.trim() : "";
    if (!PLACE.test(t))
      return {
        ok: false,
        why: `${typeof l === "string" ? `"${l}"` : "That"} is not a place a key may stand in. Use query:name, json:name or form:name (a header needs no entry).`,
      };
    if (!outL.includes(t)) outL.push(t);
  }
  return { ok: true, shape: { paths: outP, methods: outM, places: outL } };
}
/** "POST /v1/messages" in plain words, for the item. */
export function onlyFor(s: Shape): string | undefined {
  if (s.paths.length === 0 && s.methods.length === 0 && s.places.length === 0) return undefined;
  const m = s.methods.length > 0 ? s.methods.join(" or ") : "any request";
  return s.paths.length > 0 ? `${m} ${s.paths.join(", ")}` : m;
}

/**
 * The first look at a list of allowed hosts a person typed: exact host names only (no wildcard of any kind), written in lower case and in ASCII (an international name in its punycode form), no address,
 * no port, no path, no trailing dot, not a bare public suffix such as github.io or co.uk, no repeats, at most 20. Returns the cleaned list, or a plain sentence that says what is wrong.
 */
export function cleanHosts(input: unknown): { ok: true; hosts: string[] } | { ok: false; why: string } {
  if (!Array.isArray(input)) return { ok: false, why: "Allowed hosts is a list of names such as api.example.com." };
  if (input.length > 20) return { ok: false, why: "A key can name up to 20 allowed hosts." };
  const out: string[] = [];
  for (const h of input) {
    const t = typeof h === "string" ? h.trim().toLowerCase() : "";
    if (!exactHost(t))
      return {
        ok: false,
        why: `${typeof h === "string" ? `"${h}"` : "That"} is not a host name a key can be sent to. Use one full name such as api.example.com: no wildcard, address, port, path or shared suffix, and an international name in its xn-- form.`,
      };
    if (!out.includes(t)) out.push(t);
  }
  return { ok: true, hosts: out };
}

/**
 * The Sealed fields folder a Space already has is marked as one the server keeps, run once when the marker table is made. Never by name alone: a person's own folder of that name holds their own
 * items. It is the sealing code's folder when it is shared, top level and every item in it is named as a sealed value is (type.field.rec_...), and it holds at least one.
 */
export function markBackingFolders(ctx: Pick<VaultCtx, "db">): void {
  for (const f of ctx.db.all(
    `SELECT * FROM vault_folder WHERE "name" = ? AND "scope" = ?`,
    "Sealed fields",
    "shared",
  )) {
    const row = f as Record<string, unknown>;
    if (typeof row["id"] !== "string" || (row["parentId"] !== null && row["parentId"] !== undefined)) continue;
    const items = ctx.db
      .all(`SELECT * FROM vault_meta WHERE "folderId" = ?`, row["id"])
      .filter((r) => (r as Record<string, unknown>)["deleted_at"] == null) as Record<string, unknown>[];
    if (
      items.length > 0 &&
      items.every((r) => /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.rec_[A-Za-z0-9_]+$/.test(String(r["name"])))
    )
      ctx.db.run(`INSERT OR IGNORE INTO vault_backing_folder ("folderId") VALUES (?)`, row["id"]);
  }
}

/** Is this folder one the server keeps for the values of sealed record fields? Its items are not people's items: no list, search, match or health check shows them. */
export function isBackingFolder(ctx: Pick<VaultCtx, "db">, folderId: unknown): boolean {
  if (typeof folderId !== "string" || folderId === "") return false;
  return ctx.db.all(`SELECT "folderId" FROM vault_backing_folder WHERE "folderId" = ?`, folderId).length > 0;
}

// ---- levels

/** The highest level the caller holds on a resource, or null. The vault ladder is use < view < edit < manage. */
export function levelOn(ctx: VaultCtx, type: "vault_item" | "vault_folder", id: string): Level | null {
  // from the top: the first level that is allowed is the highest one, the same answer as asking all four, in one call for a manager and four only for someone who holds nothing (r38: this ran for every item on every fill)
  for (let i = LADDER.length - 1; i >= 0; i--) {
    const level = LADDER[i]!;
    if (ctx.authorize({ perm: null, level }, { type, id }).effect === "allow") return level;
  }
  return null;
}
export const atLeast = (have: Level | null, need: Level): boolean =>
  have !== null && LADDER.indexOf(have) >= LADDER.indexOf(need);

// ---- shapes

export function handleOf(name: string): string {
  const base = name
    .trim()
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `#${base || "item"}`;
}

export function metaOut(ctx: VaultCtx, r: Row): Json {
  const x = first(ctx.db.all(`SELECT * FROM vault_item_x WHERE "itemId" = ?`, str(r, "id")));
  const level = ownRow(ctx, r) ? "manage" : (levelOn(ctx, "vault_item", str(r, "id")) ?? "use");
  const out: Json = {
    id: str(r, "id"),
    name: str(r, "name"),
    kind: str(r, "kind"),
    folderId: str(r, "folderId"),
    owner: str(r, "owner"),
    scope: str(r, "scope"),
    fieldKeys: parseJson<string[]>(r["fieldKeys"], []),
    handle: str(r, "handle"),
    spaceOnly: num(r, "spaceOnly") === 1,
    injectIntoDeployments: num(r, "injectIntoDeployments") === 1,
    yourLevel: level,
    label: 0,
    createdAt: num(x, "createdAt"),
    updatedAt: num(r, "updatedAt"),
  };
  const hosts = hostsOf(ctx, str(r, "id"));
  if (hosts.length > 0) out["allowedHosts"] = hosts;
  const shape = shapeOf(ctx, str(r, "id"));
  if (shape.paths.length > 0) out["allowedPaths"] = shape.paths;
  if (shape.methods.length > 0) out["allowedMethods"] = shape.methods;
  if (shape.places.length > 0) out["allowedPlaces"] = shape.places;
  const only = onlyFor(shape);
  if (only !== undefined) out["onlyFor"] = only;
  if (numOrNull(r, "rotateEveryDays") !== null) out["rotateEveryDays"] = num(r, "rotateEveryDays");
  if (numOrNull(x, "lastRotatedAt") !== null) out["lastRotatedAt"] = num(x, "lastRotatedAt");
  // left out when the caller may not know; null when they may and it was never used
  if (seesUse(ctx, r)) out["lastUsedAt"] = numOrNull(r, "lastUsedAt");
  return out;
}

export function liveItem(ctx: VaultCtx, id: string): Row {
  const row = first(ctx.db.all(`SELECT * FROM vault_meta WHERE id = ?`, id));
  if (!row || (row["deleted_at"] !== null && row["deleted_at"] !== undefined))
    return missing(ctx, "That item is not in this Vault.");
  return row;
}

export function anyItem(ctx: VaultCtx, id: string): Row {
  return (
    first(ctx.db.all(`SELECT * FROM vault_meta WHERE id = ?`, id)) ?? missing(ctx, "That item is not in this Vault.")
  );
}

export function liveFolder(ctx: VaultCtx, id: string): Row {
  const row = first(ctx.db.all(`SELECT * FROM vault_folder WHERE id = ?`, id));
  if (!row || (row["deleted_at"] !== null && row["deleted_at"] !== undefined))
    return missing(ctx, "That folder is not in this Vault.");
  return row;
}

/** Columns the module writes about its own use of an item. They are not a change to the item, so they never move the version or updatedAt a caller compares with expectedUpdatedAt (F67). */
const BOOKKEEPING: ReadonlySet<string> = new Set(["lastUsedAt"]);

export function patchMeta(ctx: VaultCtx, id: string, fields: Record<string, Val>): void {
  const row = first(ctx.db.all(`SELECT * FROM vault_meta WHERE id = ?`, id));
  const keys = Object.keys(fields);
  if (keys.length > 0 && keys.every((k) => BOOKKEEPING.has(k))) {
    ctx.db.run(
      `UPDATE vault_meta SET ${keys.map((k) => `"${k}" = ?`).join(", ")} WHERE id = ?`,
      ...keys.map((k) => fields[k] ?? null),
      id,
    );
    return;
  }
  ctx.db.run(
    `UPDATE vault_meta SET ${[...keys, "version", "updated_at", "updatedAt"].map((k) => `"${k}" = ?`).join(", ")} WHERE id = ?`,
    ...keys.map((k) => fields[k] ?? null),
    num(row, "version") + 1,
    ctx.now(),
    ctx.now(),
    id,
  );
}

export type HistoryAction =
  | "created"
  | "used"
  | "revealed"
  | "edited"
  | "moved"
  | "rotated"
  | "shared"
  | "unshared"
  | "exported"
  | "deleted"
  | "restored";

/** One row of the item's history: who, what, which field names. Never a value. */
export function record(
  ctx: VaultCtx,
  itemId: string,
  action: HistoryAction,
  o: { field?: string; detail?: string } = {},
): void {
  ctx.db.run(
    `INSERT INTO vault_history ("id", "itemId", "at", "actor", "onBehalfOf", "action", "field", "via", "detail") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId("vhs", ctx.now()),
    itemId,
    ctx.now(),
    JSON.stringify({ kind: ctx.principal.kind, id: ctx.principal.id }),
    ctx.actingFor ? JSON.stringify({ kind: "person", id: ctx.actingFor }) : null,
    action,
    o.field ?? null,
    null,
    o.detail ?? null,
  );
}
