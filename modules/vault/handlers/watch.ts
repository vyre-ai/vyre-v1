// vault.watch_run: the sandbox's sweep keeps the paid runs it is still asking after here, so a restart does not forget a run that is spending money (sandbox/src/egress-sweep.ts). One row per run: the provider's
// run id, the item and the key's handle (never a value), the chat, the start and the day it expires. System calls only.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isHostOwnService } from "../../../lib/trust.ts";
import {
  bad,
  denied,
  first,
  hostsOf,
  isId,
  liveItem,
  parseJson,
  rowsOf,
  shapeOf,
  statements,
  str,
} from "../projections.ts";
import type { VaultCtx } from "../projections.ts";

const sql = readFileSync(fileURLToPath(new URL("../migrations/0013_watched_runs.sql", import.meta.url)), "utf8");
const ready = new WeakSet<object>();

export function ensureTable(ctx: Pick<VaultCtx, "db">): void {
  if (ready.has(ctx.db)) return;
  try {
    ctx.db.all(`SELECT "id" FROM vault_watched_run WHERE "id" = ?`, "probe");
  } catch {
    for (const s of statements(sql)) ctx.db.run(s);
  }
  ready.add(ctx.db);
}

interface WatchInput {
  op: string;
  host?: string;
  runId?: string;
  itemId?: string;
  ref?: string;
  asker?: string;
  hosts?: string[];
  paths?: string[];
  methods?: string[];
  places?: string[];
  threadId?: string;
  turnId?: string;
  since?: number;
  expiresAt?: number;
}

const small = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const list = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.length <= 64 && v.every((x) => typeof x === "string" && x.length <= 300)
    ? (v as string[])
    : undefined;

/** The handle names this item (its own handle, with or without a field); an item in Mine is the asker's own. A Shared item's grant to the asker is checked by the host before it adds (host/src/seams/engine-session.ts), as the asker. */
function handleIsOf(ctx: VaultCtx, ref: string, itemId: string, asker: string): boolean {
  const m = /^#([A-Za-z0-9_]+)(?:\.[A-Za-z0-9_]+)?$/.exec(ref);
  if (!m) return false;
  try {
    const row = liveItem(ctx, itemId);
    if (str(row, "handle").replace(/^#/, "").toLowerCase() !== m[1]!.toLowerCase()) return false;
    return str(row, "scope") !== "mine" || str(row, "owner") === asker;
  } catch {
    return false;
  }
}

export async function watchRun(ctx: VaultCtx, input: WatchInput) {
  ensureTable(ctx);
  // the host's own service only: a call another capability made, even with a grant, may not add, list, drop or read rules (it would send a key it never held)
  if (!isHostOwnService(ctx.principal) || (ctx as { forwarded?: boolean }).forwarded === true)
    denied(ctx, "Only the sandbox's sweep keeps the runs it watches.");
  const item = input.itemId as string;
  if (input.op === "rules") {
    // what the item allows now, so a run watched for hours obeys an owner who narrowed it; a gone item has none
    if (!isId("vit", input.itemId)) bad(ctx, "Item id is not valid.");
    try {
      liveItem(ctx, item);
    } catch {
      return { ok: true };
    }
    return { ok: true, rules: { hosts: hostsOf(ctx, item), ...shapeOf(ctx, item) } };
  }
  if (input.op === "list") {
    const rows = rowsOf(ctx.db.all(`SELECT * FROM vault_watched_run`));
    return {
      ok: true,
      runs: rows.map((r) => ({
        host: String(r["host"]),
        runId: String(r["runId"]),
        itemId: String(r["itemId"]),
        ...(typeof r["ref"] === "string" ? { ref: r["ref"] } : {}),
        ...(typeof r["asker"] === "string" ? { asker: r["asker"] } : {}),
        ...parseJson<Record<string, unknown>>(r["spec"], {}),
        since: Number(r["since"]),
        expiresAt: Number(r["expiresAt"]),
      })),
    };
  }
  if (!/^[a-z0-9.-]{1,253}$/.test(input.host ?? "")) bad(ctx, "That is not a host name.");
  if (!/^[A-Za-z0-9]{1,64}$/.test(input.runId ?? "")) bad(ctx, "That is not a run id.");
  const id = `${input.host} ${input.runId}`;
  if (input.op === "done") {
    ctx.db.run(`DELETE FROM vault_watched_run WHERE "id" = ?`, id);
    return { ok: true };
  }
  if (input.op !== "add") bad(ctx, "That is not something the sweep does.");
  if (!isId("vit", input.itemId)) bad(ctx, "Item id is not valid.");
  if (!small(input.asker, 128)) bad(ctx, "Name who the run is for.");
  if (!small(input.ref, 512) || !handleIsOf(ctx, input.ref, item, input.asker as string))
    bad(ctx, "The key handle is not that item's, or it is not that person's.");
  if (!Number.isFinite(input.since) || !Number.isFinite(input.expiresAt)) bad(ctx, "The times are not valid.");
  const hosts = list(input.hosts);
  if (!hosts || hosts.length === 0) bad(ctx, "The hosts are not valid.");
  const spec = JSON.stringify({
    hosts,
    ...(list(input.paths) ? { paths: list(input.paths) } : {}),
    ...(list(input.methods) ? { methods: list(input.methods) } : {}),
    ...(list(input.places) ? { places: list(input.places) } : {}),
    ...(small(input.threadId, 128) ? { threadId: input.threadId } : {}),
    ...(small(input.turnId, 128) ? { turnId: input.turnId } : {}),
  });
  const had = first(ctx.db.all(`SELECT "id" FROM vault_watched_run WHERE "id" = ?`, id));
  if (!had)
    ctx.db.run(
      `INSERT INTO vault_watched_run ("id","host","runId","itemId","ref","asker","spec","since","expiresAt") VALUES (?,?,?,?,?,?,?,?,?)`,
      id,
      input.host,
      input.runId,
      input.itemId,
      small(input.ref, 512) ? input.ref : null,
      small(input.asker, 128) ? input.asker : null,
      spec,
      input.since,
      input.expiresAt,
    );
  return { ok: true };
}
