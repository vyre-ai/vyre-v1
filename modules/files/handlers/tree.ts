// files tree: folders, files, versions and the AES-GCM blob store (spec 2.16, 2.4, 3.5; ARCH 7.5).
// Plaintext is sealed with ctx.seal (kernel AES-GCM under the Space key) and stored in files_blob.
// Entity rows live in files_file and files_file_version. Folders, recent, uploads and trash live in migrations/0001_files_tree.sql.
// @reads ../migrations/0001_files_tree.sql
// Agent and UI writes both commit a version here. Changeset staging on Approve is a later packet.

import { ARTIFACT_FOLDER } from "../../../lib/artifact-folder.ts";
import { keepsInAgentFolder, hiddenVersions, keepsOldPages } from "./agent-home-move.ts";
import { isPolicyFile, isSettingsWriter } from "../../../lib/policy-files.ts";
import { ERROR_CODES, VyreErr, vyreErrorOf, NEXT_LABEL } from "../../../packages/contracts/src/errors.ts";
import type { Ctx, Sealed } from "../../../packages/contracts/src/ctx.ts";
import type { ErrorCode, VyreError } from "../../../packages/contracts/src/types.ts";
import { mintUuid } from "../../../lib/ids.ts";
import { heldAmong, onHold, refuseHeld } from "../../../packages/contracts/src/legal-hold.ts";
import type { HoldItem } from "../../../packages/contracts/src/legal-hold.ts";
import { fileHoldItem, folderHoldItems, staysInHeldFolder } from "./holds.ts";
import { isHostOwnService, isTrustedService } from "../../../lib/trust.ts";
import { DIRECT_BYTES, PENDING_BIG_BYTES, PART_BYTES, STREAM_BYTES, UPLOAD_BYTES } from "../../../lib/file-limits.ts";
import { DEFAULT_LENGTH, findInPieces, findText, sliceText } from "./read-big.ts";
import { dropBlob, isParted, putPart, readParts, refuseParted } from "./blob-parts.ts";
import { boundedScope } from "../../../kernel/src/seal/scope.ts";
import { dropRecent, touchRecent } from "../projections.ts";
import { sharedCount } from "./lists.ts";
import { setFolderLabel } from "./host.ts";
import { rawDbOf } from "../../../host/src/ctx/db.ts";

export const TRASH_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_INLINE = DIRECT_BYTES;
export const MAX_UPLOAD = UPLOAD_BYTES;
/** What a refused direct write says: the limit, and what to do (an agent that was only told "over the size limit" did not know how large was too large or what to try). */
export const TOO_LARGE_WORDS = `This file is over the ${MAX_INLINE / 1024} KB limit for a direct write. Split the content into smaller files, each under ${MAX_INLINE / 1024} KB.`;
/** The most a direct write may carry. The document fill is a server-side maker of whole files (a template with a letterhead picture is over the direct-write limit), so the call it makes
 * (the pipeline names the calling capability in ctx.callerCap; a caller cannot set it) is held to the upload limit, the same one files.upload_url holds. */
/** What a refused write says for the limit that applied to it: the direct-write words, or (for a file the server makes) the upload limit and what to do. */
export function tooLargeWords(ctx: Pick<Ctx, "callerCap">): string {
  return inlineLimit(ctx) === MAX_UPLOAD ? overUploadWords(ctx) : TOO_LARGE_WORDS;
}
/** What a file over the upload limit says: the limit and to make it smaller; the advice about rows and columns only for an export of records, where it is what a person can do. */
export function overUploadWords(ctx: Pick<Ctx, "callerCap">): string {
  return `This file is over the ${MAX_UPLOAD / 1024 / 1024} MB limit. Make it smaller${ctx.callerCap === "records.export" ? ": fewer rows or fewer columns" : ""}.`;
}
export function inlineLimit(ctx: Pick<Ctx, "callerCap">): number {
  return ctx.callerCap !== undefined && SERVER_MAKERS.has(ctx.callerCap) ? MAX_UPLOAD : MAX_INLINE;
}
/** The capabilities that make whole files on the server: a document fill, and the signed PDF of an envelope (the sent document plus stamps and an audit page is rarely under 256 KB). */
const SERVER_MAKERS = new Set([
  "documents.fill",
  // an export of records (tens of thousands of rows is a few MB of csv): the file is made on the server, so it is held to the upload limit, not the direct-write one
  "records.export",
  "esign.signer_act",
  "esign.fetch_signed",
  "esign.hook",
  "esign.refresh",
]);
const UPLOAD_MS = 15 * 60 * 1000;
const PAGE_DEFAULT = 100;
/** A deep list reads at most this many files, newest first, before access and paging. */
const DEEP_MAX = 2000;

export const TREE_ROOTS: { key: string; title: string; kind: "folder" | "virtual" }[] = [
  { key: "personal", title: "Personal", kind: "folder" },
  { key: "agents", title: "Agents", kind: "folder" },
  { key: "projects", title: "Projects", kind: "folder" },
  { key: "people", title: "People", kind: "folder" },
  { key: "channels", title: "Channels", kind: "folder" },
  { key: "shared_knowledge", title: "Shared knowledge", kind: "folder" },
  { key: "agent_template", title: "Agent template", kind: "folder" },
  { key: "deployments", title: "Deployments", kind: "folder" },
  { key: "github", title: "GitHub", kind: "folder" },
  { key: "recent", title: "Recent", kind: "virtual" },
  { key: "shared", title: "Shared with me", kind: "virtual" },
  { key: "trash", title: "Trash", kind: "virtual" },
  { key: "knowledge", title: "Knowledge", kind: "folder" },
];

export const KNOWLEDGE_CHILDREN: { key: string; title: string }[] = [
  { key: "memory", title: "Memory" },
  { key: "graph", title: "Graph" },
];

/** System folders inside Shared knowledge. Branding holds the Space's own pictures: the Space image Console uploads lands here. */
export const SHARED_KNOWLEDGE_CHILDREN: { key: string; title: string }[] = [{ key: "branding", title: "Branding" }];

export const KINDS = new Set([
  "text",
  "markdown",
  "document",
  "spreadsheet",
  "presentation",
  "pdf",
  "image",
  "video",
  "audio",
  "code",
  "archive",
  "google_native",
  "other",
]);

const LABEL_RANK: Record<string, number> = { public: 0, internal: 1, confidential: 2, restricted: 3 };

type Row = Record<string, unknown>;

export interface FileOut {
  fileId: string;
  folderId: string;
  name: string;
  kind: string;
  mime: string;
  size: number;
  version: number;
  label: number;
  ownerId: string;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
  thumb: boolean;
  holds: number;
  deletedAt?: number;
  source?: { mountId: string; provider: string };
  starred?: boolean;
  conflict?: boolean;
}

export interface FolderOut {
  /** When it went to Trash, on a folder in Trash. */
  deletedAt?: number;
  folderId: string;
  parentId?: string;
  name: string;
  path: string;
  fileCount: number;
  folderCount: number;
  scope: "personal" | "space";
  label: number;
  git: boolean;
  reviewChanges: boolean;
  source?: { mountId: string; provider: string };
  subject?: Subject;
  /** The latest change inside the folder, or its own time when it is empty. */
  updatedAt?: number;
  /** Who made the folder; left out for the Space's own folders. */
  createdBy?: string;
}

interface Subject {
  kind: "agent" | "project" | "space";
  id?: string;
}

type Content =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "base64"; base64: string }
  | { kind: "blob"; blobId: string };

export function fail(ctx: Ctx, code: ErrorCode, message?: string, details?: Record<string, unknown>): never {
  const def = ERROR_CODES.find((e) => e.code === code) ?? ERROR_CODES.find((e) => e.code === "internal.unexpected");
  if (!def) throw new Error("error catalogue is empty");
  const error: VyreError = {
    code: def.code,
    message: message ?? def.what,
    retryable: def.retryable,
    traceId: ctx.trace.traceId,
    next: def.next.map((kind) => ({ kind, label: NEXT_LABEL[kind] })),
  };
  if (details) error.details = details;
  throw new VyreErr(error);
}

export function num(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v !== "" && Number.isFinite(Number(v))) return Number(v);
  return 0;
}

export function isNull(v: unknown): boolean {
  return v === null || v === undefined;
}

function flag(v: unknown): boolean {
  return v === true || v === 1 || v === "1";
}

export function one(ctx: Ctx, sql: string, ...args: unknown[]): Row | undefined {
  const rows = ctx.db.all(sql, ...args) as Row[];
  return rows[0];
}

export function many(ctx: Ctx, sql: string, ...args: unknown[]): Row[] {
  return ctx.db.all(sql, ...args) as Row[];
}

export function rec(ctx: Ctx, input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) fail(ctx, "validation.bad_input", "The input is not valid.");
  return input as Record<string, unknown>;
}

export function optStr(ctx: Ctx, o: Record<string, unknown>, key: string): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") fail(ctx, "validation.bad_input", "The input is not valid.", { field: key });
  return v;
}

function reqStr(ctx: Ctx, o: Record<string, unknown>, key: string): string {
  const v = optStr(ctx, o, key);
  if (v === undefined || v.length === 0) fail(ctx, "validation.bad_input", "The input is not valid.", { field: key });
  return v;
}

function optBool(ctx: Ctx, o: Record<string, unknown>, key: string): boolean | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") fail(ctx, "validation.bad_input", "The input is not valid.", { field: key });
  return v;
}

export function optInt(ctx: Ctx, o: Record<string, unknown>, key: string): number | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v))
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: key });
  return v;
}

export function nid(ctx: Ctx, prefix: string): string {
  return `${prefix}_${mintUuid(ctx.now()).replaceAll("-", "")}`;
}

/** A free name beside a taken one: "plan.md" becomes "plan (2).md", then "plan (3).md". The name itself when it is free. */
export function freeName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 9 ? name.slice(dot) : "";
  const base = ext === "" ? name : name.slice(0, dot);
  for (let i = 2; i < 200; i++) {
    const n = `${base} (${i})${ext}`;
    if (!taken(n)) return n;
  }
  return name;
}

function cleanName(ctx: Ctx, name: string): string {
  const n = name.trim();
  if (
    !n ||
    n.length > 255 ||
    n === "." ||
    n === ".." ||
    n.includes("/") ||
    n.includes("\\") ||
    /[\u0000-\u001f]/.test(n)
  ) {
    fail(ctx, "validation.bad_input", "That name cannot be used for a file or folder.");
  }
  return n;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Native: built up as a string first, a big file held the whole server for half a minute. */
export function bytesToB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

function b64ToBytes(ctx: Ctx, value: string): Uint8Array {
  try {
    const bin = atob(value);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xff;
    return out;
  } catch {
    fail(ctx, "validation.bad_input", "The file bytes are not valid base64.");
  }
}

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}

function guessMime(name: string, asText: boolean): string {
  const ext = extOf(name);
  const known: Record<string, string> = {
    md: "text/markdown",
    markdown: "text/markdown",
    txt: "text/plain",
    json: "application/json",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    pdf: "application/pdf",
    csv: "text/csv",
    html: "text/html",
    js: "text/javascript",
    ts: "text/plain",
    py: "text/plain",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    // the older and OpenDocument formats: an empty placeholder of a mounted .doc is not a text file
    doc: "application/msword",
    xls: "application/vnd.ms-excel",
    ppt: "application/vnd.ms-powerpoint",
    rtf: "application/rtf",
    odt: "application/vnd.oasis.opendocument.text",
    ods: "application/vnd.oasis.opendocument.spreadsheet",
    odp: "application/vnd.oasis.opendocument.presentation",
    yml: "text/plain",
    yaml: "text/plain",
    toml: "text/plain",
    sql: "text/plain",
    sh: "text/plain",
    heic: "image/heic",
    bmp: "image/bmp",
    avif: "image/avif",
    tiff: "image/tiff",
  };
  if (known[ext]) return known[ext];
  return asText ? "text/plain" : "application/octet-stream";
}

function guessKind(name: string, mime: string): string {
  const ext = extOf(name);
  if (ext === "md" || ext === "markdown" || mime === "text/markdown") return "markdown";
  if (
    ["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "bmp", "avif", "tiff"].includes(ext) ||
    mime.startsWith("image/")
  )
    return "image";
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (["csv", "xlsx", "xls", "ods", "tsv"].includes(ext) || mime === "text/csv" || mime.includes("spreadsheet"))
    return "spreadsheet";
  if (["doc", "docx", "odt", "rtf"].includes(ext) || mime.includes("wordprocessingml") || mime === "application/msword")
    return "document";
  if (
    ["ppt", "pptx", "odp", "key"].includes(ext) ||
    mime.includes("presentationml") ||
    mime === "application/vnd.ms-powerpoint"
  )
    return "presentation";
  if (["mp4", "mov", "webm"].includes(ext) || mime.startsWith("video/")) return "video";
  if (["mp3", "wav", "ogg"].includes(ext) || mime.startsWith("audio/")) return "audio";
  if (["zip", "gz", "tgz"].includes(ext)) return "archive";
  if (
    [
      "js",
      "ts",
      "tsx",
      "jsx",
      "py",
      "go",
      "rs",
      "java",
      "rb",
      "c",
      "h",
      "cpp",
      "cs",
      "kt",
      "swift",
      "php",
      "sh",
      "sql",
      "css",
      "html",
      "yml",
      "yaml",
      "toml",
      "xml",
    ].includes(ext)
  )
    return "code";
  if (mime.startsWith("text/") || ext === "txt" || ext === "json") return "text";
  return "other";
}

// ---- Google-native files ----

const GOOGLE_NATIVE = "application/vnd.google-apps.";
const GOOGLE_APP: Record<string, string> = {
  document: "Google Docs",
  spreadsheet: "Google Sheets",
  presentation: "Google Slides",
  drawing: "Google Drawings",
  form: "Google Forms",
  site: "Google Sites",
  jam: "Jamboard",
  map: "Google My Maps",
  script: "Apps Script",
};

/** The Google app a native file opens in ("Google Docs"), from Google's own type. */
export function googleApp(mime: string): string {
  return mime.startsWith(GOOGLE_NATIVE)
    ? (GOOGLE_APP[mime.slice(GOOGLE_NATIVE.length)] ?? "Google Drive")
    : "Google Drive";
}

/** What Google type an export came from: a Doc is kept as Markdown (or plain text), a Sheet as CSV, Slides as PDF, a Drawing as PNG; older copies were Word, Excel or PDF. */
export function nativeOfExport(mime: string): string | undefined {
  const m = mime.toLowerCase();
  if (m === "text/markdown" || m === "text/plain" || m.includes("wordprocessingml")) return `${GOOGLE_NATIVE}document`;
  if (m === "text/csv" || m.includes("spreadsheetml")) return `${GOOGLE_NATIVE}spreadsheet`;
  if (m === "application/pdf" || m.includes("presentationml")) return `${GOOGLE_NATIVE}presentation`;
  if (m === "image/png") return `${GOOGLE_NATIVE}drawing`;
  return undefined;
}

/**
 * The type of what a file holds. A Google-native file keeps Google's type (a Doc is application/vnd.google-apps.document) and holds an export of it, whose type is the blob's own; every
 * other file is what its mime says. "" for a Google-native file with no export in Vyre (not opened yet, or a Form or a Site, which have none).
 */
export function contentMime(ctx: Ctx, file: Row, blobId: string = String(file.blob)): string {
  if (String(file.kind) !== "google_native") return String(file.mime);
  const b = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blobId);
  return b && num(b.size) > 0 && !isNull(b.mime) ? String(b.mime) : "";
}

/**
 * A Google Doc's Markdown as it reads: Drive puts every picture in the export as base64 at the end ("[image1]: <data:image/png;base64,...>"), which is noise to a person and a flood of
 * tokens to an agent. The pictures are named where they stood ("[image]") and their data is dropped.
 */
export function readableExport(text: string): string {
  return (
    text
      .replace(/^\[image\d+\]:\s*<?data:[^\n]*$/gm, "")
      .replace(/!\[([^\]]*)\]\[image\d+\]/g, (_m, alt: string) =>
        alt.trim() !== "" ? `[image: ${alt.trim()}]` : "[image]",
      )
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd() + "\n"
  );
}

function textLike(mime: string): boolean {
  return mime.startsWith("text/") || mime === "application/json" || mime === "text/javascript";
}

