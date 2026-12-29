// What a page or a folder holds. A page is served from files the server writes for it, so the words are in those files, and each keeps the label of the page (kernel law 6).
// A folder is never labelled for what is in it: every chat that lists folders would then count as having read a stranger. It is looked into when somebody is about to open it to others.
import { fromOutside, madeAt } from "./text-from.ts";

interface Reads {
  all(sql: string, ...args: unknown[]): unknown[];
}
const CHUNK = 400;

function rows(db: Reads, ids: readonly string[], sql: (marks: string) => string, ...more: unknown[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    for (const r of db.all(sql(part.map(() => "?").join(", ")), ...part, ...more) as { id: string | null }[]) if (r.id !== null) out.push(r.id);
  }
  return out;
}
/** A Space without Files or Sites has no such table, and then nothing of that kind to look into. */
const has = (db: Reads, table: string): boolean => db.all("SELECT 1 FROM sqlite_master WHERE type = \x27table\x27 AND name = ?", table).length > 0;
const foldersOf = (db: Reads, pages: readonly string[]): string[] =>
  pages.length > 0 && has(db, "sites_site") ? rows(db, pages, (m) => `SELECT target_folder AS id FROM sites_site WHERE id IN (${m})`) : [];

/** The files written for these pages since `at`, and the folder when it was made then: it is named after the page. */
export function writtenBehind(db: Reads, pages: readonly string[], at: number): string[] {
  const folders = foldersOf(db, pages);
  if (folders.length === 0 || !has(db, "files_file")) return [];
  return [...folders.filter((f) => (madeAt(f) ?? -1) >= at), ...rows(db, folders, (m) => `SELECT id FROM files_file WHERE folder_id IN (${m}) AND updated_at >= ?`, at)];
}

export interface AlsoShown {
  pages: { id: string; owner: string; access: string }[];
  files: string[];
}
/** The pages made from this folder or from one above it. Unreadable throws. */
function pagesOver(db: Reads, folderId: string): AlsoShown["pages"] {
  const up = `WITH RECURSIVE t (id) AS (SELECT ? UNION SELECT f.parent_id FROM files_folder f JOIN t ON f.id = t.id WHERE f.parent_id IS NOT NULL)`;
  return db.all(`${up} SELECT id, owner, access FROM sites_site WHERE deleted_at IS NULL AND target_folder IN (SELECT id FROM t)`, folderId) as AlsoShown["pages"];
}
/** The folders this file or folder is in, itself among them when it is a folder. None for anything else. Unreadable throws. */
export function foldersOver(db: Reads, id: string): string[] {
  if (!has(db, "files_folder")) return [];
  const folder = id.startsWith("fil_") ? rows(db, [id], (m) => `SELECT folder_id AS id FROM files_file WHERE id IN (${m})`)[0] : id;
  if (folder === undefined) return [];
  return (db.all(`WITH RECURSIVE t (id) AS (SELECT ? UNION SELECT f.parent_id FROM files_folder f JOIN t ON f.id = t.id WHERE f.parent_id IS NOT NULL) SELECT id FROM t`, folder) as { id: string }[]).map((r) => r.id);
}
/** Every page that shows what is in this folder, or this file. A Space without Files or Sites has none; any other thing that cannot be read throws. */
export function pagesShowing(db: Reads, id: string): AlsoShown["pages"] {
  if (!has(db, "sites_site") || !has(db, "files_folder")) return [];
  const folder = id.startsWith("fil_") ? rows(db, [id], (m) => `SELECT folder_id AS id FROM files_file WHERE id IN (${m})`)[0] : id;
  return folder === undefined ? [] : pagesOver(db, folder);
}
/** Where else words written into this folder show up: every page on it or on a folder above it, also one the asker can not list, and the files in it that were shared on their own. Unreadable throws. */
export function alsoShown(db: Reads, folderId: string): AlsoShown {
  const pages = pagesOver(db, folderId);
  const files = db.all(
    `SELECT DISTINCT f.id FROM files_file f JOIN access_grants g ON g."resourceId" = f.id AND g."resourceType" = 'file' AND g.deleted_at IS NULL WHERE f.folder_id = ?`,
    folderId,
  ) as { id: string }[];
  return { pages, files: files.map((f) => f.id) };
}

