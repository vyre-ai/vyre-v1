// A database as a drive (DESIGN-AGENTS-2.0.md part 25): its tables sit inside and are read live. Who may open the drive's folder may read; a change needs Edit on it and asks first.
// The address comes from a Vault item, filled into the host's slot once by the admin who connects, then kept sealed; no caller ever gets it back.
import { ERROR_CODES, VyreErr, NEXT_LABEL } from "../../../packages/contracts/src/errors.ts";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import type { ErrorCode, VyreError } from "../../../packages/contracts/src/types.ts";
import { mintUuid } from "../../../lib/ids.ts";
import { dialled } from "../../../lib/pg-address.ts";
import type { PgAddress, PgConn } from "../../../lib/pg-client.ts";
import { databaseDrivers } from "./database-host.ts";
import { columnsOf, pageOf, tablesOf, updateRow } from "./database-sql.ts";
import type { Table } from "./database-sql.ts";

type Row = Record<string, unknown>;
const PAGE = 100;
const TABLES = 500;
const TIMEOUT_MS = 15_000;
const CELL = 2000;

const obj = (v: unknown): Row => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function refuse(ctx: Ctx, code: ErrorCode, message: string): never {
  const def = ERROR_CODES.find((e) => e.code === code) ?? ERROR_CODES.find((e) => e.code === "internal.unexpected");
  if (!def) throw new Error("error catalogue is empty");
  const error: VyreError = { code: def.code, message, retryable: def.retryable, traceId: ctx.trace.traceId, next: def.next.map((kind) => ({ kind, label: NEXT_LABEL[kind] })) };
  throw new VyreErr(error);
}

const may = (ctx: Ctx, level: "view" | "edit", folderId: string): boolean =>
  ctx.authorize?.({ perm: null, level }, { type: "folder", id: folderId }).effect === "allow";

function requireAdmin(ctx: Ctx): void {
  if (ctx.authorize?.({ perm: "access.manage", level: "manage" }, { type: "space", id: ctx.space }).effect !== "allow")
    refuse(ctx, "permission.no_grant", "Only an owner or admin can connect or remove a database.");
}

async function reachable(ctx: Ctx, address: PgAddress): Promise<PgAddress> {
  const to = await dialled(address);
  if (to === "unknown") refuse(ctx, "provider.network", "No computer answers to that database address.");
  if (to === "forbidden") refuse(ctx, "validation.bad_input", "A database on this server itself cannot be connected.");
  return to;
}

function host(ctx: Ctx) {
  return databaseDrivers() ?? refuse(ctx, "internal.unavailable", "Databases cannot be connected on this server.");
}

/** Open, do one thing, close. What the database said is passed on in its own short words; a connection failure never carries the address. */
async function withDb<T>(ctx: Ctx, address: PgAddress, readOnly: boolean, run: (db: PgConn) => Promise<T>): Promise<T> {
  const to = await reachable(ctx, address);
  let db: PgConn;
  try {
    db = await host(ctx).open(to, { readOnly, timeoutMs: TIMEOUT_MS });
  } catch (e) {
    // a code means the database itself spoke (a wrong password, no such database); without one nobody answered
    const spoke = e instanceof Error && "code" in e && Boolean(e.code);
    refuse(ctx, "provider.unavailable", `${spoke ? "The database refused the sign-in:" : "The database did not answer."} ${e instanceof Error ? e.message : ""}`.trim());
  }
  try {
    return await run(db);
  } catch (e) {
    if (e instanceof VyreErr) throw e;
    refuse(ctx, "provider.unavailable", `The database refused: ${e instanceof Error ? e.message : "no reason given"}`);
  } finally {
    db.close();
  }
}

interface Database {
  id: string;
  folderId: string;
  name: string;
  address: string;
}

const databases = (ctx: Ctx): Database[] =>
  (ctx.db.all("SELECT * FROM mounts_database WHERE deleted_at IS NULL ORDER BY name") as Row[]).map((r) => ({ id: str(r["id"]), folderId: str(r["folder_id"]), name: str(r["name"]), address: str(r["address"]) }));

/** A database goes where its folder goes: while the folder is in Trash, or gone, the database is not there either. */
async function folderLive(ctx: Ctx, folderId: string): Promise<boolean> {
  try {
    const folder = obj(obj(await ctx.call("files.folder.get", { folderId }))["folder"]);
    return folder["folderId"] !== undefined && folder["deletedAt"] === undefined;
  } catch (e) {
    if (e instanceof VyreErr) return false;
    throw e;
  }
}

/** A database the caller may not open is answered exactly as one that does not exist. */
async function find(ctx: Ctx, input: unknown, level: "view" | "edit"): Promise<Database> {
  const id = str(obj(input)["databaseId"]);
  const d = databases(ctx).find((x) => x.id === id);
  if (!d || !may(ctx, "view", d.folderId) || !(await folderLive(ctx, d.folderId))) refuse(ctx, "validation.not_found", "There is no such database.");
  if (level === "edit" && !may(ctx, "edit", d.folderId)) refuse(ctx, "permission.no_grant", "You can read this database but not change it.");
  return d;
}

const addressOf = (ctx: Ctx, d: Database): PgAddress => host(ctx).parse(new TextDecoder().decode(ctx.seal.unseal(JSON.parse(d.address))));