function parseContent(ctx: Ctx, value: unknown): Content {
  if (value === undefined || value === null) return { kind: "empty" };
  if (typeof value !== "object" || Array.isArray(value))
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "content" });
  const o = value as Record<string, unknown>;
  const present = (["text", "base64", "blobId"] as const).filter((k) => o[k] !== undefined && o[k] !== null);
  if (present.length > 1) fail(ctx, "validation.bad_input", "Send text, base64, or a blob id, one of them.");
  const key = present[0];
  if (!key) return { kind: "empty" };
  if (key === "text") {
    if (typeof o.text !== "string") fail(ctx, "validation.bad_input", "The input is not valid.", { field: "text" });
    return { kind: "text", text: o.text };
  }
  if (key === "base64") {
    if (typeof o.base64 !== "string") fail(ctx, "validation.bad_input", "The input is not valid.", { field: "base64" });
    return { kind: "base64", base64: o.base64 };
  }
  if (typeof o.blobId !== "string" || o.blobId.length === 0)
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "blobId" });
  return { kind: "blob", blobId: o.blobId };
}

export function mustFolder(ctx: Ctx, id: string): Row {
  const row = one(ctx, "SELECT * FROM files_folder WHERE id = ?", id);
  if (!row) noFolder(ctx, id);
  return row;
}
const noFolder = (ctx: Ctx, id: string): never =>
  fail(ctx, "validation.not_found", "That folder is not in this Space.", { folderId: id });

const str0 = (v: unknown): string => (typeof v === "string" ? v : "");

function liveFolder(ctx: Ctx, id: string): Row {
  const row = mustFolder(ctx, id);
  if (!isNull(row.deleted_at))
    fail(ctx, "validation.precondition_failed", "That folder is in Trash.", { folderId: id });
  return row;
}

/** Moving something into a folder asks for the right to put things in it, as making a new one there does. The pipeline only checks the thing that is moved. */
export function mayPutIn(ctx: Ctx, folderId: string): void {
  if (isTrustedService(ctx.principal)) return;
  if (typeof ctx.authorize !== "function" || ctx.authorize({ perm: "files.write", level: "edit" }, { type: "folder", id: folderId }).effect === "deny")
    fail(ctx, "permission.no_grant", "You cannot put things in that folder.", { folderId });
}

function mustFile(ctx: Ctx, id: string): Row {
  const row = one(ctx, "SELECT * FROM files_file WHERE id = ?", id);
  if (!row) fail(ctx, "validation.not_found", "That file is not in this Space.", { fileId: id });
  return row;
}

function liveFile(ctx: Ctx, id: string): Row {
  const row = mustFile(ctx, id);
  if (!isNull(row.deleted_at)) fail(ctx, "validation.precondition_failed", "That file is in Trash.", { fileId: id });
  return row;
}

/** True for a file that is in the Trash, and for an id that is no file. */
export function inTrash(ctx: Ctx, id: string): boolean {
  ensureReady(ctx);
  const row = one(ctx, "SELECT * FROM files_file WHERE id = ?", id);
  return !row || !isNull(row.deleted_at);
}

/**
 * A file whose content is read by its id (its name and size stay readable, as the Trash list shows them). Lists leave out what is in the Trash, so the id must not go round them: a trashed file (on its own, or with its folder) opens only for somebody who may edit it and
 * so can bring it back. Anyone else is answered as for an id that does not exist.
 * The server's own services still find it: they hold no grant on anyone's files, and they are what puts an agent's own file back and checks legal holds.
 */
export function openableFile(ctx: Ctx, id: string): Row {
  const row = mustFile(ctx, id);
  if (
    !isNull(row.deleted_at) &&
    !isTrustedService(ctx.principal) &&
    ctx.authorize({ perm: null, level: "edit" }, { type: "file", id }).effect !== "allow"
  )
    fail(ctx, "validation.not_found", "That file is not in this Space.", { fileId: id });
  return row;
}

function childCounts(ctx: Ctx, folderId: string): { fileCount: number; folderCount: number; latest: number } {
  const folders = many(ctx, "SELECT * FROM files_folder WHERE parent_id = ? AND deleted_at IS NULL", folderId).filter(
    (row) => canView(ctx, "folder", row),
  );
  const files = many(ctx, "SELECT * FROM files_file WHERE folder_id = ? AND deleted_at IS NULL", folderId).filter(
    (row) => canView(ctx, "file", row),
  );
  return {
    fileCount: files.length,
    folderCount: folders.length,
    latest: files.reduce((at, row) => Math.max(at, num(row.updated_at)), 0),
  };
}

export function canView(ctx: Ctx, type: "file" | "folder", row: Row): boolean {
  // a goal's folder follows the goal's project (host/src/daemon/goal-guard.ts)
  return ctx.goalShut?.(String(row.id)) !== true && ctx.authorize({ perm: null, level: "view" }, { type, id: String(row.id) }).effect === "allow";
}

export function fileOut(row: Row): FileOut {
  const out: FileOut = {
    fileId: String(row.id),
    folderId: String(row.folder_id),
    name: String(row.name),
    kind: String(row.kind),
    mime: String(row.mime),
    size: num(row.size),
    version: num(row.version),
    label: 0,
    ownerId: String(row.owner),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    updatedBy: String(row.updated_by),
    thumb: false,
    holds: 0,
  };
  if (!isNull(row.deleted_at)) out.deletedAt = num(row.deleted_at);
  if (!isNull(row.source_mount)) out.source = { mountId: String(row.source_mount), provider: "mount" };
  return out;
}

// ---- the caller's stars and the files with a collided staged change ----

interface FileFlags {
  starred: Set<string>;
  conflict: Set<string>;
}
const flagCache = new WeakMap<object, FileFlags>();

/** Stars are mine alone; a file is in conflict while an open (or sent back) changeset holds a staged change to it that no longer merges. Read once per call. */
function fileFlags(ctx: Ctx): FileFlags {
  const hit = flagCache.get(ctx);
  if (hit) return hit;
  const starred = new Set(
    many(ctx, "SELECT * FROM files_star WHERE person = ?", ctx.principal.id).map((r) => String(r.file_id)),
  );
  const live = new Set(
    [
      ...many(ctx, "SELECT * FROM files_changeset WHERE state = ?", "open"),
      ...many(ctx, "SELECT * FROM files_changeset WHERE state = ?", "changes_requested"),
    ].map((r) => String(r.id)),
  );
  const conflict = new Set<string>();
  if (live.size > 0)
    for (const e of many(ctx, "SELECT * FROM files_changeset_file WHERE conflict = ?", 1))
      if (live.has(String(e.changeset_id)) && !isNull(e.file_id)) conflict.add(String(e.file_id));
  const flags = { starred, conflict };
  flagCache.set(ctx, flags);
  return flags;
}

export function fileOutC(ctx: Ctx, row: Row): FileOut {
  const out = fileOut(row);
  out.label = labelOfFolder(ctx, String(row.folder_id));
  const flags = fileFlags(ctx);
  out.starred = flags.starred.has(out.fileId);
  out.conflict = flags.conflict.has(out.fileId);
  const source = sourceOfFolder(ctx, String(row.folder_id));
  if (source) out.source = source;
  return out;
}

// ---- how sensitive a folder is ----

const labelCache = new WeakMap<object, Map<string, number>>();

/**
 * The label a folder carries for what is in it: the highest of its own and every folder above it, so a file anywhere below a Restricted folder is Restricted (lane l-labelinherit; authorize
 * reads the same chain in the access snapshot). A file has no label of its own here: it reports this one. Read once per folder per call; `fresh` reads the rows again (a refusal decides on them).
 */
export function labelOfFolder(ctx: Ctx, folderId: string, opts: { fresh?: boolean } = {}): number {
  let cache = opts.fresh ? undefined : labelCache.get(ctx);
  if (!cache) {
    cache = new Map();
    if (!opts.fresh) labelCache.set(ctx, cache);
  }
  const seen: Row[] = [];
  let top = 0;
  let at: string | null = folderId;
  for (let hops = 0; at !== null && hops < 64; hops += 1) {
    const hit = cache.get(at);
    if (hit !== undefined) {
      top = hit;
      break;
    }
    const row: Row | undefined = one(ctx, "SELECT * FROM files_folder WHERE id = ?", at);
    if (!row) break;
    seen.push(row);
    at = isNull(row.parent_id) ? null : String(row.parent_id);
  }
  for (let i = seen.length - 1; i >= 0; i -= 1) {
    top = Math.max(top, Math.min(3, Math.max(0, num(seen[i]!.label))));
    cache.set(String(seen[i]!.id), top);
  }
  return top;
}

// ---- where a folder comes from ----

type Source = { mountId: string; provider: string };
const sourceCache = new WeakMap<object, Map<string, Source | null>>();

/**
 * The mount a folder is in: the nearest folder up the tree that the mounts module marked (files.folder.settings source), so a Drive folder, everything in it and a file moved into it
 * carry Google Drive, and a file moved out carries nothing. Read once per folder per call.
 */
export function sourceOfFolder(ctx: Ctx, folderId: string): Source | undefined {
  let cache = sourceCache.get(ctx);
  if (!cache) {
    cache = new Map();
    sourceCache.set(ctx, cache);
  }
  const seen: string[] = [];
  let found: Source | null = null;
  let at: string | null = folderId;
  for (let hops = 0; at !== null && hops < 64; hops += 1) {
    const hit = cache.get(at);
    if (hit !== undefined) {
      found = hit;
      break;
    }
    seen.push(at);
    const row: Row | undefined = one(ctx, "SELECT * FROM files_folder WHERE id = ?", at);
    if (!row) break;
    if (!isNull(row.source_mount) && !isNull(row.source_provider)) {
      found = { mountId: String(row.source_mount), provider: String(row.source_provider) };
      break;
    }
    at = isNull(row.parent_id) ? null : String(row.parent_id);
  }
  for (const id of seen) cache.set(id, found);
  return found ?? undefined;
}

async function filesStar(ctx: Ctx, input: unknown): Promise<{ file: FileOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = liveFile(ctx, reqStr(ctx, o, "fileId"));
  if (typeof o.starred !== "boolean")
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "starred" });
  const me = ctx.principal.id;
  const had = many(ctx, "SELECT * FROM files_star WHERE person = ? AND file_id = ?", me, String(file.id)).length > 0;
  if (o.starred && !had)
    ctx.db.run("INSERT INTO files_star (person, file_id, at) VALUES (?, ?, ?)", me, String(file.id), ctx.now());
  if (!o.starred && had) ctx.db.run("DELETE FROM files_star WHERE person = ? AND file_id = ?", me, String(file.id));
  if (o.starred !== had)
    ctx.emit(
      "file.starred",
      `file/${String(file.id)}`,
      { fileId: String(file.id), by: me, starred: o.starred },
      { vis: "owner" },
    );
  flagCache.delete(ctx);
  return { file: fileOutC(ctx, file) };
}

// ---- what a folder belongs to ----

const SUBJECT_KEY = /^(agent|project):(.+)$/;
const ROOT_SUBJECT: Record<string, "agent" | "project"> = { agents: "agent", projects: "project" };

/** A folder made for an agent or project carries its id in system_key (agent:<id>, project:<id>); folders below it, and the Agents and Projects roots, belong to the same kind. */
function subjectOf(ctx: Ctx, row: Row): Subject {
  let cur: Row | undefined = row;
  for (let hops = 0; cur && hops < 64; hops += 1) {
    const m = SUBJECT_KEY.exec(isNull(cur.system_key) ? "" : String(cur.system_key));
    if (m) return { kind: m[1] as "agent" | "project", id: m[2]! };
    const root = isNull(cur.root_key) ? undefined : ROOT_SUBJECT[String(cur.root_key)];
    if (root) return { kind: root };
    cur = isNull(cur.parent_id)
      ? undefined
      : one(ctx, "SELECT * FROM files_folder WHERE id = ?", String(cur.parent_id));
  }
  return { kind: "space" };
}

export function folderOut(ctx: Ctx, row: Row): FolderOut {
  const counts = childCounts(ctx, String(row.id));
  const out: FolderOut = {
    folderId: String(row.id),
    name: String(row.name),
    path: String(row.path),
    fileCount: counts.fileCount,
    folderCount: counts.folderCount,
    scope: String(row.scope) === "personal" ? "personal" : "space",
    label: Math.min(3, Math.max(0, num(row.label))),
    git: flag(row.git),
    reviewChanges: flag(row.review_changes),
  };
  if (!isNull(row.parent_id)) out.parentId = String(row.parent_id);
  // Modified: the latest change inside the folder (a file in it) or the folder's own when it holds nothing; Made by: the person or agent that made it (the Space's own folders have no maker)
  out.updatedAt = Math.max(num(row.updated_at), counts.latest);
  if (!isNull(row.owner) && !String(row.owner).startsWith("spc_")) out.createdBy = String(row.owner);
  out.subject = subjectOf(ctx, row);
  const source = sourceOfFolder(ctx, String(row.id));
  if (source) out.source = source;
  if (!isNull(row.deleted_at)) out.deletedAt = num(row.deleted_at);
  return out;
}

export function insertFolder(
  ctx: Ctx,
  fields: {
    id: string;
    parentId: string | null;
    name: string;
    path: string;
    scope: "personal" | "space";
    owner: string;
    label: number;
    git: number;
    review: number;
    rootKey: string | null;
    systemKey: string | null;
  },
): void {
  const now = ctx.now();
  ctx.db.run(
    "INSERT INTO files_folder (id, parent_id, name, path, scope, owner, label, git, review_changes, source_mount, source_provider, root_key, system_key, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    fields.id,
    fields.parentId,
    fields.name,
    fields.path,
    fields.scope,
    fields.owner,
    fields.label,
    fields.git,
    fields.review,
    null,
    null,
    fields.rootKey,
    fields.systemKey,
    now,
    now,
    null,
  );
}

function ensureSpaceRoots(ctx: Ctx): void {
  for (const root of TREE_ROOTS) {
    if (root.kind !== "folder" || root.key === "personal") continue;
    const existing = one(ctx, "SELECT * FROM files_folder WHERE root_key = ?", root.key);
    let row = existing;
    if (!row) {
      const id = nid(ctx, "fld");
      insertFolder(ctx, {
        id,
        parentId: null,
        name: root.title,
        path: root.title,
        scope: "space",
        owner: ctx.space,
        label: 0,
        git: 0,
        review: 0,
        rootKey: root.key,
        systemKey: null,
      });
      row = mustFolder(ctx, id);
    }
    const children =
      root.key === "knowledge" ? KNOWLEDGE_CHILDREN : root.key === "shared_knowledge" ? SHARED_KNOWLEDGE_CHILDREN : [];
    if (children.length === 0 || !row) continue;
    for (const child of children) {
      const have = one(ctx, "SELECT * FROM files_folder WHERE system_key = ?", child.key);
      if (have) continue;
      const id = nid(ctx, "fld");
      insertFolder(ctx, {
        id,
        parentId: String(row.id),
        name: child.title,
        path: `${String(row.path)}/${child.title}`,
        scope: "space",
        owner: ctx.space,
        label: 0,
        git: 0,
        review: 0,
        rootKey: null,
        systemKey: child.key,
      });
    }
  }
}

/** Whose Personal root a call means: an agent acting for a person means that person's, never an empty one of its own. */
export function personalHolder(ctx: Ctx): string {
  return ctx.principal.kind === "agent" && ctx.actingFor?.startsWith("usr_") ? ctx.actingFor : ctx.principal.id;
}

function ensurePersonal(ctx: Ctx): Row {
  return ensurePersonalOf(ctx, personalHolder(ctx));
}

/** A person's Personal root, made if they have none: at their first use of Files, and when they join (files.personal_on_join), so a member who joined by an invite is never without the folder their profile photo is kept in. */
export function ensurePersonalOf(ctx: Ctx, holder: string): Row {
  const key = `personal:${holder}`;
  const existing = one(ctx, "SELECT * FROM files_folder WHERE root_key = ?", key);
  if (existing) return existing;
  const id = nid(ctx, "fld");
  insertFolder(ctx, {
    id,
    parentId: null,
    name: "Personal",
    path: "Personal",
    scope: "personal",
    owner: holder,
    label: 0,
    git: 0,
    review: 0,
    rootKey: key,
    systemKey: null,
  });
  return mustFolder(ctx, id);
}

/**
 * The Space roots and the caller's Personal root, made once per database and person while the server runs: every files call asked for them (twice, through withRoots), which was a
 * seventh of a start. Keyed on the daemon database (rawDbOf), so two daemons in one process each make their own; a handle the host did not make (a test's own db) is its own key.
 * A root removed while the server runs (a restore replaces the files and restarts it) is made again at the next start.
 */
const ready = new WeakMap<object, Set<string>>();
export function ensureReady(ctx: Ctx): void {
  const key = rawDbOf(ctx.db) ?? (ctx.db as object);
  let done = ready.get(key);
  if (!done) {
    done = new Set();
    ready.set(key, done);
  }
  if (!done.has("")) {
    ensureSpaceRoots(ctx);
    done.add("");
  }
  const holder = personalHolder(ctx);
  if (!done.has(holder)) {
    ensurePersonal(ctx);
    done.add(holder);
  }
}

function isRoot(row: Row): boolean {
  return !isNull(row.root_key);
}

