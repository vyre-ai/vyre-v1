// What a thing holds inside it can change while its own name and version stay the same: a file rewritten in a folder, a new version of an attachment, a rotated key in a vault folder.
// Each reader here answers null when it cannot tell, and stands.ts then sends nothing.
import { uploadFingerprint } from "../../lib/key-target.ts";
import type { SiteSource } from "../../lib/key-target.ts";
import type { GateCtx } from "./projections.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const caller = (ctx: GateCtx) => async (cap: string, input: unknown): Promise<unknown> => ctx.call?.(cap, input);

/** The content behind a thing already read: undefined when it holds nothing else, null when that cannot be read. */
export async function insideOf(ctx: GateCtx, kind: string, id: string, out: Obj): Promise<unknown> {
  if (kind === "folder") return uploadFingerprint({ folderId: id }, caller(ctx));
  if (kind !== "draft") return undefined;
  const versions: unknown[] = [];
  for (const a of rows(out["attachments"])) {
    if (!text(a["fileId"])) continue;
    const f = obj(obj(await ctx.call?.("files.get", { fileId: a["fileId"] }))["file"]);
    if (typeof f["version"] !== "number") return null;
    versions.push([a["fileId"], f["version"], f["name"] ?? null]);
  }
  return versions;
}

/** A record is read by type and id, and a held call carries only the id: the first type that has it. */
export async function recordOf(ctx: GateCtx, recordId: string): Promise<{ name: string; type: string; facts: unknown } | null> {
  const types = rows(obj(await ctx.call?.("schema.types.list", {}))["types"]);
  for (const t of types) {
    let record: Obj;
    try {
      record = obj(obj(await ctx.call?.("records.get", { type: t["key"], recordId }))["record"]);
    } catch {
      continue; // not of this type
    }
    if (typeof record["version"] !== "number") continue;
    const fields = obj(record["fields"]);
    return { name: text(fields["name"]) || text(fields["title"]), type: String(t["key"]), facts: [record["type"] ?? null, record["version"], record["deletedAt"] ?? null] };
  }
  return null;
}

/** A vault folder, as an export reads it: the keys in it. */
export async function vaultFolder(ctx: GateCtx, folderId: string): Promise<{ name: string; facts: unknown } | null> {
  const folder = rows(obj(await ctx.call?.("vault.folders.list", {}))["folders"]).find((f) => f["id"] === folderId);
  if (!folder) return null;
  const keys: string[] = [];
  let cursor = "";
  do {
    const page = obj(await ctx.call?.("vault.items.list", { folder: folderId, limit: 500, ...(cursor ? { cursor } : {}) }));
    if (!Array.isArray(page["items"])) return null;
    keys.push(...rows(page["items"]).map((i) => JSON.stringify([i["id"], i["name"], i["updatedAt"] ?? null, i["lastRotatedAt"] ?? null])));
    cursor = text(page["next"]);
  } while (cursor);
  return { name: text(folder["name"]), facts: keys.sort() };
}

/** These build the site source as it is at that moment. */
const BUILDS = new Set(["sites.deploy", "sites.ship"]);
/** These put what the site already serves in front of more people. */
const OPENS = new Set(["sites.publish", "sites.promote"]);

/**
 * The files a call to a site sends. A source named in the call, or for a build the one the site has. To publish or promote: the folder the site serves as it is, else what was built last.
 * Undefined when no uploaded files are involved (a git repo is pinned by its commit where the deploy is made), null when they cannot be read.
 */
export async function sourceSent(ctx: GateCtx, capName: string, all: Obj): Promise<unknown> {
  const siteId = text(all["siteId"]);
  let source = all["source"] ? (obj(all["source"]) as SiteSource) : null;
  if (!source && siteId && (BUILDS.has(capName) || OPENS.has(capName))) {
    let site: Obj;
    try {
      site = obj(obj(await ctx.call?.("sites.get", { siteId }))["site"]);
    } catch {
      return null;
    }
    const served = text(site["folderId"]);
    if (OPENS.has(capName) && !served) return [site["lastDeploy"] ?? null];
    source = served ? { folderId: served } : site["source"] ? (obj(site["source"]) as SiteSource) : null;
  }
  if (!source?.folderId && !source?.fileId) return undefined;
  return uploadFingerprint(source, caller(ctx));
}