async function tableIn(ctx: Ctx, db: PgConn, input: unknown): Promise<Table> {
  const id = str(obj(input)["table"]);
  return (await tablesOf(db, TABLES)).find((t) => t.id === id) ?? refuse(ctx, "validation.not_found", "The database has no such table.");
}

export async function databaseAdd(ctx: Ctx, input: unknown): Promise<Row> {
  requireAdmin(ctx);
  const i = obj(input);
  const folderId = str(i["into"]);
  const name = str(i["name"]).trim();
  const item = str(i["vaultItem"]);
  if (!folderId || !name || !item) refuse(ctx, "validation.bad_input", "A folder, a name and the Vault item with the address are needed.");
  if (!may(ctx, "edit", folderId)) refuse(ctx, "permission.no_grant", "You cannot add to that folder.");
  if (!(await folderLive(ctx, folderId))) refuse(ctx, "validation.not_found", "There is no such folder.");
  const h = host(ctx);
  const ref = `db_${mintUuid(ctx.now())}`;
  await ctx.vault.fill(item, { kind: "database_address", ref });
  const url = h.takeAddress(ref);
  if (url === undefined) refuse(ctx, "internal.unavailable", "The Vault did not give the address.");
  let address: PgAddress;
  try {
    address = h.parse(url);
  } catch (e) {
    refuse(ctx, "validation.bad_input", e instanceof Error ? e.message : "That is not a database address.");
  }
  await withDb(ctx, address, true, (db) => tablesOf(db, 1)); // it is not added until it has answered
  const databaseId = `mdb_${mintUuid(ctx.now()).replaceAll("-", "")}`;
  const sealed = JSON.stringify(ctx.seal.seal(new TextEncoder().encode(url), `database:${databaseId}`));
  ctx.db.run("INSERT INTO mounts_database (id, folder_id, name, vault_item, address, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", databaseId, folderId, name, item, sealed, ctx.principal.id, ctx.now());
  return { databaseId };
}

export async function databaseList(ctx: Ctx): Promise<Row> {
  const seen: Row[] = [];
  for (const d of databases(ctx)) {
    if (may(ctx, "view", d.folderId) && (await folderLive(ctx, d.folderId))) seen.push({ databaseId: d.id, folderId: d.folderId, name: d.name });
  }
  return { databases: seen };
}

export async function databaseTables(ctx: Ctx, input: unknown): Promise<Row> {
  const d = await find(ctx, input, "view");
  return withDb(ctx, addressOf(ctx, d), true, async (db) => ({ name: d.name, tables: await tablesOf(db, TABLES) }));
}

export async function databaseRows(ctx: Ctx, input: unknown): Promise<Row> {
  const d = await find(ctx, input, "view");
  const offset = Math.max(0, Math.trunc(Number(obj(input)["offset"] ?? 0)) || 0);
  return withDb(ctx, addressOf(ctx, d), true, async (db) => {
    const t = await tableIn(ctx, db, input);
    const columns = await columnsOf(db, t);
    const page = await pageOf(db, t, columns, offset, PAGE);
    // a cell is outside text and can be any size; what is passed on is bounded
    const rows = page.rows.map((r) => r.map((v) => (v !== null && v.length > CELL ? `${v.slice(0, CELL)}...` : v)));
    return { columns, rows, more: page.more, canChange: may(ctx, "edit", d.folderId) && columns.some((c) => c.key) };
  });
}

export async function databaseChange(ctx: Ctx, input: unknown): Promise<Row> {
  const d = await find(ctx, input, "edit");
  const i = obj(input);
  return withDb(ctx, addressOf(ctx, d), false, async (db) => {
    const t = await tableIn(ctx, db, input);
    const columns = await columnsOf(db, t);
    const keys = columns.filter((c) => c.key).map((c) => c.name);
    const key = Object.entries(obj(i["key"]));
    const set = Object.entries(obj(i["set"]));
    if (keys.length === 0 || key.length !== keys.length || !key.every(([c, v]) => keys.includes(c) && typeof v === "string"))
      refuse(ctx, "validation.bad_input", "A row is changed by naming its whole key.");
    if (set.length === 0 || !set.every(([c, v]) => columns.some((x) => x.name === c) && (typeof v === "string" || v === null)))
      refuse(ctx, "validation.bad_input", "Name the columns to change and their new values.");
    await db.query("BEGIN", [], 0);
    const changed = await updateRow(db, t, key as [string, string][], set as [string, string | null][]);
    if (changed !== 1) {
      await db.query("ROLLBACK", [], 0);
      refuse(ctx, "validation.precondition_failed", changed === 0 ? "That row is not there any more. Nothing changed." : "That would change more than one row. Nothing changed.");
    }
    await db.query("COMMIT", [], 0);
    return { changed };
  });
}

export async function databaseRemove(ctx: Ctx, input: unknown): Promise<Row> {
  requireAdmin(ctx);
  // not through find: a database whose folder went to Trash can still be disconnected
  const d = databases(ctx).find((x) => x.id === str(obj(input)["databaseId"]));
  if (!d || !may(ctx, "view", d.folderId)) refuse(ctx, "validation.not_found", "There is no such database.");
  ctx.db.run("UPDATE mounts_database SET deleted_at = ?, address = '' WHERE id = ?", ctx.now(), d.id);
  return { removed: true };
}