export function nameTaken(
  ctx: Ctx,
  parentId: string,
  name: string,
  except?: { kind: "file" | "folder"; id: string },
): boolean {
  const folders = many(
    ctx,
    "SELECT * FROM files_folder WHERE parent_id = ? AND name = ? AND deleted_at IS NULL",
    parentId,
    name,
  );
  const files = many(
    ctx,
    "SELECT * FROM files_file WHERE folder_id = ? AND name = ? AND deleted_at IS NULL",
    parentId,
    name,
  );
  for (const row of folders) {
    if (except?.kind === "folder" && String(row.id) === except.id) continue;
    return true;
  }
  for (const row of files) {
    if (except?.kind === "file" && String(row.id) === except.id) continue;
    return true;
  }
  return false;
}

function rewritePaths(ctx: Ctx, oldPath: string, newPath: string): void {
  const rows = many(ctx, "SELECT * FROM files_folder");
  const now = ctx.now();
  for (const row of rows) {
    const path = String(row.path);
    if (path === oldPath || !path.startsWith(`${oldPath}/`)) continue;
    const next = newPath + path.slice(oldPath.length);
    ctx.db.run("UPDATE files_folder SET path = ?, updated_at = ? WHERE id = ?", next, now, row.id);
  }
}

function scopeOf(row: Row): "personal" | "space" {
  return String(row.scope) === "personal" ? "personal" : "space";
}

function applyScope(ctx: Ctx, folder: Row, scope: "personal" | "space"): void {
  const path = String(folder.path);
  const now = ctx.now();
  const rows = many(ctx, "SELECT * FROM files_folder");
  for (const row of rows) {
    const p = String(row.path);
    if (String(row.id) !== String(folder.id) && p !== path && !p.startsWith(`${path}/`)) continue;
    if (scopeOf(row) === scope) continue;
    ctx.db.run("UPDATE files_folder SET scope = ?, updated_at = ? WHERE id = ?", scope, now, row.id);
  }
}

function blobScope(ctx: Ctx, blobId: string): string {
  return boundedScope("files.blob", ctx.space, blobId); // the Space and the blob are bound through a digest: a desktop Space id alone is 36 characters
}

function putBlobHashed(ctx: Ctx, plain: Uint8Array, mime: string, id: string, hash: string): void {
  const sealed: Sealed = ctx.seal.seal(plain, blobScope(ctx, id));
  ctx.db.run(
    "INSERT INTO files_blob (id, hash, size, mime, key_id, nonce, bytes, scope, created_at, refs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    hash,
    plain.byteLength,
    mime,
    sealed.keyId,
    sealed.nonce,
    sealed.bytes,
    blobScope(ctx, id),
    ctx.now(),
    0,
  );
}

async function putBlob(ctx: Ctx, plain: Uint8Array, mime: string, id: string): Promise<{ id: string; hash: string }> {
  const hash = await sha256(plain);
  putBlobHashed(ctx, plain, mime, id, hash);
  return { id, hash };
}

/** The size limits of a direct write, checked before any hashing or storing. */
function checkPlainSize(ctx: Ctx, plain: Uint8Array): void {
  if (plain.byteLength > MAX_UPLOAD) fail(ctx, "validation.too_large", overUploadWords(ctx));
  if (plain.byteLength > inlineLimit(ctx)) fail(ctx, "validation.too_large", tooLargeWords(ctx));
}

/** The blob of already hashed bytes: the one held under that hash, or a new one. Synchronous, so a batch can hold it in one transaction. */
function blobForHashed(
  ctx: Ctx,
  plain: Uint8Array,
  hash: string,
  mime: string,
): { id: string; hash: string; size: number } {
  const existing = one(ctx, "SELECT * FROM files_blob WHERE hash = ?", hash);
  if (existing) return { id: String(existing.id), hash, size: num(existing.size) };
  const id = nid(ctx, "blb");
  putBlobHashed(ctx, plain, mime, id, hash);
  return { id, hash, size: plain.byteLength };
}

async function blobForPlain(
  ctx: Ctx,
  plain: Uint8Array,
  mime: string,
): Promise<{ id: string; hash: string; size: number }> {
  if (plain.byteLength > MAX_UPLOAD) fail(ctx, "validation.too_large", overUploadWords(ctx));
  if (plain.byteLength > inlineLimit(ctx)) fail(ctx, "validation.too_large", tooLargeWords(ctx));
  const hash = await sha256(plain);
  const existing = one(ctx, "SELECT * FROM files_blob WHERE hash = ?", hash);
  if (existing) return { id: String(existing.id), hash, size: num(existing.size) };
  const id = nid(ctx, "blb");
  await putBlob(ctx, plain, mime, id);
  return { id, hash, size: plain.byteLength };
}

/** An upload is pending while its files_upload row lives: from the address handed out until the bytes are filed or taken away. */
function addRef(ctx: Ctx, blobId: string): void {
  const row = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blobId);
  if (!row) fail(ctx, "validation.not_found", "That blob is not in the store.", { blobId });
  ctx.db.run("UPDATE files_blob SET refs = ? WHERE id = ?", num(row.refs) + 1, blobId);
  ctx.db.run("DELETE FROM files_upload WHERE id = ?", blobId);
}

function releaseRef(ctx: Ctx, blobId: string): void {
  const row = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blobId);
  if (!row) return;
  const next = num(row.refs) - 1;
  if (next <= 0) dropBlob(ctx, blobId);
  else ctx.db.run("UPDATE files_blob SET refs = ? WHERE id = ?", next, blobId);
}

function openBlob(ctx: Ctx, blobId: string): Uint8Array {
  const row = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blobId);
  if (!row) fail(ctx, "validation.not_found", "That blob is not in the store.", { blobId });
  refuseParted(ctx, row);
  try {
    return ctx.seal.unseal({ keyId: String(row.key_id), nonce: String(row.nonce), bytes: String(row.bytes) });
  } catch {
    fail(ctx, "internal.unexpected", "The blob failed its integrity check.", { blobId });
  }
}

function plainOf(ctx: Ctx, content: Content): Uint8Array | undefined {
  if (content.kind === "empty") return new Uint8Array();
  if (content.kind === "text") return new TextEncoder().encode(content.text);
  if (content.kind === "base64") return b64ToBytes(ctx, content.base64);
  return undefined;
}

async function resolveBlob(
  ctx: Ctx,
  content: Content,
  mime: string,
): Promise<{ blobId: string; size: number; mime: string }> {
  if (content.kind === "blob") {
    const row = one(ctx, "SELECT * FROM files_blob WHERE id = ?", content.blobId);
    if (!row) fail(ctx, "validation.not_found", "That blob is not in the store.", { blobId: content.blobId });
    const storedMime = !isNull(row.mime) && String(row.mime).length > 0 ? String(row.mime) : mime;
    return { blobId: String(row.id), size: num(row.size), mime: mime || storedMime };
  }
  const plain = plainOf(ctx, content) ?? new Uint8Array();
  const stored = await blobForPlain(ctx, plain, mime);
  return { blobId: stored.id, size: stored.size, mime };
}

function addVersion(
  ctx: Ctx,
  fileId: string,
  n: number,
  blobId: string,
  reason: string | undefined,
  name: string | undefined,
): string {
  const id = nid(ctx, "ver");
  const now = ctx.now();
  ctx.db.run(
    "INSERT INTO files_file_version (id, file_id, n, blob, actor, reason, name, at, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    fileId,
    n,
    blobId,
    ctx.principal.id,
    reason ?? null,
    name ?? null,
    now,
    1,
    now,
    null,
  );
  addRef(ctx, blobId);
  return id;
}

function versionsOf(ctx: Ctx, fileId: string): Row[] {
  return many(ctx, "SELECT * FROM files_file_version WHERE file_id = ?", fileId).sort((a, b) => num(b.n) - num(a.n));
}

function versionOut(row: Row): {
  versionId: string;
  n: number;
  by: string;
  at: number;
  reason?: string;
  name?: string;
} {
  const out: { versionId: string; n: number; by: string; at: number; reason?: string; name?: string } = {
    versionId: String(row.id),
    n: num(row.n),
    by: String(row.actor),
    at: num(row.at),
  };
  if (!isNull(row.reason) && String(row.reason).length > 0) out.reason = String(row.reason);
  if (!isNull(row.name) && String(row.name).length > 0) out.name = String(row.name);
  return out;
}

function noteOpen(ctx: Ctx, fileId: string): void {
  touchRecent(ctx.db, fileId, ctx.principal.id, ctx.now());
}

export function pageArgs(ctx: Ctx, o: Record<string, unknown>, fallback: number): { offset: number; limit: number } {
  const limit = optInt(ctx, o, "limit") ?? fallback;
  if (limit < 1 || limit > 500) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "limit" });
  const cursor = optStr(ctx, o, "cursor");
  if (cursor === undefined || cursor === "") return { offset: 0, limit };
  if (!/^[0-9]+$/.test(cursor)) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "cursor" });
  return { offset: Number(cursor), limit };
}

export function slicePage<T>(rows: T[], offset: number, limit: number): { rows: T[]; total: number; next?: string } {
  const total = rows.length;
  const page = rows.slice(offset, offset + limit);
  const out: { rows: T[]; total: number; next?: string } = { rows: page, total };
  if (offset + limit < total) out.next = String(offset + limit);
  return out;
}

function sortRows<T extends { name: string; updatedAt: number; size: number; kind: string; id: string }>(
  rows: T[],
  sort: string,
  dir: string,
): T[] {
  const sign = dir === "desc" ? -1 : 1;
  const key = (row: T): string | number => {
    if (sort === "updated") return row.updatedAt;
    if (sort === "size") return row.size;
    if (sort === "kind") return row.kind;
    return row.name.toLowerCase();
  };
  return [...rows].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    let c = 0;
    if (typeof ka === "number" && typeof kb === "number") c = ka - kb;
    else c = String(ka).localeCompare(String(kb), "en");
    if (c === 0) c = a.id.localeCompare(b.id);
    return c * sign;
  });
}

function liveChildren(ctx: Ctx, folderId: string): { folders: Row[]; files: Row[] } {
  return {
    folders: many(ctx, "SELECT * FROM files_folder WHERE parent_id = ? AND deleted_at IS NULL", folderId),
    files: many(ctx, "SELECT * FROM files_file WHERE folder_id = ? AND deleted_at IS NULL", folderId),
  };
}

/** Recent is what a person worked on, newest first. An agent's home is not: its AGENT.md and agent.toml are written when the agent is made, in the name of the person who made it. */
function recentFiles(ctx: Ctx, limit = Number.POSITIVE_INFINITY): Row[] {
  const rows = many(ctx, "SELECT * FROM files_recent WHERE actor = ?", ctx.principal.id).sort(
    (a, b) => num(b.at) - num(a.at),
  );
  const files: Row[] = [];
  for (const row of rows) {
    if (files.length >= limit) break;
    const file = one(ctx, "SELECT * FROM files_file WHERE id = ?", row.file_id);
    if (!file || !isNull(file.deleted_at) || !canView(ctx, "file", file)) continue;
    const home = one(ctx, "SELECT * FROM files_folder WHERE id = ?", file.folder_id);
    if (home && subjectOf(ctx, home).kind === "agent") continue;
    files.push(file);
  }
  return files;
}

function trashFresh(ctx: Ctx, deletedAt: number): boolean {
  return ctx.now() - deletedAt < TRASH_MS;
}

function trashTop(ctx: Ctx): { files: Row[]; folders: Row[] } {
  const rows = many(ctx, "SELECT * FROM files_trash");
  const files: Row[] = [];
  const folders: Row[] = [];
  for (const row of rows) {
    if (String(row.id) !== String(row.root_id)) continue;
    if (!trashFresh(ctx, num(row.deleted_at))) continue;
    if (String(row.kind) === "file") {
      const file = one(ctx, "SELECT * FROM files_file WHERE id = ?", row.id);
      if (file && canView(ctx, "file", file)) files.push(file);
    } else {
      const folder = one(ctx, "SELECT * FROM files_folder WHERE id = ?", row.id);
      if (folder && canView(ctx, "folder", folder)) folders.push(folder);
    }
  }
  return { files, folders };
}

async function filesTree(ctx: Ctx): Promise<{
  roots: {
    key: string;
    title: string;
    kind: "folder" | "virtual";
    folderId?: string;
    count: number;
    folderCount?: number;
    subject?: Subject;
  }[];
}> {
  ensureReady(ctx);
  const roots: {
    key: string;
    title: string;
    kind: "folder" | "virtual";
    folderId?: string;
    count: number;
    folderCount?: number;
    subject?: Subject;
  }[] = [];
  for (const root of TREE_ROOTS) {
    if (root.kind === "virtual") {
      let count = 0;
      if (root.key === "recent") count = recentFiles(ctx).length;
      else if (root.key === "trash") count = trashTop(ctx).files.length + trashTop(ctx).folders.length;
      else if (root.key === "shared") {
        // what access lists for the caller; a badge never takes the whole tree down, so an access failure is a warning and a zero
        try {
          count = await sharedCount(ctx);
        } catch (e) {
          ctx.log.warn("files: could not count Shared with me", { error: e instanceof Error ? e.message : String(e) });
        }
      }
      roots.push({ key: root.key, title: root.title, kind: "virtual", count });
      continue;
    }
    const row =
      root.key === "personal"
        ? ensurePersonal(ctx)
        : one(ctx, "SELECT * FROM files_folder WHERE root_key = ?", root.key);
    if (!row) continue;
    const counts = childCounts(ctx, String(row.id));
    roots.push({
      key: root.key,
      title: root.title,
      kind: "folder",
      folderId: String(row.id),
      count: counts.fileCount + counts.folderCount,
      folderCount: counts.folderCount,
      subject: subjectOf(ctx, row),
    });
  }
  return { roots };
}

async function filesList(
  ctx: Ctx,
  input: unknown,
): Promise<{ files: FileOut[]; folders: FolderOut[]; total: number; next?: string }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const section = optStr(ctx, o, "section");
  const folderId = optStr(ctx, o, "folder");
  const kind = optStr(ctx, o, "kind");
  const sort = optStr(ctx, o, "sort") ?? "name";
  const dir = optStr(ctx, o, "dir") ?? "asc";
  if (kind !== undefined && !KINDS.has(kind))
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "kind" });
  if (!["name", "updated", "size", "kind"].includes(sort))
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "sort" });
  if (!["asc", "desc"].includes(dir)) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "dir" });
  if (section !== undefined && !["personal", "shared", "space"].includes(section))
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "section" });
  const deep = o["deep"] === true;
  if (o["deep"] !== undefined && typeof o["deep"] !== "boolean")
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "deep" });
  if (deep && (folderId !== undefined || section === "personal" || section === "shared"))
    fail(ctx, "validation.bad_input", "deep looks through every folder, so it takes no folderId, and no section personal or shared. Call files_list with deep true and no folderId, or leave deep out.", {
      field: "deep",
    });
  const changed = o["changed"] === true;
  if (o["changed"] !== undefined && typeof o["changed"] !== "boolean")
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "changed" });
  if (changed && (section !== undefined || folderId !== undefined || deep))
    fail(ctx, "validation.bad_input", "changed looks everywhere: give no section, folder or deep.", { field: "changed" });
  const q = optStr(ctx, o, "q")?.trim().toLowerCase() ?? "";
  const { offset, limit } = pageArgs(ctx, o, PAGE_DEFAULT);

  let folderRows: Row[] = [];
  let fileRows: Row[] = [];
  let preserveOrder = false;

  if (changed) {
    fileRows = changedFiles(ctx, kind);
  } else if (!folderId && section !== "shared" && (q !== "" || (deep && section === undefined))) {
    // a word with no folder given is a search: every folder, at any depth, filtered below like any list
    ({ folders: folderRows, files: fileRows } = searchRows(ctx, section, q));
  } else if (folderId) {
    // a folder the caller can not see answers like one that is not there, before anything is said about Trash
    if (!mayFind(ctx, "folder", mustFolder(ctx, folderId))) noFolder(ctx, folderId);
    liveFolder(ctx, folderId);
    const kids = liveChildren(ctx, folderId);
    folderRows = kids.folders;
    fileRows = kids.files;
  } else if (section === "shared") {
    folderRows = [];
    fileRows = [];
  } else if (section === "space" && deep) {
    // every file in a Space folder (not anyone's Personal), newest first unless asked otherwise; what the caller may not see is filtered below like any list
    fileRows = many(
      ctx,
      `SELECT f.* FROM files_file f JOIN files_folder d ON d.id = f.folder_id WHERE f.deleted_at IS NULL AND d.deleted_at IS NULL AND d.scope = 'space'${kind ? " AND f.kind = ?" : ""} ORDER BY f.updated_at DESC LIMIT ${DEEP_MAX}`,
      ...(kind ? [kind] : []),
    );
  } else if (section === "space") {
    preserveOrder = sort === "name" && dir === "asc" && optStr(ctx, o, "sort") === undefined;
    for (const root of TREE_ROOTS) {
      if (root.kind !== "folder" || root.key === "personal") continue;
      const row = one(ctx, "SELECT * FROM files_folder WHERE root_key = ? AND deleted_at IS NULL", root.key);
      if (row) folderRows.push(row);
    }
  } else {
    const personal = ensurePersonal(ctx);
    const kids = liveChildren(ctx, String(personal.id));
    folderRows = kids.folders;
    fileRows = kids.files;
  }

  if (kind) {
    fileRows = fileRows.filter((row) => String(row.kind) === kind);
    folderRows = [];
  }
  if (q !== "") {
    fileRows = fileRows.filter((row) => hasWords(row, q));
    folderRows = folderRows.filter((row) => hasWords(row, q));
  }

  // Listing a container is not permission to reveal every child in it. Children
  // carry their own label and grants, so filter each row through the same Access
  // snapshot used by direct files.get/read calls before pagination and counts.
  folderRows = folderRows.filter((row) => canView(ctx, "folder", row));
  fileRows = fileRows.filter((row) => canView(ctx, "file", row));

  type Item = {
    kind: "folder" | "file";
    id: string;
    name: string;
    updatedAt: number;
    size: number;
    sortKind: string;
    row: Row;
  };
  let items: Item[] = [
    ...folderRows.map((row) => ({
      kind: "folder" as const,
      id: String(row.id),
      name: String(row.name),
      updatedAt: num(row.updated_at),
      size: 0,
      sortKind: "folder",
      row,
    })),
    ...fileRows.map((row) => ({
      kind: "file" as const,
      id: String(row.id),
      name: String(row.name),
      updatedAt: num(row.updated_at),
      size: num(row.size),
      sortKind: String(row.kind),
      row,
    })),
  ];
  if (!preserveOrder) {
    const folders = sortRows(
      items.filter((i) => i.kind === "folder").map((i) => ({ ...i, kind: i.sortKind })),
      sort,
      dir,
    );
    const files = sortRows(
      items.filter((i) => i.kind === "file").map((i) => ({ ...i, kind: i.sortKind })),
      sort,
      dir,
    );
    items = [
      ...folders.map((i) => items.find((x) => x.id === i.id)!),
      ...files.map((i) => items.find((x) => x.id === i.id)!),
    ];
  }
  const paged = slicePage(items, offset, limit);
  const out: { files: FileOut[]; folders: FolderOut[]; total: number; next?: string } = {
    files: paged.rows.filter((i) => i.kind === "file").map((i) => fileOutC(ctx, i.row)),
    folders: paged.rows.filter((i) => i.kind === "folder").map((i) => folderOut(ctx, i.row)),
    total: paged.total,
  };
  if (paged.next !== undefined) out.next = paged.next;
  return out;
}