/** Is this page, or this folder behind one, closed to everybody but `person`? `shut`: may nobody else (a person or an agent) open this? A folder is closed only when every page over it is and no file under it has a link that opens. A file shared on its own, or anything not known, is not closed. */
export function closedBut(db: Reads, id: string, person: string, shut: (type: "site" | "folder", id: string) => boolean): boolean {
  const mine = (page: { id: string; owner: string; access: string }): boolean =>
    page.access === "private" && (page.owner === person || !page.owner.startsWith("usr_")) && shut("site", page.id);
  if (id.startsWith("fil_")) return false;
  if (!id.startsWith("fld_")) {
    const page = db.all("SELECT id, owner, access FROM sites_site WHERE id = ?", id)[0] as { id: string; owner: string; access: string } | undefined;
    return page !== undefined && mine(page);
  }
  if (!shut("folder", id) || !pagesShowing(db, id).every(mine)) return false;
  if (!has(db, "files_external_link") || !has(db, "files_file")) return true;
  const linked = db.all(
    `WITH RECURSIVE t (id) AS (SELECT ? UNION SELECT c.id FROM files_folder c JOIN t ON c.parent_id = t.id)
     SELECT 1 AS x FROM files_external_link l JOIN files_file f ON f.id = l.file_id WHERE l.revoked_at IS NULL AND f.folder_id IN (SELECT id FROM t)`,
    id,
  );
  return linked.length === 0;
}

/** What publishing a page writes to: the page, which the call may name by its title alone, and when it brings words the folder behind it with the files shared on their own. A new page is none. Null when it cannot be read. */
export function pageWritten(db: Reads, input: unknown, owners: readonly string[]): string[] | null {
  const i = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  try {
    if (!has(db, "sites_site")) return [];
    const named = typeof i["artifactId"] === "string";
    const title = typeof i["title"] === "string" ? i["title"].trim() : "";
    const pages = (
      named
        ? db.all("SELECT id, target_folder FROM sites_site WHERE id = ? AND deleted_at IS NULL", i["artifactId"])
        : db.all(`SELECT id, target_folder FROM sites_site WHERE kind = 'artifact' AND deleted_at IS NULL AND name = ? AND owner IN (${owners.map(() => "?").join(", ")})`, title, ...owners)
    ) as { id: string; target_folder: string | null }[];
    const brings = ["html", "fileId", "path"].some((k) => i[k] !== undefined);
    const folders = brings ? pages.flatMap((p) => (p.target_folder === null ? [] : [p.target_folder])) : [];
    return [...pages.map((p) => p.id), ...folders, ...folders.flatMap((f) => alsoShown(db, f).files)];
  } catch {
    return null; // standard-ok: not known counts as a place a guest reads
  }
}

/** Stored content has no label of its own: the files that hold it do, now or in an older version. */
export function holding(db: Reads, ids: readonly string[]): string[] {
  const stored = ids.filter((i) => i.startsWith("blb_"));
  if (stored.length === 0) return [];
  return [
    ...(has(db, "files_file") ? rows(db, stored, (m) => `SELECT id FROM files_file WHERE blob IN (${m})`) : []),
    ...(has(db, "files_file_version") ? rows(db, stored, (m) => `SELECT DISTINCT file_id AS id FROM files_file_version WHERE blob IN (${m})`) : []),
  ];
}

/** These things, and all that is in them: a page its folder, a folder every folder and file below it, stored content the files that hold it. */
export function withInside(db: Reads, ids: readonly string[]): string[] {
  const all = new Set([...ids, ...holding(db, ids)]);
  for (const f of foldersOf(db, ids.filter((i) => i.startsWith("sit_")))) all.add(f);
  const folders = [...all].filter((i) => i.startsWith("fld_"));
  if (folders.length === 0 || !has(db, "files_folder") || !has(db, "files_file")) return [...all];
  const below = rows(
    db,
    folders,
    (m) => `WITH RECURSIVE t (id) AS (SELECT id FROM files_folder WHERE id IN (${m}) UNION SELECT c.id FROM files_folder c JOIN t ON c.parent_id = t.id)
      SELECT id FROM t UNION SELECT f.id FROM files_file f JOIN t ON f.folder_id = t.id`,
  );
  for (const i of below) all.add(i);
  return [...all];
}

/** Would opening these up show somebody a stranger\x27s words? No answer counts as yes. */
export function showsOutside(db: Reads, ids: readonly string[]): boolean {
  try {
    return fromOutside(db, withInside(db, ids)).size > 0;
  } catch {
    return true; // standard-ok: a label that cannot be read holds the call
  }
}
