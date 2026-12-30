// A file remembers what its writer had read. An agent saves words in one chat, and another chat that read nothing shares the file: the question is still asked there.
import { withInside } from "../../../lib/page-files.ts";
import { peekReads } from "./answer-reads.ts";
import type { HeldRead } from "./answer-reads.ts";

interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): unknown;
}

/** These put words into a file or on it: what the agent writes, names it, or writes beside it. A new action on files is decided here or in NO_WORDS (test/file-writes-decided.test.ts). */
export const WRITES: ReadonlySet<string> = new Set([
  "files.create", "files.create_many", "files.write", "files.save", "files.rename", "files.comments.add", "files.marks.add", "files.marks.place", "files.markup.save",
  "documents.fill", "documents.make", "documents.make_pdf",
  "sheets.create", "sheets.append_rows", "sheets.update_row", "sheets.upsert_row", "sheets.add_sheet",
  "mounts.doc_replace_text", "mounts.doc_insert_text", "mounts.sheet_write", "mounts.sheet_append",
  "mail.attachment.save", "email_builder.create",
]);
/** These change no words in a file: they move, remove, mark as seen or set something. */
export const NO_WORDS: ReadonlySet<string> = new Set([
  "files.upload_url", "files.upload_drop", "files.star", "files.move", "files.delete", "files.restore", "files.purge", "files.folder.purge", "files.trash.empty", "files.versions_purge", "files.restore_version", "files.name_version",
  "files.share", "files.revoke_external", "files.comments.resolve", "files.comments.delete", "files.marks.remove", "files.review", "files.agent_access.set", "files.redact.request", "files.redact.later",
  "files.folder.create", "files.folder.rename", "files.folder.move", "files.folder.delete", "files.folder.restore", "files.folder.settings",
  "documents.mark_template", "sheets.delete_row", "mounts.add", "mounts.update", "mounts.resolve", "mounts.open", "mounts.restore",
  "mounts.remove", "mounts.sync_now", "mounts.company_drive", "mounts.account_pause", "mounts.pause", "mounts.resume", "mounts.local_report", "mounts.nudge", "mounts.database_add", "mounts.database_remove",
  // No file: one row in a database outside Vyre, which a person is asked about as it is sent out.
  "mounts.database_change",
]);
/** The new file is made from the one this field names, also when a person makes it. */
export const MADE_FROM: ReadonlyMap<string, string> = new Map([["files.copy", "fileId"], ["documents.fill", "templateFileId"], ["documents.make_pdf", "fileId"]]);

const FILE = /^fil_[a-z0-9]+$/;
const filesIn = (v: unknown, out: Set<string>): Set<string> => {
  if (typeof v === "string") {
    if (FILE.test(v)) out.add(v);
  } else if (typeof v === "object" && v !== null) Object.values(v).forEach((x) => filesIn(x, out));
  return out;
};

export interface Writer {
  agent: string;
  asker: string;
  places: readonly string[];
}

/** After a call that worked. `by`: the agent behind it, undefined when a person did it themselves. */
export function noteFileWrite(db: Db, cap: string, input: unknown, answer: unknown, by: Writer | undefined): void {
  const field = MADE_FROM.get(cap);
  if (field === undefined && !WRITES.has(cap)) return;
  const i = (input ?? {}) as Record<string, unknown>;
  const from = field === undefined ? undefined : i[field];
  const made = filesIn(answer, new Set());
  if (field === undefined) filesIn(i["fileId"], made);
  const keep = (file: string, type: string, id: string): void => void db.run("INSERT OR IGNORE INTO host_file_read (file_id, resource_type, resource_id) VALUES (?, ?, ?)", file, type, id);
  const reads = by === undefined ? [] : by.places.flatMap((place) => peekReads(place, by.agent, by.asker));
  for (const file of made) {
    if (typeof from === "string") db.run("INSERT OR IGNORE INTO host_file_read (file_id, resource_type, resource_id) SELECT ?, resource_type, resource_id FROM host_file_read WHERE file_id = ?", file, from);
    for (const r of reads) keep(file, r.type, r.id ?? "");
  }
}

/** What the writers of these files, and of all that is in these folders, had read. The one who asks now may not be the one it was read for, so theirs is checked too. */
export function readsOfFiles(db: Db, ids: readonly string[]): HeldRead[] {
  if (ids.length === 0) return [];
  const all = withInside(db as Parameters<typeof withInside>[0], ids).filter((i) => i.startsWith("fil_"));
  if (all.length === 0) return [];
  const rows = db.all("SELECT DISTINCT resource_type AS type, resource_id AS id FROM host_file_read WHERE file_id IN (SELECT value FROM json_each(?))", JSON.stringify(all)) as { type: string; id: string }[];
  return rows.map((r) => ({ type: r.type, id: r.id === "" ? null : r.id, others: true }));
}