/**
 * What was made or changed, newest first: under the caller's own Personal root at any depth, and in every Space folder. Agents' own folders and the Agent template are setup, not work, so nothing in them
 * counts (left out in the query, so they cannot crowd real files out of the limit).
 */
function changedFiles(ctx: Ctx, kind: string | undefined): Row[] {
  return many(
    ctx,
    `WITH RECURSIVE down(id) AS (
       SELECT id FROM files_folder WHERE deleted_at IS NULL AND parent_id IS NULL AND (id = ? OR (scope = 'space' AND IFNULL(root_key, '') NOT IN ('agents', 'agent_template')))
       UNION ALL SELECT d.id FROM files_folder d JOIN down ON d.parent_id = down.id WHERE d.deleted_at IS NULL
     )
     SELECT f.* FROM files_file f JOIN down ON down.id = f.folder_id WHERE f.deleted_at IS NULL${kind ? " AND f.kind = ?" : ""} ORDER BY f.updated_at DESC LIMIT ${DEEP_MAX}`,
    String(ensurePersonal(ctx).id),
    ...(kind ? [kind] : []),
  );
}

/**
 * Every live folder and file under the section asked for (none: the caller's own, the Space's, and other people's for what is shared with the caller), newest first. Agents' own folders and the Agent
 * template are setup, not work, as in changedFiles. A search gives the folders too, never the top ones. The caller still filters every row by access.
 */
function searchRows(ctx: Ctx, section: string | undefined, q: string): { folders: Row[]; files: Row[] } {
  const roots = section === "personal" ? "id = ?" : section === "space" ? "scope = 'space'" : "1 = 1";
  const down = `WITH RECURSIVE down(id) AS (
       SELECT id FROM files_folder WHERE deleted_at IS NULL AND parent_id IS NULL AND ${roots} AND IFNULL(root_key, '') NOT IN ('agents', 'agent_template')
       UNION ALL SELECT d.id FROM files_folder d JOIN down ON d.parent_id = down.id WHERE d.deleted_at IS NULL
     )`;
  const args = section === "personal" ? [String(ensurePersonal(ctx).id)] : [];
  const files = many(ctx, `${down} SELECT f.* FROM files_file f JOIN down ON down.id = f.folder_id WHERE f.deleted_at IS NULL ORDER BY f.updated_at DESC`, ...args);
  const folders = q === "" ? [] : many(ctx, `${down} SELECT d.* FROM files_folder d JOIN down ON down.id = d.id WHERE d.parent_id IS NOT NULL ORDER BY d.updated_at DESC`, ...args);
  const named = (row: Row): boolean => hasWords(row, q);
  return { folders: folders.filter(named), files: files.filter(named).slice(0, DEEP_MAX) };
}

async function filesRecent(ctx: Ctx, input: unknown): Promise<{ files: FileOut[] }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const limit = optInt(ctx, o, "limit") ?? 50;
  if (limit < 1 || limit > 200) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "limit" });
  return { files: recentFiles(ctx, limit).map((file) => fileOutC(ctx, file)) };
}

/**
 * May the caller be told this folder or file exists, by its path or its name? A person, an agent (for the person it acts for) and a service a tenant made (an Automation, a form, a site) only for what they may
 * view. The server's own services (svc_host and the system services, lib/trust.ts) find what they are setting up: they hold no grant on anyone's folder, and the Assistant, a project's or a Kit's folders are made
 * and found by them (the agents module looks up the Agents root as the host).
 */
function mayFind(ctx: Ctx, type: "file" | "folder", row: Row): boolean {
  return isTrustedService(ctx.principal) || canView(ctx, type, row);
}

/** A path answers only for what the caller may view (the same right files.get and files.folder.get check): a name nobody shows them resolves to "not in this Space", never to an id. */
async function filesResolve(
  ctx: Ctx,
  input: unknown,
): Promise<{ kind: "file" | "folder"; fileId?: string; folderId?: string }> {
  const found = await resolvePath(ctx, input);
  const row =
    found.kind === "file"
      ? one(ctx, "SELECT * FROM files_file WHERE id = ?", found.fileId)
      : one(ctx, "SELECT * FROM files_folder WHERE id = ?", found.folderId);
  if (!row || !mayFind(ctx, found.kind, row))
    fail(ctx, "validation.not_found", "That path is not in this Space.", { field: "path" });
  return found;
}
async function resolvePath(
  ctx: Ctx,
  input: unknown,
): Promise<{ kind: "file" | "folder"; fileId?: string; folderId?: string }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const raw = reqStr(ctx, o, "path").trim().replace(/^\/+/, "");
  const parts = raw.split("/").filter((p) => p.length > 0);
  if (parts.length === 0) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "path" });
  const head = parts[0]!;
  let folder: Row | undefined;
  if (head === "Personal") folder = ensurePersonal(ctx);
  else
    folder = one(ctx, "SELECT * FROM files_folder WHERE parent_id IS NULL AND name = ? AND deleted_at IS NULL", head);
  if (!folder || !isNull(folder.deleted_at))
    fail(ctx, "validation.not_found", "That path is not in this Space.", { field: "path" });
  if (parts.length === 1) return { kind: "folder", folderId: String(folder.id) };
  for (let i = 1; i < parts.length; i++) {
    const name = parts[i]!;
    const last = i === parts.length - 1;
    const child = one(
      ctx,
      "SELECT * FROM files_folder WHERE parent_id = ? AND name = ? AND deleted_at IS NULL",
      folder.id,
      name,
    );
    if (child) {
      if (last) return { kind: "folder", folderId: String(child.id) };
      folder = child;
      continue;
    }
    if (last) {
      const file = one(
        ctx,
        "SELECT * FROM files_file WHERE folder_id = ? AND name = ? AND deleted_at IS NULL",
        folder.id,
        name,
      );
      if (file) return { kind: "file", fileId: String(file.id), folderId: String(folder.id) };
    }
    fail(ctx, "validation.not_found", "That path is not in this Space.", { field: "path" });
  }
  fail(ctx, "validation.not_found", "That path is not in this Space.", { field: "path" });
}

async function filesGet(ctx: Ctx, input: unknown): Promise<{ file: FileOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  return { file: fileOutC(ctx, mustFile(ctx, reqStr(ctx, o, "fileId"))) };
}

const EXTRACT_EXT = new Set(["pdf", "docx", "xlsx", "pptx", "odt", "ods", "odp", "doc", "xls", "ppt", "rtf"]);

/** Files whose text is not their bytes: a PDF, or a Word, Excel, PowerPoint or OpenDocument file. */
function extractable(name: string, mime: string): boolean {
  return (
    EXTRACT_EXT.has(extOf(name)) ||
    mime === "application/pdf" ||
    mime.includes("officedocument") ||
    mime.includes("opendocument") ||
    mime === "application/msword" ||
    mime === "application/vnd.ms-excel" ||
    mime === "application/vnd.ms-powerpoint"
  );
}

async function extractedText(
  ctx: Ctx,
  fileId: string,
  versionId: string | undefined,
): Promise<{ text: string; truncated: boolean }> {
  try {
    const out = (await ctx.call("previews.text", { fileId, ...(versionId ? { versionId } : {}) })) as {
      text?: string;
      truncated?: boolean;
      source?: string;
    };
    return { text: typeof out.text === "string" ? out.text : "", truncated: out.truncated === true };
  } catch (e) {
    // the text could not be taken out (a converter is down, a damaged file): say so, rather than hand back the bytes of a zip file as if they were words
    const code = (e as { error?: { code?: string } } | null)?.error?.code;
    fail(
      ctx,
      "validation.unsupported",
      code === "provider.unavailable" || code === "internal.unavailable"
        ? "The text of this file cannot be read right now."
        : "The text of this file cannot be read.",
    );
  }
}

const OOXML_EXT = new Set(["docx", "pptx", "xlsx"]);
const LEGACY_EXT = new Set(["doc", "ppt", "xls", "rtf"]);
/** The previews module takes text out of a file up to this size; a larger one has no text. */
const EXTRACT_MAX_BYTES = STREAM_BYTES;
const OFFICE_APP: Readonly<Record<string, string>> = {
  doc: "Word",
  docx: "Word",
  rtf: "Word",
  odt: "Word",
  ppt: "PowerPoint",
  pptx: "PowerPoint",
  odp: "PowerPoint",
  xls: "Excel",
  xlsx: "Excel",
  ods: "Excel",
};

/**
 * An Office file with no words is either empty or one Vyre cannot read. A file saved with a password, a damaged one, one too large to read and an old binary one with no converter on the
 * server are refused with what to do instead, so an agent is never handed an empty string as if it were the file. A Word file that is really empty reads as "".
 */
function unreadable(ctx: Ctx, name: string, size: number, bytes: () => Uint8Array): void {
  const ext = extOf(name);
  const app = OFFICE_APP[ext];
  const openIt = app === undefined ? "Open it in its own app." : `Open it in ${app}.`;
  // an empty file (or a placeholder its provider could not fill) is read as the empty file it is
  if (size === 0) return;
  // a scan is pictures of pages: no words is not an empty document
  if (ext === "pdf")
    fail(
      ctx,
      "validation.unsupported",
      "Vyre found no words in this PDF. It may be a scan, pictures of pages, which cannot be read here. Say so plainly; do not answer as if you had read it.",
    );
  if (size > EXTRACT_MAX_BYTES)
    fail(ctx, "validation.too_large", `This file is too large for its text to be read here. ${openIt}`);
  if (LEGACY_EXT.has(ext))
    fail(ctx, "validation.unsupported", `The text of this file cannot be read here right now. ${openIt}`);
  if (!OOXML_EXT.has(ext)) return;
  const b = bytes();
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b) return;
  // a password-protected Office file is a compound file (D0 CF 11 E0 ...) holding an EncryptedPackage stream, not a zip file
  const cfb = b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
  if (
    cfb &&
    Buffer.from(b.buffer, b.byteOffset, b.byteLength).indexOf(Buffer.from("EncryptedPackage", "utf16le")) >= 0
  ) {
    fail(ctx, "validation.unsupported", `This file is password-protected, so its text cannot be read. ${openIt}`);
  }
  fail(ctx, "validation.unsupported", `This file is damaged, so its text cannot be read. ${openIt}`);
}

/**
 * A file of a live mount (a Drive folder) is an empty placeholder until it is opened. Reading it opens it first: mounts.open fetches the provider's current copy (`refresh` also asks about a file that
 * has content, so an edit made at the provider shows). A placeholder whose content could not be fetched is never handed on as an empty file: the call says the content is not here (provider.unavailable),
 * so a viewer shows "could not get this" with Retry and an agent is not told the file is empty. A file the mounts module does not know, or one that really is empty at its provider, reads as it is.
 */
export async function openAtProvider(
  ctx: Ctx,
  fileId: string,
  refresh: boolean,
  /** hears what mounts.open answered (the file's place at its provider), when it answered */
  heard?: (opened: Record<string, unknown>) => void,
): Promise<Row> {
  const before = mustFile(ctx, fileId);
  const mounted = sourceOfFolder(ctx, String(before.folder_id)) !== undefined;
  if (num(before.size) !== 0 && !(refresh && mounted)) return before;
  let opened: Record<string, unknown> | undefined;
  let failure: unknown;
  try {
    opened = (await ctx.call("mounts.open", { fileId })) as Record<string, unknown>;
    heard?.(opened);
  } catch (e) {
    failure = e;
  }
  const file = mustFile(ctx, fileId);
  if (mounted && num(file.size) === 0 && String(file.kind) !== "google_native" && opened?.mounted !== false) {
    const source = opened?.source as Record<string, unknown> | undefined;
    const here = failure === undefined && opened?.mounted === true && source?.cached === true;
    // an agent's fetch waiting for approval has no content yet either
    if (!here && opened?.changesetId === undefined) {
      // the provider's own reason travels on when it is one a person can act on (sign-in, rate limit, the file is gone); anything else is the generic "not here just now"
      const code = vyreErrorOf(failure)?.code ?? "";
      if (
        vyreErrorOf(failure) !== undefined &&
        /^(provider\.(auth_failed|rate_limited|overloaded|network)|timeout\.|auth\.|rate_limit\.|validation\.not_found)/.test(
          code,
        )
      )
        throw failure;
      fail(
        ctx,
        "provider.unavailable",
        "Vyre could not get this file from where it lives just now. Try again, or open it there.",
      );
    }
  }
  return file;
}

/** What an agent or a person is told when a big file cannot be opened: never anything that reads as if it had been. */
const cannotRead = (size: number): string =>
  `This file is ${Math.ceil(size / 1024 / 1024)} MB and Vyre cannot read what is in it. Say so plainly; do not answer as if you had read it.`;

