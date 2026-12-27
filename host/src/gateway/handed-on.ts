// What a call hands on that does not stand in its own words: a file that is copied, moved, shared, attached or turned into another. The facts from memory are held against what is in it (modules/memory/handed-words.ts).
import { withInside } from "../../../lib/page-files.ts";
import { MOVES, putsLive } from "./gives-access.ts";

/** `fresh`: a new file is made of what they say now, so their older versions and comments stay behind. `files`: look inside these files and folders. `unread`: something is handed on that nobody can look into, so every fact counts as standing in it. */
export interface HandedOn {
  files: readonly string[];
  unread: boolean;
  fresh?: boolean;
}

/** The new thing is made from the file this field names. */
const MADE_FROM: ReadonlyMap<string, string> = new Map([["documents.fill", "templateFileId"], ["documents.make_pdf", "fileId"], ["sites.artifact_publish", "fileId"]]);
/** Files that go along with the words. */
const ALONG = ["attachments", "files", "fileIds"];
/** They go along with a task. On other actions this field names the file that is changed, which its readers have already. */
const LINKS = new Map([["tasks.links.add", "fileId"]]);
/** More files than this are not looked into, and more older versions than that. */
const MOST = 20;
const MOST_OLD = 100;
const FILE = /^(fil|fld)_[a-z0-9]+$/;

type Obj = Record<string, unknown>;
const rec = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const isFile = (v: unknown): v is string => typeof v === "string" && FILE.test(v);
const filesIn = (v: unknown): string[] => (isFile(v) ? [v] : Array.isArray(v) ? v.flatMap(filesIn) : Object.values(rec(v)).filter(isFile));

/** `opens`: the call lets somebody in. A move or a copy is always looked into: who reads the new place is judged later. Undefined: nothing goes along with the words. */
export function handsOn(cap: string, input: unknown, opens: boolean): HandedOn | undefined {
  const i = rec(input);
  const files = new Set(ALONG.flatMap((f) => filesIn(i[f])));
  let unread = false;
  const from = MADE_FROM.get(cap) ?? LINKS.get(cap);
  if (from !== undefined && i[from] !== undefined) {
    if (isFile(i[from])) files.add(i[from]);
    else unread = true;
  } else if (cap === "sites.artifact_publish" && i["html"] === undefined && !isFile(i["folderId"])) unread = true; // a page out of the computer of the agent
  else if ((opens || MOVES.has(cap)) && !putsLive(cap, input)) {
    // folders.place names the thing it takes along, and in folderId the place it goes to
    const what = i["fileId"] ?? rec(i["resource"])["id"] ?? (MOVES.get(cap) === "folderId" ? undefined : i["folderId"]);
    if (isFile(what)) files.add(what);
    else unread = true;
  }
  if (cap === "sites.artifact_publish" && isFile(i["folderId"])) files.add(i["folderId"]);
  if (files.size > MOST) unread = true;
  return files.size > 0 || unread ? { files: unread ? [] : [...files], unread, ...(cap === "files.copy" ? { fresh: true } : {}) } : undefined;
}

/** One older version of a file. */
interface Old {
  file: string;
  version: string;
}

/**
 * What is in this file or folder, at any depth: the files, and the `names` and labels that go along.
 * `old` and `said` go along unless a new file is made: the older versions, and what was written on the files.
 * Null: it is not there, or it holds something that is no file, as a chat.
 */
export type Inside = (id: string, fresh?: boolean) => { files: string[]; names: string[]; old: Old[]; said: string[] } | null;

/** `others`: what is in that folder at any depth and is no file and no folder. */
export function insideOf(db: Parameters<typeof withInside>[0], others: (folderId: string) => readonly unknown[]): Inside {
  const rows = (sql: string, ids: readonly string[]): Obj[] => (ids.length === 0 ? [] : (db.all(sql.replace("(?)", `(${ids.map(() => "?").join(", ")})`), ...ids) as Obj[]));
  const texts = (found: Obj[]): string[] => found.flatMap((r) => Object.values(r).filter((v): v is string => typeof v === "string"));
  return (id, fresh = false) => {
    const all = withInside(db, [id]);
    const files = all.filter((i) => i.startsWith("fil_"));
    const folders = all.filter((i) => i.startsWith("fld_"));
    if (files.length > MOST || folders.length > MOST || (folders.length > 0 && others(id).length > 0)) return null;
    const names = [...texts(rows("SELECT name FROM files_file WHERE id IN (?)", files)), ...texts(rows("SELECT name FROM files_folder WHERE id IN (?)", folders))];
    if (names.length !== files.length + folders.length) return null;
    names.push(...texts(rows("SELECT text, label FROM files_mark WHERE target_id IN (?) AND removed_at IS NULL", all)));
    if (fresh) return { files, names, old: [], said: [] };
    // a change that waits for a yes, or had one, is kept sealed with its folder
    if (rows("SELECT id FROM files_changeset WHERE folder_id IN (?) AND state != 'discarded'", folders).length > 0) return null;
    const versions = rows("SELECT v.id, v.file_id, v.blob, v.name, v.reason, f.blob AS now, b.size FROM files_file_version v JOIN files_file f ON f.id = v.file_id LEFT JOIN files_blob b ON b.id = v.blob WHERE v.file_id IN (?)", files);
    // the same content is read once, and an empty version says nothing
    const old = new Map(versions.filter((v) => v["blob"] !== v["now"] && v["size"] !== 0).map((v) => [`${String(v["file_id"])} ${String(v["blob"])}`, { file: String(v["file_id"]), version: String(v["id"]) }]));
    const said = [
      ...texts(versions.map((v) => ({ name: v["name"], reason: v["reason"] }))),
      ...texts(rows("SELECT text, anchor FROM files_comment WHERE file_id IN (?) AND deleted_at IS NULL", files)),
      ...texts(rows("SELECT strokes FROM files_markup WHERE file_id IN (?)", files)),
    ];
    return { files, names, old: [...old.values()], said };
  };
}

/** The text and the name of each of these files, and of all that is in these folders, with what hangs on them. One that can not be read whole makes all of it unread. */
export async function textsOf(on: HandedOn | undefined, inside: Inside, read: (fileId: string, versionId?: string) => Promise<unknown>): Promise<{ texts: string[]; unread: boolean }> {
  if (on === undefined || on.unread) return { texts: [], unread: on !== undefined };
  const all = on.files.map((id) => inside(id, on.fresh));
  const files = new Set(all.flatMap((a) => a?.files ?? []));
  const old = new Map(all.flatMap((a) => a?.old ?? []).map((o) => [o.version, o.file]));
  if (all.includes(null) || files.size > MOST || old.size > MOST_OLD) return { texts: [], unread: true };
  const texts = all.flatMap((a) => [...(a?.names ?? []), ...(a?.said ?? [])]);
  for (const [id, version] of [...[...files].map((f) => [f, undefined] as const), ...[...old].map(([v, f]) => [f, v] as const)]) {
    const got = rec(await read(id, version).catch(() => null)); // standard-ok: not read counts as holding every fact
    // a picture read as text is no text
    if (typeof got["text"] !== "string" || got["text"].trim() === "" || /[\u0000\ufffd]/.test(got["text"]) || got["truncated"] !== false) return { texts: [], unread: true };
    texts.push(got["text"]);
  }
  return { texts, unread: false };
}