async function filesRead(
  ctx: Ctx,
  input: unknown,
): Promise<{
  text?: string;
  base64?: string;
  url?: string;
  mime: string;
  size: number;
  version: number;
  truncated: boolean;
}> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  let file = openableFile(ctx, reqStr(ctx, o, "fileId"));
  const versionId = optStr(ctx, o, "versionId");
  if (!versionId) file = await openAtProvider(ctx, String(file.id), false);
  let blobId = String(file.blob);
  let n = num(file.version);
  if (versionId) {
    const version = one(ctx, "SELECT * FROM files_file_version WHERE id = ?", versionId);
    if (!version || String(version.file_id) !== String(file.id))
      fail(ctx, "validation.not_found", "That version is not on this file.", { versionId });
    await keepsOldPages(ctx, file as never, version.n);
    blobId = String(version.blob);
    n = num(version.n);
  }
  const native = String(file.kind) === "google_native";
  const mime = native ? contentMime(ctx, file, blobId) : String(file.mime);
  const size = num(file.size);
  const stored = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blobId);
  const big = stored !== undefined && stored !== null && isParted(stored);
  // a big PDF or Office file asked for with no way named is read as its words: its bytes are too many to hand over
  const as = optStr(ctx, o, "as") ?? (textLike(mime) || (big && extractable(String(file.name), mime)) ? "text" : "base64");
  // a Google-native file reads as its export; with none in Vyre (Google could not be reached, or a Form or a Site has none) there is nothing to read here, and the answer says where it opens
  if (native && mime === "" && as !== "url") {
    const app = googleApp(String(file.mime));
    fail(
      ctx,
      "validation.unsupported",
      `This is a ${app} file and Vyre holds no copy of its content right now. Open it in ${app}.`,
      { fileId: String(file.id), openIn: app },
    );
  }
  if (!["text", "base64", "url"].includes(as))
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "as" });
  noteOpen(ctx, String(file.id));
  ctx.log.info("files.read", { fileId: String(file.id), version: n });
  if (as === "url") {
    return {
      url: `/spaces/${ctx.space}/files/${String(file.id)}?version=${n}`,
      mime,
      size,
      version: n,
      truncated: false,
    };
  }
  const offset = optInt(ctx, o, "offset") ?? 0;
  const length = optInt(ctx, o, "length");
  if (offset < 0) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "offset" });
  if (length !== undefined && length < 1)
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "length" });
  const find = optStr(ctx, o, "find");
  if (big && as === "base64") {
    if (length === undefined || length > PART_BYTES)
      fail(ctx, "validation.too_large", cannotRead(num(stored.size)));
    const total = num(stored.size);
    const bytes = readParts(ctx, blobId, total, offset, length);
    return { base64: bytesToB64(bytes), mime, size: total, version: n, truncated: offset > 0 || offset + bytes.byteLength < total };
  }
  // As text, a PDF or an Office file is read through its extracted text (previews.text), the way an agent or a person reads it, not as the bytes of a zip file. Offset and length then count characters.
  // An Office or PDF file is extracted even when an older placeholder recorded it as text/plain; a Google export is read as the export it is.
  if (
    as === "text" &&
    extractable(String(file.name), mime) &&
    (!textLike(mime) || (!native && EXTRACT_EXT.has(extOf(String(file.name)))))
  ) {
    const out = await extractedText(ctx, String(file.id), versionId);
    if (out.text.trim() === "") {
      if (big) fail(ctx, "validation.unsupported", cannotRead(size));
      unreadable(ctx, String(file.name), size, () => openBlob(ctx, blobId));
    }
    const part = find ? findText(out.text, find) : sliceText(out.text, offset, length ?? (big ? DEFAULT_LENGTH : undefined));
    return { text: part.text, mime, size, version: n, truncated: out.truncated || part.truncated };
  }
  if (big) {
    const total = num(stored.size);
    if (!textLike(mime)) fail(ctx, "validation.too_large", cannotRead(total));
    const read = (at: number, len: number): Uint8Array => readParts(ctx, blobId, total, at, len);
    if (find) return { ...findInPieces(total, read, find), mime, size: total, version: n };
    const bytes = read(offset, Math.min(length ?? DEFAULT_LENGTH, MAX_INLINE));
    return { text: new TextDecoder().decode(bytes), mime, size: total, version: n, truncated: offset > 0 || offset + bytes.byteLength < total };
  }
  const plain = openBlob(ctx, blobId);
  const end = length === undefined ? plain.byteLength : Math.min(plain.byteLength, offset + length);
  const slice = plain.subarray(Math.min(offset, plain.byteLength), end);
  const truncated = offset > 0 || end < plain.byteLength;
  if (as === "text") {
    if (slice.byteLength > MAX_INLINE && !(native && offset === 0 && length === undefined))
      fail(ctx, "validation.too_large", "This file is over the size limit to read as text.");
    if (find) return { ...findText(new TextDecoder().decode(plain), find), mime, size: plain.byteLength, version: n };
    const words = new TextDecoder().decode(slice);
    // a Doc's export reads without the pictures' data, which can be most of its bytes
    if (native && mime === "text/markdown") {
      const readable = readableExport(words);
      if (new TextEncoder().encode(readable).byteLength > MAX_INLINE)
        fail(ctx, "validation.too_large", "This file is over the size limit to read as text.");
      return { text: readable, mime, size: plain.byteLength, version: n, truncated };
    }
    if (slice.byteLength > MAX_INLINE)
      fail(ctx, "validation.too_large", "This file is over the size limit to read as text.");
    return { text: words, mime, size: plain.byteLength, version: n, truncated };
  }
  return { base64: bytesToB64(slice), mime, size: plain.byteLength, version: n, truncated };
}

async function folderGet(ctx: Ctx, input: unknown): Promise<{ folder: FolderOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  return { folder: folderOut(ctx, mustFolder(ctx, reqStr(ctx, o, "folderId"))) };
}

/** A search finds a name that holds every word typed, in any order: "terms supplier" finds "Supplier terms". `q` is already lower case. */
function hasWords(row: { name?: unknown }, q: string): boolean {
  const name = String(row.name).toLowerCase();
  return q.split(/\s+/).every((word) => name.includes(word));
}

const inHomes = (row: { path?: unknown }): number => Number(String(row.path).startsWith("Agents/"));
function closeness(row: { name?: unknown }, q: string): number {
  const name = String(row.name).toLowerCase();
  return name === q ? 0 : name.startsWith(q) ? 1 : 2;
}

async function folderSearch(ctx: Ctx, input: unknown): Promise<{ folders: FolderOut[] }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const q = reqStr(ctx, o, "q").trim().toLowerCase();
  const scope = optStr(ctx, o, "scope") ?? "all";
  const limit = optInt(ctx, o, "limit") ?? 20;
  if (!["folders", "channels", "all"].includes(scope))
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "scope" });
  if (limit < 1 || limit > 50) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "limit" });
  if (!q) return { folders: [] };
  const rows = many(ctx, "SELECT * FROM files_folder WHERE deleted_at IS NULL")
    .filter((row) => {
      if (!hasWords(row, q)) return false;
      const path = String(row.path);
      const inChannels = path === "Channels" || path.startsWith("Channels/");
      if (scope === "channels") return inChannels;
      if (scope === "folders") return !inChannels;
      return true;
    })
    .filter((row) => mayFind(ctx, "folder", row)) // a folder the caller may not view is not found by its name either
    // ordinary folders before agents homes, so many matching homes (which a person is not shown) never push a real folder past the limit; then the typed name itself, then names that start with it
    .sort((a, b) => inHomes(a) - inHomes(b) || closeness(a, q) - closeness(b, q));
  return { folders: rows.slice(0, limit).map((row) => folderOut(ctx, row)) };
}

async function trashList(
  ctx: Ctx,
  input: unknown,
): Promise<{ files: FileOut[]; folders: FolderOut[]; total: number; next?: string }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const { offset, limit } = pageArgs(ctx, o, PAGE_DEFAULT);
  const top = trashTop(ctx);
  type Item = { kind: "file" | "folder"; at: number; id: string; row: Row };
  const items: Item[] = [
    ...top.folders.map((row) => ({ kind: "folder" as const, at: num(row.deleted_at), id: String(row.id), row })),
    ...top.files.map((row) => ({ kind: "file" as const, at: num(row.deleted_at), id: String(row.id), row })),
  ].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  const paged = slicePage(items, offset, limit);
  const out: { files: FileOut[]; folders: FolderOut[]; total: number; next?: string } = {
    files: paged.rows.filter((i) => i.kind === "file").map((i) => fileOutC(ctx, i.row)),
    folders: paged.rows.filter((i) => i.kind === "folder").map((i) => folderOut(ctx, i.row)),
    total: paged.total,
  };
  if (paged.next !== undefined) out.next = paged.next;
  return out;
}

function subjectIn(ctx: Ctx, o: Row): { kind: "agent" | "project"; id: string } | undefined {
  if (o.subject === undefined) return undefined;
  const s = o.subject as Row | null;
  if (
    !s ||
    typeof s !== "object" ||
    (s.kind !== "agent" && s.kind !== "project") ||
    typeof s.id !== "string" ||
    s.id.length === 0
  )
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "subject" });
  return { kind: s!.kind as "agent" | "project", id: String(s!.id) };
}

async function folderCreate(ctx: Ctx, input: unknown): Promise<{ folder: FolderOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const parent = liveFolder(ctx, reqStr(ctx, o, "parentId"));
  const name = cleanName(ctx, reqStr(ctx, o, "name"));
  await staysOnItsComputer(ctx, parent.id);
  if (nameTaken(ctx, String(parent.id), name))
    fail(ctx, "validation.duplicate", "That name is already in this folder.");
  const review = optBool(ctx, o, "reviewChanges");
  const subject = subjectIn(ctx, o);
  const id = nid(ctx, "fld");
  // the folder and the news of it are saved together: a server killed in between would keep a folder nobody can open
  const make = (): void => {
    insertFolder(ctx, {
      id,
      parentId: String(parent.id),
      name,
      path: `${String(parent.path)}/${name}`,
      scope: scopeOf(parent),
      owner: ctx.principal.id,
      label: num(parent.label),
      git: flag(parent.git) ? 1 : 0,
      review: review === undefined ? (flag(parent.review_changes) ? 1 : 0) : review ? 1 : 0,
      rootKey: null,
      systemKey: subject ? `${subject.kind}:${subject.id}` : null,
    });
    ctx.emit("folder.created", `folder/${id}`, { folderId: id, parentId: String(parent.id), name });
  };
  if (ctx.db.batch) ctx.db.batch(make);
  else make();
  ctx.log.info("files.folder.create", { folderId: id });
  return { folder: folderOut(ctx, mustFolder(ctx, id)) };
}

/**
 * The server keeps an artifact's page in Deployments/Artifacts/<name> (<id>), and the access tree keeps that folder under the artifact (F62, 14 Nov 2026): moving or renaming it from Files would put the page where the
 * Space's members can read it, or lose it. So that folder, and the Artifacts folder above it, stay where they are; their files and their own subfolders are the person's to work with.
 */
function keepsArtifact(ctx: Ctx, row: Row): void {
  const path = String(row.path ?? "");
  const m = ARTIFACT_FOLDER.exec(path);
  if (!m) return;
  const name = m[1] === undefined ? undefined : m[1].replace(/ \([0-9a-f]{6}\)$/, "");
  fail(
    ctx,
    "validation.precondition_failed",
    name === undefined
      ? "The Artifacts folder stays where it is: it holds the pages artifacts show."
      : `This folder belongs to the artifact ${name}. Change it from the artifact, not from Files.`,
    { reason: "artifact_folder" },
  );
}

async function folderRename(ctx: Ctx, input: unknown): Promise<{ folder: FolderOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const row = liveFolder(ctx, reqStr(ctx, o, "folderId"));
  if (isRoot(row)) fail(ctx, "validation.precondition_failed", "A root folder keeps its name.");
  keepsArtifact(ctx, row);
  const name = cleanName(ctx, reqStr(ctx, o, "name"));
  const from = String(row.name);
  if (name === from) return { folder: folderOut(ctx, row) };
  if (isNull(row.parent_id)) fail(ctx, "validation.precondition_failed", "A root folder keeps its name.");
  if (nameTaken(ctx, String(row.parent_id), name, { kind: "folder", id: String(row.id) })) {
    fail(ctx, "validation.duplicate", "That name is already in this folder.");
  }
  const parent = mustFolder(ctx, String(row.parent_id));
  const newPath = `${String(parent.path)}/${name}`;
  const oldPath = String(row.path);
  const now = ctx.now();
  ctx.db.run("UPDATE files_folder SET name = ?, path = ?, updated_at = ? WHERE id = ?", name, newPath, now, row.id);
  rewritePaths(ctx, oldPath, newPath);
  ctx.emit("folder.renamed", `folder/${String(row.id)}`, { folderId: String(row.id), from, to: name });
  return { folder: folderOut(ctx, mustFolder(ctx, String(row.id))) };
}

function underPath(row: Row, ancestor: Row): boolean {
  const path = String(row.path);
  const root = String(ancestor.path);
  return String(row.id) === String(ancestor.id) || path === root || path.startsWith(`${root}/`);
}

/** What belongs to a closed project stays in it, and a project's own folder stays where it is (the host knows which: ctx.staysPut). Asked before the first write. */
function staysWithProject(ctx: Ctx, id: unknown, to: unknown, lies: unknown): void {
  const why = ctx.staysPut?.(String(id), String(to), isNull(lies) ? undefined : String(lies));
  if (why) fail(ctx, "validation.precondition_failed", why);
}

async function folderMove(ctx: Ctx, input: unknown): Promise<{ folder: FolderOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const row = liveFolder(ctx, reqStr(ctx, o, "folderId"));
  // no folder given: the top of its own tree, the root it lives under (Personal, Projects, ...)
  const toId = optStr(ctx, o, "toParentId");
  let dest: Row;
  if (toId !== undefined) dest = liveFolder(ctx, toId);
  else {
    let up: Row = row;
    while (!isNull(up.parent_id)) up = mustFolder(ctx, String(up.parent_id));
    dest = up;
  }
  if (isRoot(row)) fail(ctx, "validation.precondition_failed", "A root folder stays where it is.");
  if (String(dest.id) !== String(row.parent_id)) {
    mayPutIn(ctx, String(dest.id));
    await staysOnItsComputer(ctx, dest.id);
  }
  keepsArtifact(ctx, row);
  await keepsInAgentFolder(ctx, { type: "folder", id: String(row.id) }, String(row.id), String(dest.id));
  if (String(dest.id) === String(row.id) || underPath(dest, row)) {
    fail(ctx, "validation.precondition_failed", "A folder cannot move into itself.");
  }
  if (nameTaken(ctx, String(dest.id), String(row.name), { kind: "folder", id: String(row.id) })) {
    fail(ctx, "validation.duplicate", "That name is already in this folder.");
  }
  await staysInHeldFolder(ctx, "folder", row.parent_id, dest.id);
  staysWithProject(ctx, row.id, dest.id, row.parent_id);
  const fromParent = isNull(row.parent_id) ? undefined : String(row.parent_id);
  const oldPath = String(row.path);
  const newPath = `${String(dest.path)}/${String(row.name)}`;
  const now = ctx.now();
  ctx.db.run(
    "UPDATE files_folder SET parent_id = ?, path = ?, updated_at = ? WHERE id = ?",
    dest.id,
    newPath,
    now,
    row.id,
  );
  labelCache.delete(ctx);
  rewritePaths(ctx, oldPath, newPath);
  applyScope(ctx, mustFolder(ctx, String(row.id)), scopeOf(dest));
  const payload: { folderId: string; fromParentId?: string; toParentId: string } = {
    folderId: String(row.id),
    toParentId: String(dest.id),
  };
  if (fromParent !== undefined) payload.fromParentId = fromParent;
  ctx.emit("folder.moved", `folder/${String(row.id)}`, payload);
  return { folder: folderOut(ctx, mustFolder(ctx, String(row.id))) };
}

function markTrash(ctx: Ctx, kind: "file" | "folder", id: string, rootId: string, at: number): void {
  if (one(ctx, "SELECT * FROM files_trash WHERE id = ?", id)) return;
  ctx.db.run("INSERT INTO files_trash (id, kind, root_id, deleted_at) VALUES (?, ?, ?, ?)", id, kind, rootId, at);
}

async function folderDelete(ctx: Ctx, input: unknown): Promise<{ deleted: boolean }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const row = mustFolder(ctx, reqStr(ctx, o, "folderId"));
  if (isRoot(row)) fail(ctx, "validation.precondition_failed", "A root folder stays in the tree.");
  if (!isNull(row.deleted_at)) return { deleted: true };
  const now = ctx.now();
  const path = String(row.path);
  const folders = many(ctx, "SELECT * FROM files_folder WHERE deleted_at IS NULL").filter(
    (f) => underPath(f, row) || String(f.path) === path,
  );
  const folderIds = new Set(folders.map((f) => String(f.id)));
  folderIds.add(String(row.id));
  const files = many(ctx, "SELECT * FROM files_file WHERE deleted_at IS NULL").filter((f) =>
    folderIds.has(String(f.folder_id)),
  );
  for (const folder of folders) {
    ctx.db.run("UPDATE files_folder SET deleted_at = ?, updated_at = ? WHERE id = ?", now, now, folder.id);
    markTrash(ctx, "folder", String(folder.id), String(row.id), now);
  }
  if (!folderIds.has(String(row.id)) || !folders.some((f) => String(f.id) === String(row.id))) {
    ctx.db.run("UPDATE files_folder SET deleted_at = ?, updated_at = ? WHERE id = ?", now, now, row.id);
    markTrash(ctx, "folder", String(row.id), String(row.id), now);
  }
  for (const file of files) {
    ctx.db.run("UPDATE files_file SET deleted_at = ?, updated_at = ? WHERE id = ?", now, now, file.id);
    markTrash(ctx, "file", String(file.id), String(row.id), now);
    dropRecent(ctx.db, String(file.id));
  }
  ctx.emit("folder.deleted", `folder/${String(row.id)}`, { folderId: String(row.id) });
  return { deleted: true };
}

async function folderRestore(ctx: Ctx, input: unknown): Promise<{ folder: FolderOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const row = mustFolder(ctx, reqStr(ctx, o, "folderId"));
  if (isNull(row.deleted_at)) return { folder: folderOut(ctx, row) };
  // whatever is in Trash is on the Trash list; closed and not on it is a fresh start's doing (fresh-start-move.ts), and what is saved in there would go with the agent
  if (!one(ctx, "SELECT * FROM files_trash WHERE id = ?", row.id))
    fail(ctx, "validation.precondition_failed", "This folder goes with its agent and can not be brought back.");
  if (!isNull(row.parent_id)) {
    const parent = mustFolder(ctx, String(row.parent_id));
    if (!isNull(parent.deleted_at)) fail(ctx, "validation.precondition_failed", "The parent folder is in Trash.");
    if (nameTaken(ctx, String(parent.id), String(row.name), { kind: "folder", id: String(row.id) })) {
      fail(ctx, "validation.duplicate", "That name is already in this folder.");
    }
  }
  const rows = many(ctx, "SELECT * FROM files_trash WHERE root_id = ?", row.id);
  for (const item of rows) {
    if (String(item.kind) === "file") ctx.db.run("UPDATE files_file SET deleted_at = ? WHERE id = ?", null, item.id);
    else ctx.db.run("UPDATE files_folder SET deleted_at = ? WHERE id = ?", null, item.id);
    ctx.db.run("DELETE FROM files_trash WHERE id = ?", item.id);
  }
  ctx.db.run("UPDATE files_folder SET deleted_at = ? WHERE id = ?", null, row.id);
  ctx.db.run("DELETE FROM files_trash WHERE id = ?", row.id);
  ctx.emit("folder.restored", `folder/${String(row.id)}`, { folderId: String(row.id) });
  return { folder: folderOut(ctx, mustFolder(ctx, String(row.id))) };
}

async function folderSettings(ctx: Ctx, input: unknown): Promise<{ folder: FolderOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const row = liveFolder(ctx, reqStr(ctx, o, "folderId"));
  const review = optBool(ctx, o, "reviewChanges");
  const labelName = optStr(ctx, o, "label");
  const sourceIn = o.source;
  if (
    sourceIn !== undefined &&
    sourceIn !== null &&
    (typeof sourceIn !== "object" ||
      Array.isArray(sourceIn) ||
      typeof (sourceIn as Row).mountId !== "string" ||
      typeof (sourceIn as Row).provider !== "string" ||
      String((sourceIn as Row).provider) === "")
  ) {
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "source" });
  }
  if (review === undefined && labelName === undefined && sourceIn === undefined)
    fail(ctx, "validation.bad_input", "The input is not valid.");
  // every refusal comes before the first write: an unknown label never leaves a changed source behind
  const rank = labelName === undefined ? undefined : LABEL_RANK[labelName];
  if (labelName !== undefined && rank === undefined)
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "label" });
  const fields: string[] = [];
  // the mounts module marks the top of a mount with where it comes from; nothing changes (and nothing is said) when the mark is already there
  const source =
    sourceIn === undefined
      ? undefined
      : sourceIn === null
        ? null
        : { mountId: String((sourceIn as Row).mountId), provider: String((sourceIn as Row).provider) };
  if (
    source !== undefined &&
    (str0(row.source_mount) !== (source?.mountId ?? "") || str0(row.source_provider) !== (source?.provider ?? ""))
  ) {
    ctx.db.run(
      "UPDATE files_folder SET source_mount = ?, source_provider = ? WHERE id = ?",
      source?.mountId ?? null,
      source?.provider ?? null,
      row.id,
    );
    sourceCache.delete(ctx);
    fields.push("source");
  }
  if (review === undefined && labelName === undefined) {
    if (fields.length > 0)
      ctx.emit("folder.settings_changed", `folder/${String(row.id)}`, { folderId: String(row.id), fields });
    return { folder: folderOut(ctx, mustFolder(ctx, String(row.id))) };
  }
  let label = num(row.label);
  let reviewBit = flag(row.review_changes) ? 1 : 0;
  if (review !== undefined) {
    reviewBit = review ? 1 : 0;
    fields.push("reviewChanges");
  }
  if (labelName !== undefined && rank !== undefined) {
    await setFolderLabel(String(row.id), labelName as "public" | "internal" | "confidential" | "restricted");
    labelCache.delete(ctx);
    label = rank;
    fields.push("label");
  }
  const now = ctx.now();
  ctx.db.run(
    "UPDATE files_folder SET review_changes = ?, label = ?, updated_at = ? WHERE id = ?",
    reviewBit,
    label,
    now,
    row.id,
  );
  ctx.emit("folder.settings_changed", `folder/${String(row.id)}`, { folderId: String(row.id), fields });
  return { folder: folderOut(ctx, mustFolder(ctx, String(row.id))) };
}

/** What a string can be: a text type, JSON, or a vector image (SVG is XML). */
const TEXTLIKE_MIME = /^(text\/|application\/json$|image\/svg\+xml$)/;
/** Kinds whose bytes are not a string. */
const BINARY_KINDS: ReadonlySet<string> = new Set([
  "image",
  "spreadsheet",
  "pdf",
  "document",
  "presentation",
  "video",
  "audio",
  "archive",
]);
/** ... except the ones that are text on disk. */
const TEXT_EXT = new Set(["svg", "csv", "tsv"]);

function chosenKind(ctx: Ctx, given: string | undefined, name: string, mime: string): string {
  if (given === undefined) return guessKind(name, mime);
  if (!KINDS.has(given)) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "kind" });
  return given;
}

/** What one file needs before it is written: the content read, checked and hashed. No write happens here (it awaits), so a batch can prepare every file first and then write them all in one transaction. */
interface PreparedFile {
  name: string;
  content: Content;
  mime: string;
  kind: string;
  plain?: Uint8Array;
  hash?: string;
}

/** `textIsText`: a string is a text file whatever its name says (the batch call, which makes whole files from text). A single files.create keeps the name's kind: a mount makes a placeholder of text under the name of a document, and it opens in the document viewer. */
async function prepareFile(ctx: Ctx, o: Record<string, unknown>, textIsText = false): Promise<PreparedFile> {
  const name = cleanName(ctx, reqStr(ctx, o, "name"));
  const content = parseContent(ctx, o.content);
  let mime = optStr(ctx, o, "mime") ?? guessMime(name, content.kind === "text" || content.kind === "empty");
  // text is text: a string written to report.pdf or data.xlsx is not a PDF or a workbook, so the name picks among the text types only and the kind comes from the content
  const givenKind = optStr(ctx, o, "kind");
  const textBody = textIsText && content.kind === "text";
  if (textBody && optStr(ctx, o, "mime") === undefined && !TEXTLIKE_MIME.test(mime)) mime = "text/plain";
  let kind = chosenKind(ctx, givenKind, name, mime);
  if (textBody && givenKind === undefined && BINARY_KINDS.has(kind) && !TEXT_EXT.has(extOf(name))) kind = "text";
  const out: PreparedFile = { name, content, mime, kind };
  if (content.kind !== "blob") {
    const plain = plainOf(ctx, content) ?? new Uint8Array();
    checkPlainSize(ctx, plain);
    out.plain = plain;
    out.hash = await sha256(plain);
  }
  return out;
}

/** One prepared file into a folder: the name taken, the content stored, the version made and the events said. Synchronous: a batch holds all its files in one transaction. */
function writeFile(ctx: Ctx, folder: Row, p: PreparedFile, taken?: Set<string>): { file: FileOut } {
  let name = p.name;
  // an agent that makes a file whose name is taken never replaces what is there: the new file is "name (2)" and the answer carries its name (a person is told the name is taken)
  if (ctx.principal.kind === "agent")
    name = freeName(name, (n) => nameTaken(ctx, String(folder.id), n) || (taken?.has(n) ?? false));
  if (nameTaken(ctx, String(folder.id), name) || taken?.has(name))
    fail(ctx, "validation.duplicate", "That name is already in this folder.");
  guardPolicyName(ctx, name);
  taken?.add(name);
  let blob: { blobId: string; size: number; mime: string };
  if (p.plain !== undefined && p.hash !== undefined) {
    const stored = blobForHashed(ctx, p.plain, p.hash, p.mime);
    blob = { blobId: stored.id, size: stored.size, mime: p.mime };
  } else {
    const c = p.content as Extract<Content, { kind: "blob" }>;
    const row = one(ctx, "SELECT * FROM files_blob WHERE id = ?", c.blobId);
    if (!row) fail(ctx, "validation.not_found", "That blob is not in the store.", { blobId: c.blobId });
    const storedMime = !isNull(row.mime) && String(row.mime).length > 0 ? String(row.mime) : p.mime;
    blob = { blobId: String(row.id), size: num(row.size), mime: p.mime || storedMime };
  }
  const kind = p.kind;
  const id = nid(ctx, "fil");
  const now = ctx.now();
  ctx.db.run(
    "INSERT INTO files_file (id, folder_id, name, kind, mime, size, blob, owner, source_mount, created_at, updated_by, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    folder.id,
    name,
    kind,
    blob.mime,
    blob.size,
    blob.blobId,
    ctx.principal.id,
    null,
    now,
    ctx.principal.id,
    1,
    now,
    null,
  );
  const versionId = addVersion(ctx, id, 1, blob.blobId, undefined, undefined);
  noteOpen(ctx, id);
  ctx.emit("file.created", `file/${id}`, { fileId: id, folderId: String(folder.id), name, kind, by: ctx.principal.id });
  ctx.emit("file.version_added", `file/${id}`, { fileId: id, versionId, n: 1, by: ctx.principal.id });
  ctx.log.info("files.create", { fileId: id, folderId: String(folder.id), bytes: blob.size });
  return { file: fileOutC(ctx, mustFile(ctx, id)) };
}

/** One file into a folder. The caller has read the folder. */
/** A folder added from a computer with no copy here (a live only local mount): what is added in Vyre would never reach it, so nothing is added. */
async function staysOnItsComputer(ctx: Ctx, folderId: unknown): Promise<void> {
  const from = sourceOfFolder(ctx, String(folderId));
  if (from?.provider !== "Local folder") return;
  let mount: { kind?: unknown; mode?: unknown } | undefined;
  try {
    mount = ((await ctx.call("mounts.get", { mountId: from.mountId })) as { mount?: { kind?: unknown; mode?: unknown } }).mount;
  } catch {
    return; // a mount that is gone: the folder is an ordinary one again
  }
  if (mount?.kind === "local" && mount.mode === "live_only")
    fail(ctx, "validation.precondition_failed", "This folder stays on your computer. Add files there.");
}

async function createFileIn(ctx: Ctx, folder: Row, o: Record<string, unknown>): Promise<{ file: FileOut }> {
  await staysOnItsComputer(ctx, folder.id);
  return writeFile(ctx, folder, await prepareFile(ctx, o));
}

async function filesCreate(ctx: Ctx, input: unknown): Promise<{ file: FileOut; changesetId?: string }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const folder = liveFolder(ctx, reqStr(ctx, o, "folderId"));
  return createFileIn(ctx, folder, o);
}

/** Many files into one folder in one call: one transaction, one commit, one update of who may see what (the access rebuild runs once, not once for each file). All or none: a name taken or a content refused stops the call and nothing is made. */
const CREATE_MANY_MAX = 200;
const CREATE_MANY_BYTES = 25 * 1024 * 1024;
async function filesCreateMany(ctx: Ctx, input: unknown): Promise<{ files: FileOut[] }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const folder = liveFolder(ctx, reqStr(ctx, o, "folderId"));
  const list = o["files"];
  if (!Array.isArray(list) || list.length === 0 || list.length > CREATE_MANY_MAX)
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "files" });
  // Everything is read, checked and hashed first (that awaits and writes nothing); a call that adds up to more than 25 MB is refused here, before anything is written
  await staysOnItsComputer(ctx, folder.id);
  const prepared: PreparedFile[] = [];
  let total = 0;
  for (const one of list as unknown[]) {
    const p = await prepareFile(ctx, rec(ctx, one), true);
    total += p.plain?.byteLength ?? 0;
    if (total > CREATE_MANY_BYTES)
      fail(
        ctx,
        "validation.too_large",
        "The files in one call add up to more than 25 MB. Send them in smaller groups of files.",
      );
    prepared.push(p);
  }
  // then every file is written in one transaction: a name that is taken, or any other refusal, rolls back the files, versions and stored content of the whole call
  const taken = new Set<string>();
  const write = (): FileOut[] => prepared.map((p) => writeFile(ctx, folder, p, taken).file);
  const batch = ctx.db.batch;
  // all or none is the contract of this call: without a transaction it would be best effort, so the call is refused rather than written piece by piece
  if (!batch)
    fail(
      ctx,
      "internal.unexpected",
      "This server cannot add several files in one step, so nothing was added. Add them one at a time.",
    );
  const files = batch.call(ctx.db, write);
  return { files };
}

async function filesWrite(
  ctx: Ctx,
  input: unknown,
): Promise<{ file: FileOut; versionId?: string; changesetId?: string }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const fileId0 = reqStr(ctx, o, "fileId");
  const base = optInt(ctx, o, "baseVersion");
  // a write that names the version it was based on, to a file of a connected folder: the provider is asked first, so a change made there since the writer read it is brought in and the write is refused
  // ("The file changed since it was read.") rather than sent on over it
  if (base !== undefined) {
    liveFile(ctx, fileId0);
    try {
      await openAtProvider(ctx, fileId0, true);
    } catch {
      /* the provider cannot be asked just now: the write goes on, and the push is conditional on the revision it was based on */
    }
  }
  const file = liveFile(ctx, fileId0);
  if (base !== undefined && base !== num(file.version)) {
    fail(ctx, "validation.version_conflict", "The file changed since it was read.");
  }
  const reason = optStr(ctx, o, "reason");
  const content = parseContent(ctx, o.content);
  if (content.kind === "empty" && o.content === undefined)
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "content" });
  await guardAgentSettings(ctx, file);
  const mime = String(file.mime);
  const blob = await resolveBlob(ctx, content, mime);
  // content fetched from a provider arrives as a blob of the generic type; the file's own type is what the blob is served and previewed as
  if (
    content.kind === "blob" &&
    mime !== "" &&
    mime !== "application/octet-stream" &&
    String(file.kind) !== "google_native"
  ) {
    const held = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blob.blobId);
    if (held && (isNull(held.mime) || String(held.mime) === "" || String(held.mime) === "application/octet-stream"))
      ctx.db.run("UPDATE files_blob SET mime = ? WHERE id = ?", mime, blob.blobId);
  }
  // The awaits above let another write on this file land. From here to the update there is no await: read the row again, check the base against what is there now, and take the next number from it.
  const current = liveFile(ctx, String(file.id));
  if (base !== undefined && base !== num(current.version)) {
    fail(ctx, "validation.version_conflict", "The file changed since it was read.");
  }
  const n = num(current.version) + 1;
  const now = ctx.now();
  ctx.db.run(
    "UPDATE files_file SET blob = ?, size = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    blob.blobId,
    blob.size,
    n,
    now,
    ctx.principal.id,
    file.id,
  );
  // a Google-native file made before it kept Google's type (it read as text/plain) takes it from its first export
  if (String(file.kind) === "google_native" && !mime.startsWith(GOOGLE_NATIVE)) {
    const native = nativeOfExport(contentMime(ctx, { kind: "google_native", blob: blob.blobId }));
    if (native !== undefined) ctx.db.run("UPDATE files_file SET mime = ? WHERE id = ?", native, file.id);
  }
  const versionId = addVersion(ctx, String(file.id), n, blob.blobId, reason, undefined);
  noteOpen(ctx, String(file.id));
  const payload: { fileId: string; versionId: string; n: number; by: string; reason?: string } = {
    fileId: String(file.id),
    versionId,
    n,
    by: ctx.principal.id,
  };
  if (reason !== undefined) payload.reason = reason;
  ctx.emit("file.version_added", `file/${String(file.id)}`, payload);
  ctx.log.info("files.write", { fileId: String(file.id), version: n, bytes: blob.size });
  return { file: fileOutC(ctx, mustFile(ctx, String(file.id))), versionId };
}

/**
 * A policy file (lib/policy-files.ts) is written, made, renamed to or copied by an agent, an outside actor or a tenant's service only with a person's yes: ctx.approvedBy is the person who released
 * the held call, and it carries down to every call that call makes. The door holds these routes already; this is the check at the write itself, so a route nobody listed cannot change the settings
 * unheld. Host services and people are never refused here.
 */
export function guardPolicyName(ctx: Ctx, name: string, fileId?: string): void {
  const p = ctx.principal;
  // A call made by one of the settings writers (lib/policy-files.ts: agents.create, agents.update and the others whose job is an agent's settings) was cleared by that capability's own Gate, whether a person
  // released it (approvedBy), a standing rule or the setup grant did. Every other call, direct or made by any other capability, needs a person's yes on this write.
  if (!isPolicyFile(name) || ctx.approvedBy !== undefined || ((ctx.depth ?? 0) > 0 && isSettingsWriter(ctx.callerCap))) return;
  if (p.kind === "person" || isHostOwnService(p)) return;
  fail(ctx, "permission.no_grant", "This file holds an agent's tools, keys and limits. A person has to say yes before an agent changes it. Nothing was saved.", {
    ...(fileId === undefined ? {} : { fileId }),
    reason: "agent_settings",
  });
}

/**
 * agent.toml in an agent's folder is that agent's settings: saving it changes the model the agent runs, the Vault keys it holds, the tools it may use and what it may spend. So a new version of a file
 * named agent.toml is written only by someone who may change that agent's settings, the same right agents.update takes (a person with Edit on the agent, or one of the Space's own agents acting for one;
 * never an outside agent). The agents module answers that, asked as the writer, before anything is written: refusing here means the file never holds settings its writer could not set, so the text in
 * Files and what the agent runs never part. A Space without the agents module has nothing that reads the file as settings, so the write goes on.
 */
export async function guardAgentSettings(ctx: Ctx, file: Row): Promise<void> {
  guardPolicyName(ctx, String(file.name), String(file.id));
  if (String(file.name) !== "agent.toml") return;
  const fileId = String(file.id);
  let answer: { agentId?: unknown; allowed?: unknown; reason?: unknown; message?: unknown } | null;
  try {
    answer = (await ctx.call("agents.config.may_save", { fileId })) as typeof answer;
  } catch (e) {
    const code = (e as { error?: { code?: unknown } } | null)?.error?.code ?? (e as { code?: unknown } | null)?.code;
    if (code === "internal.not_implemented" || code === "validation.unknown_capability") return;
    fail(
      ctx,
      "permission.no_grant",
      "agent.toml is this agent's settings, and Vyre could not check that you may change them. Nothing was saved. Try again.",
      { fileId, reason: "agent_settings" },
    );
  }
  if (answer?.allowed !== false) return;
  fail(
    ctx,
    "permission.no_grant",
    typeof answer.message === "string" && answer.message !== ""
      ? answer.message
      : "agent.toml is this agent's settings, and you may not change them. Nothing was saved.",
    {
      fileId,
      reason: "agent_settings",
      ...(typeof answer.agentId === "string" ? { agentId: answer.agentId } : {}),
      ...(typeof answer.reason === "string" ? { why: answer.reason } : {}),
    },
  );
}

/** The two files an agent is made of. They stay in the agent's own folder under their own names: renaming, moving or deleting either would leave an agent with no configuration or no instructions. */
const AGENT_OWN_FILES = new Set(["AGENT.md", "agent.toml"]);

/** Refuse to delete, move or rename AGENT.md or agent.toml in an agent's home folder (Agents/<name>, made for the agent). Editing them stays open; deleting the agent takes the folder with it. */
export function guardAgentFile(ctx: Ctx, file: Row, doing: "delete" | "move" | "rename"): void {
  const name = String(file.name);
  if (!AGENT_OWN_FILES.has(name)) return;
  const home = many(ctx, "SELECT id, parent_id, system_key FROM files_folder WHERE id = ?", String(file.folder_id))[0];
  if (!home) return;
  // the agent's own folder carries the agent as its subject (system_key agent:<id>). A folder made before that has no key: it counts only when it sits straight under the Agents root and holds both files,
  // so a person's folder dropped into Agents/ with an AGENT.md of its own is just a folder.
  let isHome = typeof home.system_key === "string" && /^agent:[^:]+$/.test(home.system_key);
  if (!isHome && home.system_key == null && typeof home.parent_id === "string") {
    const parent = many(ctx, "SELECT root_key FROM files_folder WHERE id = ?", home.parent_id)[0];
    if (parent?.root_key === "agents") {
      const names = many(
        ctx,
        "SELECT name FROM files_file WHERE folder_id = ? AND deleted_at IS NULL",
        String(home.id),
      ).map((r) => String(r.name));
      isHome = AGENT_OWN_FILES.size === [...AGENT_OWN_FILES].filter((n) => names.includes(n)).length;
    }
  }
  if (!isHome) return;
  fail(
    ctx,
    "validation.precondition_failed",
    `${name} is part of the agent, so it cannot be ${doing === "delete" ? "deleted" : doing === "move" ? "moved" : "renamed"}. Edit it, or delete the agent to remove its folder.`,
    { fileId: String(file.id), name, reason: "agent_file" },
  );
}

async function filesRename(ctx: Ctx, input: unknown): Promise<{ file: FileOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = liveFile(ctx, reqStr(ctx, o, "fileId"));
  guardAgentFile(ctx, file, "rename");
  const name = cleanName(ctx, reqStr(ctx, o, "name"));
  const from = String(file.name);
  if (name === from) return { file: fileOutC(ctx, file) };
  guardPolicyName(ctx, name, String(file.id));
  if (nameTaken(ctx, String(file.folder_id), name, { kind: "file", id: String(file.id) })) {
    fail(ctx, "validation.duplicate", "That name is already in this folder.");
  }
  const now = ctx.now();
  ctx.db.run(
    "UPDATE files_file SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    name,
    now,
    ctx.principal.id,
    file.id,
  );
  noteOpen(ctx, String(file.id));
  ctx.emit("file.renamed", `file/${String(file.id)}`, { fileId: String(file.id), from, to: name });
  return { file: fileOutC(ctx, mustFile(ctx, String(file.id))) };
}

async function filesMove(ctx: Ctx, input: unknown): Promise<{ file: FileOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = liveFile(ctx, reqStr(ctx, o, "fileId"));
  guardAgentFile(ctx, file, "move");
  const dest = liveFolder(ctx, reqStr(ctx, o, "toFolderId"));
  const nextName = optStr(ctx, o, "name");
  const name = nextName === undefined ? String(file.name) : cleanName(ctx, nextName);
  const fromFolder = String(file.folder_id);
  if (fromFolder === String(dest.id) && name === String(file.name)) return { file: fileOutC(ctx, file) };
  if (fromFolder !== String(dest.id)) {
    mayPutIn(ctx, String(dest.id));
    await staysOnItsComputer(ctx, dest.id);
  }
  guardPolicyName(ctx, name, String(file.id));
  await keepsInAgentFolder(ctx, { type: "file", id: String(file.id) }, fromFolder, String(dest.id));
  await staysInHeldFolder(ctx, "file", fromFolder, dest.id);
  staysWithProject(ctx, file.id, dest.id, fromFolder);
  if (nameTaken(ctx, String(dest.id), name, { kind: "file", id: String(file.id) })) {
    fail(ctx, "validation.duplicate", "That name is already in this folder.");
  }
  const now = ctx.now();
  ctx.db.run(
    "UPDATE files_file SET folder_id = ?, name = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    dest.id,
    name,
    now,
    ctx.principal.id,
    file.id,
  );
  noteOpen(ctx, String(file.id));
  ctx.emit("file.moved", `file/${String(file.id)}`, {
    fileId: String(file.id),
    fromFolderId: fromFolder,
    toFolderId: String(dest.id),
  });
  if (name !== String(file.name))
    ctx.emit("file.renamed", `file/${String(file.id)}`, { fileId: String(file.id), from: String(file.name), to: name });
  return { file: fileOutC(ctx, mustFile(ctx, String(file.id))) };
}

async function filesCopy(ctx: Ctx, input: unknown): Promise<{ file: FileOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const sourceId = reqStr(ctx, o, "fileId");
  // The pipeline authorized the destination folder; the file being copied is another item, and the copy carries its contents into a place the caller can write. Only an explicit allow on the source copies it (P-SEC_07).
  if (
    typeof ctx.authorize !== "function" ||
    ctx.authorize({ perm: null, level: "view" }, { type: "file", id: sourceId }).effect !== "allow"
  ) {
    fail(ctx, "permission.no_grant", "You cannot copy a file you cannot open.", { fileId: sourceId });
  }
  const file = liveFile(ctx, sourceId);
  const dest = liveFolder(ctx, reqStr(ctx, o, "toFolderId"));
  const name = cleanName(ctx, optStr(ctx, o, "name") ?? String(file.name));
  guardPolicyName(ctx, name);
  await staysOnItsComputer(ctx, dest.id);
  if (nameTaken(ctx, String(dest.id), name)) fail(ctx, "validation.duplicate", "That name is already in this folder.");
  const id = nid(ctx, "fil");
  const now = ctx.now();
  ctx.db.run(
    "INSERT INTO files_file (id, folder_id, name, kind, mime, size, blob, owner, source_mount, created_at, updated_by, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    dest.id,
    name,
    file.kind,
    file.mime,
    file.size,
    file.blob,
    ctx.principal.id,
    null,
    now,
    ctx.principal.id,
    1,
    now,
    null,
  );
  const versionId = addVersion(ctx, id, 1, String(file.blob), undefined, undefined);
  noteOpen(ctx, id);
  ctx.emit("file.created", `file/${id}`, {
    fileId: id,
    folderId: String(dest.id),
    name,
    kind: String(file.kind),
    by: ctx.principal.id,
  });
  ctx.emit("file.version_added", `file/${id}`, { fileId: id, versionId, n: 1, by: ctx.principal.id });
  return { file: fileOutC(ctx, mustFile(ctx, id)) };
}

async function filesDelete(ctx: Ctx, input: unknown): Promise<{ deleted: boolean }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = mustFile(ctx, reqStr(ctx, o, "fileId"));
  if (!isNull(file.deleted_at)) return { deleted: true };
  guardAgentFile(ctx, file, "delete");
  fileToTrash(ctx, String(file.id), String(file.folder_id));
  return { deleted: true };
}

/** One file goes to Trash by itself. Who may do that is settled by the caller. */
export function fileToTrash(ctx: Ctx, fileId: string, folderId: string): void {
  const now = ctx.now();
  ctx.db.run("UPDATE files_file SET deleted_at = ?, updated_at = ? WHERE id = ?", now, now, fileId);
  markTrash(ctx, "file", fileId, fileId, now);
  dropRecent(ctx.db, fileId);
  ctx.emit("file.deleted", `file/${fileId}`, { fileId, folderId });
}

async function filesRestore(ctx: Ctx, input: unknown): Promise<{ file: FileOut }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = mustFile(ctx, reqStr(ctx, o, "fileId"));
  guardPolicyName(ctx, String(file.name), String(file.id));
  const toFolderId = optStr(ctx, o, "toFolderId");
  let folderId = String(file.folder_id);
  if (toFolderId !== undefined) {
    liveFolder(ctx, toFolderId);
    folderId = toFolderId;
  } else {
    const parent = mustFolder(ctx, folderId);
    if (!isNull(parent.deleted_at)) fail(ctx, "validation.precondition_failed", "The parent folder is in Trash.");
  }
  // bringing back into another folder is a move: only for something in the Trash, and by the rule for taking out of an agent's folder
  const elsewhere = folderId !== String(file.folder_id);
  if (elsewhere) {
    if (isNull(file.deleted_at) && isNull(mustFolder(ctx, String(file.folder_id)).deleted_at))
      fail(ctx, "validation.precondition_failed", "That file is not in the Trash. Move it instead.");
    await keepsInAgentFolder(ctx, { type: "file", id: String(file.id) }, String(file.folder_id), folderId);
    await staysInHeldFolder(ctx, "file", file.folder_id, folderId);
    staysWithProject(ctx, file.id, folderId, file.folder_id);
  }
  if (!isNull(file.deleted_at) && nameTaken(ctx, folderId, String(file.name), { kind: "file", id: String(file.id) })) {
    fail(ctx, "validation.duplicate", "That name is already in this folder.");
  }
  const now = ctx.now();
  ctx.db.run(
    "UPDATE files_file SET deleted_at = ?, folder_id = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    null,
    folderId,
    now,
    ctx.principal.id,
    file.id,
  );
  ctx.db.run("DELETE FROM files_trash WHERE id = ?", file.id);
  noteOpen(ctx, String(file.id));
  ctx.emit("file.restored", `file/${String(file.id)}`, {
    fileId: String(file.id),
    folderId,
    ...(elsewhere ? { movedTo: folderId } : {}),
  });
  return { file: fileOutC(ctx, mustFile(ctx, String(file.id))) };
}

const noTable = (e: unknown): boolean =>
  /no such (table|column)|unsupported sql|is not a table/i.test(e instanceof Error ? e.message : String(e));
function tryMany(ctx: Ctx, sql: string, ...a: unknown[]): Row[] {
  try {
    return many(ctx, sql, ...a);
  } catch (e) {
    if (noTable(e)) return [];
    throw e;
  }
}
function tryDelete(ctx: Ctx, table: string, col: string, id: string): void {
  try {
    ctx.db.run(`DELETE FROM ${table} WHERE ${col} = ?`, id);
  } catch (e) {
    if (!noTable(e)) throw e;
  }
}

function purgeFile(ctx: Ctx, file: Row): void {
  const versions = many(ctx, "SELECT * FROM files_file_version WHERE file_id = ?", file.id);
  const blobs = versions.map((v) => String(v.blob));
  ctx.db.run("DELETE FROM files_file_version WHERE file_id = ?", file.id);
  for (const blobId of blobs) releaseRef(ctx, blobId);
  ctx.db.run("DELETE FROM files_file WHERE id = ?", file.id);
  ctx.db.run("DELETE FROM files_trash WHERE id = ?", file.id);
  dropRecent(ctx.db, String(file.id));
  // what hung on the file goes with it (F77): its comments, marks, markup, review requests, redaction requests, stars, links, and the changesets that only touched it
  const touched = tryMany(ctx, "SELECT * FROM files_changeset_file WHERE file_id = ?", file.id).map((r) =>
    String(r.changeset_id),
  );
  for (const [table, col] of [
    ["files_comment", "file_id"],
    ["files_markup", "file_id"],
    ["files_mark", "target_id"],
    ["files_review", "file_id"],
    ["files_review_kept", "file_id"],
    ["files_redact_request", "file_id"],
    ["files_star", "file_id"],
    ["files_external_link", "file_id"],
    ["files_sheet_ids", "file_id"],
    ["files_changeset_comment", "file_id"],
    ["files_changeset_file", "file_id"],
    ["files_agent_access", "target_id"],
  ] as const)
    tryDelete(ctx, table, col, String(file.id));
  for (const cs of touched)
    if (tryMany(ctx, "SELECT * FROM files_changeset_file WHERE changeset_id = ?", cs).length === 0) {
      tryDelete(ctx, "files_changeset_comment", "changeset_id", cs);
      tryDelete(ctx, "files_changeset_review", "changeset_id", cs);
      tryDelete(ctx, "files_changeset", "id", cs);
    }
  ctx.emit("file.purged", `file/${String(file.id)}`, { fileId: String(file.id) });
}

async function filesPurge(ctx: Ctx, input: unknown): Promise<{ purged: boolean }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = mustFile(ctx, reqStr(ctx, o, "fileId"));
  if (isNull(file.deleted_at))
    fail(ctx, "validation.precondition_failed", "Move the file to Trash before deleting it for good.");
  await refuseHeld(ctx, [fileHoldItem(ctx, file)], "file");
  purgeFile(ctx, file);
  return { purged: true };
}

/** How many bytes the files under a folder hold, every version counted (what deleting it for good frees). */
export function folderTreeBytes(ctx: Ctx, folderId: string): number {
  let bytes = 0;
  const walk = (id: string): void => {
    for (const f of tryMany(ctx, "SELECT * FROM files_file WHERE folder_id = ?", id))
      for (const v of tryMany(ctx, "SELECT * FROM files_file_version WHERE file_id = ?", f.id)) {
        const b = one(ctx, "SELECT * FROM files_blob WHERE id = ?", v.blob);
        bytes += b ? num(b.size) : 0;
      }
    for (const c of tryMany(ctx, "SELECT * FROM files_folder WHERE parent_id = ?", id)) walk(String(c.id));
  };
  walk(folderId);
  return bytes;
}

/** Delete for good (F77): a folder with everything in it, every version, its Trash copy and its blobs, whether or not it is in Trash. The agents job calls this for an agent's own folder; a second call finds nothing. */
export function eraseFolderTree(ctx: Ctx, folderId: string, agentId: string): number {
  const folder = one(ctx, "SELECT * FROM files_folder WHERE id = ?", folderId);
  if (!folder) return 0;
  // the stored folder id is trusted only when the folder says it is this agent's own (system_key agent:<id>): any other folder is left alone
  if (String(folder.system_key ?? "") !== `agent:${agentId}`) return 0;
  const before = many(ctx, "SELECT id FROM files_file").length;
  purgeFolderRow(ctx, folder);
  return before - many(ctx, "SELECT id FROM files_file").length;
}

/** A folder in Trash deleted for good: every file and folder under it, with versions and Trash copies. */
function purgeTrashedFolder(ctx: Ctx, folder: Row): void {
  const id = String(folder.id);
  purgeFolderRow(ctx, folder);
  ctx.emit("folder.purged", `folder/${id}`, { folderId: id });
}

/** Is this folder, or any folder under it, an agent's own folder? An agent is erased by its own Delete for good (agents.delete_for_good, and the Trash clock), never by emptying Trash or purging a folder (F77). */
function holdsAgentFolder(ctx: Ctx, folder: Row): boolean {
  const key = isNull(folder.system_key) ? "" : String(folder.system_key);
  if (/^agent:/.test(key)) return true;
  return many(ctx, "SELECT * FROM files_folder WHERE parent_id = ?", folder.id).some((c) => holdsAgentFolder(ctx, c));
}

async function folderPurge(ctx: Ctx, input: unknown): Promise<{ purged: boolean }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const folder = one(ctx, "SELECT * FROM files_folder WHERE id = ?", reqStr(ctx, o, "folderId"));
  if (!folder) fail(ctx, "validation.not_found", "That folder does not exist.");
  if (isNull(folder.deleted_at))
    fail(ctx, "validation.precondition_failed", "Move the folder to Trash before deleting it for good.");
  if (holdsAgentFolder(ctx, folder))
    fail(ctx, "validation.precondition_failed", "An agent is deleted from its own page in Trash.", {
      reason: "agent_folder",
    });
  await refuseHeld(ctx, folderHoldItems(ctx, folder), "folder");
  purgeTrashedFolder(ctx, folder);
  return { purged: true };
}

function purgeFolderRow(ctx: Ctx, folder: Row): void {
  const files = many(ctx, "SELECT * FROM files_file WHERE folder_id = ?", folder.id);
  for (const file of files) purgeFile(ctx, file);
  const children = many(ctx, "SELECT * FROM files_folder WHERE parent_id = ?", folder.id);
  for (const child of children) purgeFolderRow(ctx, child);
  ctx.db.run("DELETE FROM files_folder WHERE id = ?", folder.id);
  ctx.db.run("DELETE FROM files_trash WHERE id = ?", folder.id);
}

async function trashEmpty(ctx: Ctx, input: unknown): Promise<{ purged: number }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const older = optInt(ctx, o, "olderThanDays");
  if (older !== undefined && older < 0)
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: "olderThanDays" });
  const cutoff = older === undefined ? Number.POSITIVE_INFINITY : older * 24 * 60 * 60 * 1000;
  const rows = many(ctx, "SELECT * FROM files_trash").filter(
    (row) =>
      String(row.id) === String(row.root_id) &&
      (older === undefined || ctx.now() - num(row.deleted_at) >= cutoff),
  );
  // what is on legal hold stays in Trash, a folder whole when anything in it is held; the rest goes. Asked once, for all of it, before anything goes
  const inRow = new Map(rows.map((row) => [String(row.id), holdItemsOf(ctx, row)]));
  const { held } = await heldAmong(ctx, [...inRow.values()].flat());
  let purged = 0;
  let kept = 0;
  let gone = 0;
  for (const row of rows) {
    if (inRow.get(String(row.id))?.some((i) => held.has(i.id))) {
      kept += 1;
      continue;
    }
    if (String(row.kind) === "file") {
      const file = one(ctx, "SELECT * FROM files_file WHERE id = ?", row.id);
      if (!file) {
        ctx.db.run("DELETE FROM files_trash WHERE id = ?", row.id);
        continue;
      }
      purgeFile(ctx, file);
      purged += 1;
      gone += 1;
    } else {
      const folder = one(ctx, "SELECT * FROM files_folder WHERE id = ?", row.id);
      if (!folder) {
        ctx.db.run("DELETE FROM files_trash WHERE id = ?", row.id);
        continue;
      }
      if (holdsAgentFolder(ctx, folder)) continue; // an agent in Trash stays until its own Delete for good or the Trash clock
      const before = many(ctx, "SELECT * FROM files_file");
      purgeTrashedFolder(ctx, folder);
      const after = new Set(many(ctx, "SELECT * FROM files_file").map((f) => String(f.id)));
      purged += before.filter((f) => !after.has(String(f.id))).length;
      gone += 1;
    }
  }
  if (kept > 0 && gone === 0) onHold(ctx, kept === 1 ? "item" : "Trash");
  return { purged };
}
/** What a hold may be on, for one row of Trash. */
function holdItemsOf(ctx: Ctx, row: Row): HoldItem[] {
  if (String(row.kind) === "file") {
    const file = one(ctx, "SELECT * FROM files_file WHERE id = ?", row.id);
    return file ? [fileHoldItem(ctx, file)] : [];
  }
  const folder = one(ctx, "SELECT * FROM files_folder WHERE id = ?", row.id);
  return folder ? folderHoldItems(ctx, folder) : [];
}

async function filesVersions(
  ctx: Ctx,
  input: unknown,
): Promise<{ versions: { versionId: string; n: number; by: string; at: number; reason?: string; name?: string }[] }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = openableFile(ctx, reqStr(ctx, o, "fileId"));
  const all = versionsOf(ctx, String(file.id));
  const hidden = await hiddenVersions(ctx, file as never);
  const rows = all.filter((v) => !hidden(v.n));
  return { versions: rows.map(versionOut) };
}

async function filesRestoreVersion(ctx: Ctx, input: unknown): Promise<{ file: FileOut; versionId: string }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = liveFile(ctx, reqStr(ctx, o, "fileId"));
  const versionId = reqStr(ctx, o, "versionId");
  const version = one(ctx, "SELECT * FROM files_file_version WHERE id = ?", versionId);
  if (!version || String(version.file_id) !== String(file.id))
    fail(ctx, "validation.not_found", "That version is not on this file.", { versionId });
  await guardAgentSettings(ctx, file);
  await keepsOldPages(ctx, file as never, version.n);
  const n = num(liveFile(ctx, String(file.id)).version) + 1; // read again after the await: a write may have landed
  const blobId = String(version.blob);
  const now = ctx.now();
  const blob = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blobId);
  const size = blob ? num(blob.size) : num(file.size);
  ctx.db.run(
    "UPDATE files_file SET blob = ?, size = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    blobId,
    size,
    n,
    now,
    ctx.principal.id,
    file.id,
  );
  const nextId = addVersion(ctx, String(file.id), n, blobId, "restore", undefined);
  noteOpen(ctx, String(file.id));
  ctx.emit("file.version_added", `file/${String(file.id)}`, {
    fileId: String(file.id),
    versionId: nextId,
    n,
    by: ctx.principal.id,
    reason: "restore",
  });
  return { file: fileOutC(ctx, mustFile(ctx, String(file.id))), versionId: nextId };
}

async function filesNameVersion(ctx: Ctx, input: unknown): Promise<{ ok: boolean }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const file = mustFile(ctx, reqStr(ctx, o, "fileId"));
  const versionId = reqStr(ctx, o, "versionId");
  const version = one(ctx, "SELECT * FROM files_file_version WHERE id = ?", versionId);
  if (!version || String(version.file_id) !== String(file.id))
    fail(ctx, "validation.not_found", "That version is not on this file.", { versionId });
  const name = optStr(ctx, o, "name");
  const reason = optStr(ctx, o, "reason");
  if (name === undefined && reason === undefined) fail(ctx, "validation.bad_input", "The input is not valid.");
  const nextName = name === undefined ? version.name : name;
  const nextReason = reason === undefined ? version.reason : reason;
  ctx.db.run(
    "UPDATE files_file_version SET name = ?, reason = ?, updated_at = ? WHERE id = ?",
    nextName ?? null,
    nextReason ?? null,
    ctx.now(),
    version.id,
  );
  return { ok: true };
}

function token(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** How long bytes that went up wait to be filed before they are deleted. */
const PENDING_MS = 24 * 60 * 60 * 1000;

/** Takes an upload back: its bytes too, unless a file already holds them. */
function forgetUpload(ctx: Ctx, blobId: string): void {
  const blob = one(ctx, "SELECT * FROM files_blob WHERE id = ?", blobId);
  // no blob row yet: the pieces of a big file that never finished
  if (!blob || (num(blob.refs) === 0 && !one(ctx, "SELECT * FROM files_file_version WHERE blob = ?", blobId))) dropBlob(ctx, blobId);
  ctx.db.run("DELETE FROM files_upload WHERE id = ?", blobId);
}

function sweepUploads(ctx: Ctx, now: number): void {
  const before = now - PENDING_MS;
  for (const row of many(ctx, "SELECT * FROM files_upload")) if (num(row.created_at) < before) forgetUpload(ctx, String(row.id));
}

/** The person took the file away before sending it. Someone else's upload, or none: nothing happens, and the answer does not say which. */
async function uploadDrop(ctx: Ctx, input: unknown): Promise<{ ok: true }> {
  ensureReady(ctx);
  const blobId = optStr(ctx, rec(ctx, input), "blobId");
  if (blobId === undefined) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "blobId" });
  const up = one(ctx, "SELECT * FROM files_upload WHERE id = ?", blobId);
  if (up && String(up.actor) === ctx.principal.id) forgetUpload(ctx, blobId);
  return { ok: true };
}

async function uploadUrl(ctx: Ctx, input: unknown): Promise<{ blobId: string; url: string; expiresAt: number }> {
  ensureReady(ctx);
  const o = rec(ctx, input);
  const size = optInt(ctx, o, "size");
  if (size === undefined || size < 0) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "size" });
  if (size > STREAM_BYTES) fail(ctx, "validation.too_large", "This file is over the size limit.");
  const mime = optStr(ctx, o, "mime") ?? null;
  const now = ctx.now();
  sweepUploads(ctx, now);
  if (size > MAX_UPLOAD) {
    const mine = many(ctx, "SELECT * FROM files_upload WHERE actor = ?", ctx.principal.id);
    const going = mine.reduce((sum, row) => sum + (num(row.size) > MAX_UPLOAD ? num(row.size) : 0), 0);
    if (going + size > PENDING_BIG_BYTES)
      fail(ctx, "validation.precondition_failed", "Too many big files are still uploading. Send or remove some, then try again.");
  }
  const blobId = nid(ctx, "blb");
  const secret = token();
  const expiresAt = now + UPLOAD_MS;
  ctx.db.run(
    "INSERT INTO files_upload (id, token, size, mime, expires_at, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    blobId,
    secret,
    size,
    mime,
    expiresAt,
    ctx.principal.id,
    now,
  );
  return { blobId, url: `/spaces/${ctx.space}/blobs/${blobId}?token=${secret}`, expiresAt };
}

async function filesHealth(
  ctx: Ctx,
): Promise<{ state: "healthy" | "degraded" | "down"; detail?: string; latencyMs?: number }> {
  const started = ctx.now();
  ensureReady(ctx);
  const blobs = many(ctx, "SELECT * FROM files_blob");
  const used = new Set(many(ctx, "SELECT * FROM files_file_version").map((row) => String(row.blob)));
  const pending = new Set(many(ctx, "SELECT * FROM files_upload").map((row) => String(row.id)));
  const orphans = blobs.filter((row) => !used.has(String(row.id)) && !pending.has(String(row.id))).length;
  const latencyMs = Math.max(0, ctx.now() - started);
  if (orphans > 0) return { state: "degraded", detail: `${orphans} blobs have no version`, latencyMs };
  return { state: "healthy", detail: "Blob store is ready.", latencyMs };
}

/** Host blob endpoint: the one-time token from files.upload_url, then the plaintext bytes. Seals them into files_blob.
 *  A file over UPLOAD_BYTES arrives one piece per call, numbered from 0, from the person who asked for the address. */
export async function putUploadedBytes(
  ctx: Ctx,
  blobId: string,
  uploadToken: string,
  plain: Uint8Array,
  part?: number,
  callerId?: string,
): Promise<{ hash: string; size: number }> {
  ensureReady(ctx);
  const hash = await sha256(plain);
  // read after the hashing: the person may have taken the file away meanwhile, and then nothing is stored
  const up = one(ctx, "SELECT * FROM files_upload WHERE id = ?", blobId);
  if (!up || String(up.token) === "" || String(up.token) !== uploadToken)
    fail(ctx, "validation.not_found", "That upload is not in this Space.", { blobId });
  if (ctx.now() > num(up.expires_at)) fail(ctx, "validation.precondition_failed", "That upload has expired.");
  const size = num(up.size);
  if (size > MAX_UPLOAD) {
    // only the screens send pieces; anything else that hands over a file this big whole is told the limit it knows
    if (part === undefined) fail(ctx, "validation.too_large", "This file is over the size limit.");
    if (callerId !== String(up.actor)) fail(ctx, "validation.not_found", "That upload is not in this Space.", { blobId });
    putPart(ctx, up, part, plain, hash);
    // each piece that lands gives the next one its time
    ctx.db.run("UPDATE files_upload SET expires_at = ? WHERE id = ?", ctx.now() + UPLOAD_MS, blobId);
    return { hash, size: plain.byteLength };
  }
  if (part !== undefined || plain.byteLength !== size)
    fail(ctx, "validation.bad_input", "The uploaded size does not match the reservation.");
  const mime = isNull(up.mime) ? "application/octet-stream" : String(up.mime);
  putBlobHashed(ctx, plain, mime, blobId, hash);
  ctx.db.run("UPDATE files_upload SET token = ? WHERE id = ?", "", blobId);
  return { hash, size: plain.byteLength };
}

export const treeHandlers = {
  "files.tree": (ctx: Ctx, _input: unknown) => filesTree(ctx),
  "files.list": (ctx: Ctx, input: unknown) => filesList(ctx, input),
  "files.recent": (ctx: Ctx, input: unknown) => filesRecent(ctx, input),
  "files.resolve": (ctx: Ctx, input: unknown) => filesResolve(ctx, input),
  "files.get": (ctx: Ctx, input: unknown) => filesGet(ctx, input),
  "files.star": (ctx: Ctx, input: unknown) => filesStar(ctx, input),
  "files.read": (ctx: Ctx, input: unknown) => filesRead(ctx, input),
  "files.folder.get": (ctx: Ctx, input: unknown) => folderGet(ctx, input),
  "files.folder.search": (ctx: Ctx, input: unknown) => folderSearch(ctx, input),
  "files.trash.list": (ctx: Ctx, input: unknown) => trashList(ctx, input),
  "files.folder.create": (ctx: Ctx, input: unknown) => folderCreate(ctx, input),
  "files.folder.rename": (ctx: Ctx, input: unknown) => folderRename(ctx, input),
  "files.folder.move": (ctx: Ctx, input: unknown) => folderMove(ctx, input),
  "files.folder.delete": (ctx: Ctx, input: unknown) => folderDelete(ctx, input),
  "files.folder.restore": (ctx: Ctx, input: unknown) => folderRestore(ctx, input),
  "files.folder.settings": (ctx: Ctx, input: unknown) => folderSettings(ctx, input),
  "files.upload_url": (ctx: Ctx, input: unknown) => uploadUrl(ctx, input),
  "files.upload_drop": (ctx: Ctx, input: unknown) => uploadDrop(ctx, input),
  "files.create": (ctx: Ctx, input: unknown) => filesCreate(ctx, input),
  "files.create_many": (ctx: Ctx, input: unknown) => filesCreateMany(ctx, input),
  "files.write": (ctx: Ctx, input: unknown) => filesWrite(ctx, input),
  "files.rename": (ctx: Ctx, input: unknown) => filesRename(ctx, input),
  "files.move": (ctx: Ctx, input: unknown) => filesMove(ctx, input),
  "files.copy": (ctx: Ctx, input: unknown) => filesCopy(ctx, input),
  "files.delete": (ctx: Ctx, input: unknown) => filesDelete(ctx, input),
  "files.restore": (ctx: Ctx, input: unknown) => filesRestore(ctx, input),
  "files.purge": (ctx: Ctx, input: unknown) => filesPurge(ctx, input),
  "files.trash.empty": (ctx: Ctx, input: unknown) => trashEmpty(ctx, input),
  "files.folder.purge": (ctx: Ctx, input: unknown) => folderPurge(ctx, input),
  "files.versions": (ctx: Ctx, input: unknown) => filesVersions(ctx, input),
  "files.restore_version": (ctx: Ctx, input: unknown) => filesRestoreVersion(ctx, input),
  "files.name_version": (ctx: Ctx, input: unknown) => filesNameVersion(ctx, input),
  "files.health": (ctx: Ctx, _input: unknown) => filesHealth(ctx),
};
