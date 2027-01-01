// files viewer data, comments and pins, markup and outside links (spec 2.16, 2.4; ARCH 7.5): what the one viewer shows beside a file and what a person can do to it from there.
//   files.viewer_data      the file, its text, pages and preview address, its sheets, the snapshot note for a Google-native file, and what the caller may do (edit, mark, comment) with the pin count.
//   files.comments.*       comments on a file, a range, a cell, a page or an area. An area comment is a numbered pin, unique per file and never reused, which agents read to see what a person marked.
//   files.markup.*         the strokes of freehand Draw on an image or a page; saving replaces that page's strokes.
//   files.external_links, files.revoke_external   list and revoke the outside links made before 2.0. No new one can be made: nothing ever opened them (lead, 22 Dec 2026).
// The file itself is read through files.get, files.read, previews.* and sheets.info, so permissions and the Gate apply as for any caller. A comment id carries no file in the call, so resolve and delete
// check access to the comment's file themselves.
// @reads ../migrations/0004_viewer.sql

import { keepsOldPages } from "./agent-home-move.ts";
import { workbookInPlace, writeCsv } from "./sheets.ts";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import {
  contentMime,
  fail,
  openAtProvider,
  many,
  num,
  one,
  isNull,
  optInt,
  optStr,
  rec,
} from "./tree.ts";

type Row = Record<string, unknown>;
type Obj = Record<string, unknown>;

export const COMMENT_MAX = 5000;
export const MAX_STROKES = 2000;
export const MAX_POINTS = 5000;
export const MAX_MARKUP_BYTES = 1_000_000;
const TEXT_KINDS = new Set(["text", "markdown", "code"]);
const PAGED_KINDS = new Set(["pdf", "document", "presentation"]);
const MARKABLE_KINDS = new Set(["image", "pdf", "document", "presentation"]);
const ANCHOR_KINDS = ["file", "line", "range", "area", "page", "cell"];

// ---- helpers --------------------------------------------------------------------------------------------------

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const nid = (prefix: string): string =>
  `${prefix}_${[...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function reqStr(ctx: Ctx, o: Obj, key: string): string {
  const v = o[key];
  if (typeof v !== "string" || v.length === 0)
    fail(ctx, "validation.bad_input", "The input is not valid.", { field: key });
  return v;
}

function liveFileRow(ctx: Ctx, fileId: string): Row {
  const row = one(ctx, "SELECT * FROM files_file WHERE id = ?", fileId);
  if (!row) fail(ctx, "validation.not_found", "That file is not in this Space.", { fileId });
  if (!isNull(row.deleted_at)) fail(ctx, "validation.precondition_failed", "That file is in Trash.", { fileId });
  return row;
}

function versionOf(ctx: Ctx, fileId: string, versionId: string | undefined): string | null {
  if (versionId === undefined) return null;
  const v = one(ctx, "SELECT * FROM files_file_version WHERE id = ?", versionId);
  if (!v || str(v.file_id) !== fileId)
    fail(ctx, "validation.not_found", "That version is not on this file.", { versionId });
  return versionId;
}

const allowed = (
  ctx: Ctx,
  level: "view" | "use" | "edit" | "manage",
  fileId: string,
  perm: string | null = null,
): boolean => ctx.authorize({ perm, level }, { type: "file", id: fileId }).effect === "allow";

// ---- viewer data ----------------------------------------------------------------------------------------------

async function tryCall<T>(
  ctx: Ctx,
  cap: "previews.get" | "previews.text" | "sheets.info" | "files.read",
  input: unknown,
): Promise<T | undefined> {
  try {
    return (await ctx.call(cap, input)) as T;
  } catch (e) {
    ctx.log.warn("files: the viewer could not read a part of a file", {
      cap,
      error: e instanceof Error ? e.message : String(e),
    });
    return undefined;
  }
}

const GRID_BYTES = 200_000;
/** A delimited file over this is not read for the grid at all (the app says it is too large to preview); the whole blob would be opened on the server just to show a screenful. */
export const GRID_MAX_BYTES = 10 * 1024 * 1024;

/** The text the viewer's grid reads for a spreadsheet file: a delimited file as it is (cut between rows when it is long), a workbook's first sheet written as CSV by place. `rows` is a workbook's true count under its first row. */
async function gridText(
  ctx: Ctx,
  file: Obj,
  at: Obj,
  versionId: string | undefined,
): Promise<{ text: string; rows?: number } | undefined> {
  const name = str(file.name).toLowerCase();
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  if (ext === "csv" || ext === "tsv" || str(file.mime) === "text/csv") {
    if (num(file.size) > GRID_MAX_BYTES) return undefined;
    const r = await tryCall<{ text?: string; truncated?: boolean }>(ctx, "files.read", {
      ...at,
      as: "text",
      length: GRID_BYTES,
    });
    if (typeof r?.text !== "string") return undefined;
    if (r.truncated !== true) return { text: r.text };
    const cut = r.text.lastIndexOf("\n");
    return { text: cut < 0 ? r.text : r.text.slice(0, cut + 1) };
  }
  if (versionId !== undefined) return undefined;
  // a wrong value is worse than none: a sheet that can not be shown truly is left to Download
  const sheet = await workbookInPlace(ctx, str(file.fileId)).catch(() => null);
  if (!sheet) return undefined;
  const [head = [], ...body] = sheet.rows;
  return { text: writeCsv(head, body), rows: sheet.total };
}

async function viewerData(ctx: Ctx, input: unknown): Promise<Obj> {
  const o = rec(ctx, input);
  const fileId = reqStr(ctx, o, "fileId");
  const versionId = optStr(ctx, o, "versionId");
  liveFileRow(ctx, fileId);
  if (versionOf(ctx, fileId, versionId) !== null)
    await keepsOldPages(ctx, liveFileRow(ctx, fileId) as never, one(ctx, "SELECT * FROM files_file_version WHERE id = ?", versionId)?.n);
  let file = ((await ctx.call("files.get", { fileId })) as { file: Obj }).file;
  // Opening a file of a connected folder asks the provider what it holds now (mounts.open), so the viewer shows the current content: a live placeholder is fetched the first time,
  // a Google-native file is exported. Opening never makes a file; the provider stays the source. A file Vyre holds itself answers "not mounted" at once. A placeholder that could not be
  // fetched is an error here (provider.unavailable), never an empty file drawn as if it were the real one.
  let atProvider: Obj | undefined;
  if (versionId === undefined && (isObj(file.source) || num(file.size) === 0)) {
    await openAtProvider(ctx, fileId, true, (o) => {
      if (isObj(o.source)) atProvider = o.source;
    });
    file = ((await ctx.call("files.get", { fileId })) as { file: Obj }).file;
  }
  const kind = str(file.kind);
  const at = versionId !== undefined ? { fileId, versionId } : { fileId };
  const out: Obj = { file };

  if (TEXT_KINDS.has(kind) && num(file.size) <= 256 * 1024) {
    const r = await tryCall<{ text?: string }>(ctx, "files.read", { ...at, as: "text" });
    if (typeof r?.text === "string") out.text = r.text;
  }
  if (PAGED_KINDS.has(kind)) {
    const t = await tryCall<{ text?: string; pages?: number }>(ctx, "previews.text", at);
    if (typeof t?.text === "string") out.text = t.text;
    if (typeof t?.pages === "number") out.pages = t.pages;
    // a PDF is drawn page by page, and the whole text has no page ends: each page is asked for
    if (kind === "pdf" && (t?.pages ?? 0) > 1) {
      const each: string[] = [];
      for (let page = 1; page <= Math.min(t!.pages!, 50); page++) each.push((await tryCall<{ text?: string }>(ctx, "previews.text", { ...at, page }))?.text ?? "");
      if (each.some((x) => x.trim())) out.text = each.join("\f");
    }
  }
  if (PAGED_KINDS.has(kind) || ["image", "video", "audio"].includes(kind)) {
    const p = await tryCall<{ ready?: boolean; url?: string; pages?: number }>(ctx, "previews.get", at);
    if (p?.ready && typeof p.url === "string") out.previewUrl = p.url;
    if (typeof p?.pages === "number" && out.pages === undefined) out.pages = p.pages;
    if (out.previewUrl === undefined) {
      const u = await tryCall<{ url?: string }>(ctx, "files.read", { ...at, as: "url" });
      if (typeof u?.url === "string") out.previewUrl = u.url;
    }
  }
  // a workbook over the size gate is never opened on the server for a screenful: the app says it is too large to preview
  if (kind === "spreadsheet" && num(file.size) <= GRID_MAX_BYTES) {
    const s = await tryCall<{ sheets?: unknown[] }>(ctx, "sheets.info", { fileId });
    if (Array.isArray(s?.sheets)) out.sheets = s.sheets;
    // the grid is drawn from text: a CSV or TSV is its own text, a workbook's first sheet is written as CSV. Without it the viewer drew "0 rows, 0 columns" for every spreadsheet.
    const grid = await gridText(ctx, file, at, versionId);
    if (grid) out.text = grid.text;
    const [first, ...others] = s?.sheets ?? [];
    if (grid?.rows !== undefined && isObj(first)) out.sheets = [{ ...first, rows: grid.rows }, ...others];
  }
  // a Google-native file is read from its export: a Doc's Markdown and a Sheet's CSV as text, Slides as the pages and text of a PDF, a Drawing as a picture. Editing it goes through the
  // provider (Open in Google Docs, or an agent through the provider's API), never by saving the export over it.
  const native = kind === "google_native";
  if (native) {
    const row = liveFileRow(ctx, fileId);
    const blobId =
      versionId !== undefined
        ? str(one(ctx, "SELECT * FROM files_file_version WHERE id = ?", versionId)?.blob)
        : str(row.blob);
    const held = contentMime(ctx, row, blobId);
    if (held.startsWith("text/")) {
      const r = await tryCall<{ text?: string }>(ctx, "files.read", { ...at, as: "text" });
      if (typeof r?.text === "string") out.text = r.text;
    } else if (held.startsWith("image/")) {
      const p = await tryCall<{ ready?: boolean; url?: string }>(ctx, "previews.get", at);
      const u =
        p?.ready && typeof p.url === "string"
          ? p.url
          : (await tryCall<{ url?: string }>(ctx, "files.read", { ...at, as: "url" }))?.url;
      if (typeof u === "string") out.previewUrl = u;
    } else if (held !== "") {
      const t = await tryCall<{ text?: string; pages?: number }>(ctx, "previews.text", at);
      if (typeof t?.text === "string" && t.text.trim() !== "") out.text = t.text;
      if (typeof t?.pages === "number") out.pages = t.pages;
      // only a drawn page: the export's own address is a PDF, not a picture
      const p = await tryCall<{ ready?: boolean; url?: string; pages?: number }>(ctx, "previews.get", at);
      if (p?.ready && typeof p.url === "string") out.previewUrl = p.url;
      if (typeof p?.pages === "number" && out.pages === undefined) out.pages = p.pages;
    }
    out.snapshot = {
      exportedAt: num(file.updatedAt),
      editVia: isObj(file.source) ? "provider_api" : "open_in_provider",
    };
  }

  // a file of a connected folder says what the provider says about it: the person may not change it there (view only, before they type), a change has not reached it yet, or it changed there too
  const there = atProvider as Obj | undefined;
  if (there !== undefined) {
    const connected: Obj = { provider: str(there.provider) };
    if (there.viewOnly === true) connected.viewOnly = true;
    if (isObj(there.notSent)) connected.notSent = there.notSent;
    if (isObj(there.writesAs)) connected.writesAs = there.writesAs;
    if (isObj(there.changedThere)) connected.changedThere = there.changedThere;
    out.connected = connected;
  }
  out.canEdit = allowed(ctx, "edit", fileId, "files.write") && !native && there?.viewOnly !== true;
  // renaming and moving: a Google-native file takes both, though its words are only edited at the provider
  out.canChange = allowed(ctx, "edit", fileId) && there?.viewOnly !== true;
  out.canMark = allowed(ctx, "edit", fileId) && MARKABLE_KINDS.has(kind);
  out.canComment = allowed(ctx, "use", fileId);
  out.pins = many(ctx, "SELECT * FROM files_comment WHERE file_id = ?", fileId).filter(
    (r) => isNull(r.deleted_at) && !num(r.resolved) && !isNull(r.pin),
  ).length;
  return out;
}

// ---- comments -------------------------------------------------------------------------------------------------

function commentOut(r: Row): Obj {
  const out: Obj = {
    commentId: str(r.id),
    fileId: str(r.file_id),
    anchor: JSON.parse(str(r.anchor)),
    text: str(r.text),
    by: str(r.author),
    at: num(r.at),
    resolved: num(r.resolved) === 1,
    mentions: JSON.parse(str(r.mentions)),
  };
  if (!isNull(r.version_id)) out.versionId = str(r.version_id);
  if (!isNull(r.pin)) out.pin = num(r.pin);
  return out;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Checks an anchor and returns it with only the fields its kind uses. */
function cleanAnchor(ctx: Ctx, raw: unknown): Obj {
  const bad = (what: string): never =>
    fail(ctx, "validation.bad_input", `The anchor is not valid: ${what}.`, { field: "anchor" });
  if (!isObj(raw) || !ANCHOR_KINDS.includes(str(raw.kind))) return bad("kind");
  const kind = str(raw.kind);
  const out: Obj = { kind };
  if (raw.quote !== undefined) {
    if (typeof raw.quote !== "string" || raw.quote.length > 500) return bad("quote");
    out.quote = raw.quote;
  }
  if (kind === "line") {
    if (!Number.isInteger(raw.line) || (raw.line as number) < 1) return bad("line");
    out.line = raw.line;
  } else if (kind === "range" && out.quote !== undefined && raw.from === undefined && raw.to === undefined) {
    // a comment on a passage of a document is anchored by the words themselves (the viewer sends the quote and no offsets); the offsets are for a range of a transcript or a file read by position
    if ((out.quote as string).trim() === "") return bad("quote");
  } else if (kind === "range") {
    if (
      !Number.isInteger(raw.from) ||
      !Number.isInteger(raw.to) ||
      (raw.from as number) < 0 ||
      (raw.to as number) < (raw.from as number)
    )
      return bad("from and to");
    out.from = raw.from;
    out.to = raw.to;
  } else if (kind === "page") {
    if (!Number.isInteger(raw.page) || (raw.page as number) < 1) return bad("page");
    out.page = raw.page;
  } else if (kind === "cell") {
    if (typeof raw.cell !== "string" || raw.cell === "" || raw.cell.length > 100) return bad("cell");
    out.cell = raw.cell;
    if (typeof raw.path === "string" && raw.path.length <= 200) out.path = raw.path;
  } else if (kind === "area") {
    const b = raw.box;
    if (!isObj(b) || !finite(b.x) || !finite(b.y) || !finite(b.w) || !finite(b.h) || b.w < 0 || b.h < 0)
      return bad("box");
    out.box = { x: b.x, y: b.y, w: b.w, h: b.h };
    if (Number.isInteger(raw.page) && (raw.page as number) >= 1) out.page = raw.page;
  }
  return out;
}

async function commentsList(ctx: Ctx, input: unknown): Promise<{ comments: Obj[] }> {
  const o = rec(ctx, input);
  const fileId = reqStr(ctx, o, "fileId");
  liveFileRow(ctx, fileId);
  const versionId = versionOf(ctx, fileId, optStr(ctx, o, "versionId"));
  const includeResolved = o.includeResolved === true;
  const rows = many(ctx, "SELECT * FROM files_comment WHERE file_id = ?", fileId)
    .filter(
      (r) =>
        isNull(r.deleted_at) &&
        (includeResolved || !num(r.resolved)) &&
        (versionId === null || isNull(r.version_id) || str(r.version_id) === versionId),
    )
    .sort((a, b) => num(a.at) - num(b.at) || str(a.id).localeCompare(str(b.id)));
  return { comments: rows.map(commentOut) };
}

async function commentsAdd(ctx: Ctx, input: unknown): Promise<{ comment: Obj }> {
  const o = rec(ctx, input);
  const fileId = reqStr(ctx, o, "fileId");
  liveFileRow(ctx, fileId);
  const versionId = versionOf(ctx, fileId, optStr(ctx, o, "versionId"));
  const text = reqStr(ctx, o, "text").trim();
  if (text.length === 0 || text.length > COMMENT_MAX)
    fail(ctx, "validation.bad_input", `A comment is 1 to ${COMMENT_MAX} characters.`, { field: "text" });
  const anchor = cleanAnchor(ctx, o.anchor);
  let mentions: string[] = [];
  if (o.mentions !== undefined && o.mentions !== null) {
    if (
      !Array.isArray(o.mentions) ||
      o.mentions.length > 20 ||
      !o.mentions.every((m) => typeof m === "string" && m.length > 0 && m.length <= 100)
    )
      fail(ctx, "validation.bad_input", "Mention up to 20 people or agents.", { field: "mentions" });
    mentions = [...new Set(o.mentions as string[])];
  }
  // a pin is the next number for the file; deleted pins keep theirs, so a number is never reused
  let pin: number | null = null;
  if (anchor.kind === "area")
    pin =
      Math.max(
        0,
        ...many(ctx, "SELECT * FROM files_comment WHERE file_id = ?", fileId).map((r) =>
          isNull(r.pin) ? 0 : num(r.pin),
        ),
      ) + 1;
  const id = nid("fcm");
  ctx.db.run(
    "INSERT INTO files_comment (id, file_id, version_id, anchor, pin, text, mentions, author, at, resolved, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    fileId,
    versionId,
    JSON.stringify(anchor),
    pin,
    text,
    JSON.stringify(mentions),
    ctx.principal.id,
    ctx.now(),
    0,
    null,
  );
  ctx.emit("file.comment_added", `file/${fileId}`, {
    fileId,
    commentId: id,
    ...(pin !== null ? { pin } : {}),
    mentions,
  });
  return { comment: commentOut(one(ctx, "SELECT * FROM files_comment WHERE id = ?", id) as Row) };
}

function mustComment(ctx: Ctx, commentId: string): Row {
  const r = one(ctx, "SELECT * FROM files_comment WHERE id = ?", commentId);
  if (!r || !isNull(r.deleted_at)) fail(ctx, "validation.not_found", "That comment does not exist.", { commentId });
  return r;
}

async function commentsResolve(ctx: Ctx, input: unknown): Promise<{ comment: Obj }> {
  const o = rec(ctx, input);
  const r = mustComment(ctx, reqStr(ctx, o, "commentId"));
  if (typeof o.resolved !== "boolean")
    fail(ctx, "validation.bad_input", "resolved is true or false.", { field: "resolved" });
  const fileId = str(r.file_id);
  if (!allowed(ctx, "use", fileId)) fail(ctx, "permission.no_grant", "You do not have access to this file.");
  const was = num(r.resolved) === 1;
  if (was !== o.resolved) {
    ctx.db.run("UPDATE files_comment SET resolved = ? WHERE id = ?", o.resolved ? 1 : 0, str(r.id));
    if (o.resolved) ctx.emit("file.comment_resolved", `file/${fileId}`, { fileId, commentId: str(r.id) });
  }
  return { comment: commentOut(one(ctx, "SELECT * FROM files_comment WHERE id = ?", str(r.id)) as Row) };
}

async function commentsDelete(ctx: Ctx, input: unknown): Promise<{ deleted: boolean }> {
  const o = rec(ctx, input);
  const id = reqStr(ctx, o, "commentId");
  const r = one(ctx, "SELECT * FROM files_comment WHERE id = ?", id);
  if (!r || !isNull(r.deleted_at)) return { deleted: false };
  // the author may delete their own comment; anyone else needs manage on the file
  if (str(r.author) !== ctx.principal.id && !allowed(ctx, "manage", str(r.file_id)))
    fail(ctx, "permission.no_grant", "Only the author or someone who manages this file can delete a comment.");
  ctx.db.run("UPDATE files_comment SET deleted_at = ? WHERE id = ?", ctx.now(), id);
  return { deleted: true };
}

// ---- markup ---------------------------------------------------------------------------------------------------

const COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function markableFile(ctx: Ctx, fileId: string): void {
  const row = liveFileRow(ctx, fileId);
  if (!MARKABLE_KINDS.has(str(row.kind)))
    fail(ctx, "validation.precondition_failed", "Draw works on images and pages, not on this kind of file.", {
      kind: str(row.kind),
    });
}

async function markupGet(ctx: Ctx, input: unknown): Promise<{ strokes: Obj[] }> {
  const o = rec(ctx, input);
  const fileId = reqStr(ctx, o, "fileId");
  liveFileRow(ctx, fileId);
  const page = optInt(ctx, o, "page");
  if (page !== undefined && page < 1) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "page" });
  const rows = many(ctx, "SELECT * FROM files_markup WHERE file_id = ?", fileId)
    .filter((r) => page === undefined || num(r.page) === page)
    .sort((a, b) => num(a.page) - num(b.page));
  const strokes: Obj[] = [];
  for (const r of rows)
    for (const s of JSON.parse(str(r.strokes)) as Obj[])
      strokes.push(num(r.page) > 0 ? { page: num(r.page), ...s } : s);
  return { strokes };
}

async function markupSave(ctx: Ctx, input: unknown): Promise<{ ok: boolean }> {
  const o = rec(ctx, input);
  const fileId = reqStr(ctx, o, "fileId");
  markableFile(ctx, fileId);
  const page = optInt(ctx, o, "page");
  if (page !== undefined && page < 1) fail(ctx, "validation.bad_input", "The input is not valid.", { field: "page" });
  const raw = o.strokes;
  const bad = (what: string): never =>
    fail(ctx, "validation.bad_input", `The strokes are not valid: ${what}.`, { field: "strokes" });
  if (!Array.isArray(raw) || raw.length > MAX_STROKES) return bad(`at most ${MAX_STROKES} strokes`);
  const strokes: Obj[] = raw.map((s) => {
    if (!isObj(s) || typeof s.color !== "string" || !COLOR.test(s.color)) return bad("a colour such as #d32f2f");
    if (!finite(s.width) || s.width <= 0 || s.width > 64) return bad("a width above 0 and at most 64");
    if (
      !Array.isArray(s.points) ||
      s.points.length === 0 ||
      s.points.length > MAX_POINTS ||
      !s.points.every((p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]))
    )
      return bad(`1 to ${MAX_POINTS} points of [x, y]`);
    return { color: s.color, width: s.width, points: s.points };
  });
  const text = JSON.stringify(strokes);
  if (new TextEncoder().encode(text).length > MAX_MARKUP_BYTES)
    fail(ctx, "validation.too_large", "That drawing is too large to save.");
  const p = page ?? 0;
  const had = many(ctx, "SELECT * FROM files_markup WHERE file_id = ?", fileId).filter((r) => num(r.page) === p);
  for (const r of had) ctx.db.run("DELETE FROM files_markup WHERE id = ?", str(r.id));
  if (strokes.length > 0)
    ctx.db.run(
      "INSERT INTO files_markup (id, file_id, page, strokes, author, at) VALUES (?, ?, ?, ?, ?, ?)",
      nid("mkp"),
      fileId,
      p,
      text,
      ctx.principal.id,
      ctx.now(),
    );
  ctx.emit("file.markup_saved", `file/${fileId}`, { fileId });
  return { ok: true };
}

// ---- outside links --------------------------------------------------------------------------------------------

async function externalLinks(ctx: Ctx, input: unknown): Promise<{ links: Obj[] }> {
  const fileId = reqStr(ctx, rec(ctx, input), "fileId");
  liveFileRow(ctx, fileId);
  const rows = many(ctx, "SELECT * FROM files_external_link WHERE file_id = ?", fileId)
    .filter((r) => isNull(r.revoked_at))
    .sort((a, b) => num(b.created_at) - num(a.created_at) || str(b.id).localeCompare(str(a.id)));
  return {
    links: rows.map((r) => ({
      linkId: str(r.id),
      createdBy: str(r.created_by),
      createdAt: num(r.created_at),
      ...(isNull(r.expires_at) ? {} : { expiresAt: num(r.expires_at) }),
      opens: num(r.opens),
    })),
  };
}

async function revokeExternal(ctx: Ctx, input: unknown): Promise<{ ok: boolean }> {
  const o = rec(ctx, input);
  const fileId = reqStr(ctx, o, "fileId");
  const linkId = reqStr(ctx, o, "linkId");
  const r = one(ctx, "SELECT * FROM files_external_link WHERE id = ?", linkId);
  if (!r || str(r.file_id) !== fileId) fail(ctx, "validation.not_found", "That link is not on this file.", { linkId });
  if (isNull(r.revoked_at)) {
    ctx.db.run("UPDATE files_external_link SET revoked_at = ? WHERE id = ?", ctx.now(), linkId);
    ctx.emit("file.external_revoked", `file/${fileId}`, { fileId, linkId });
  }
  return { ok: true };
}

export const viewerHandlers = {
  "files.viewer_data": (ctx: Ctx, input: unknown) => viewerData(ctx, input),
  "files.comments.list": (ctx: Ctx, input: unknown) => commentsList(ctx, input),
  "files.comments.add": (ctx: Ctx, input: unknown) => commentsAdd(ctx, input),
  "files.comments.resolve": (ctx: Ctx, input: unknown) => commentsResolve(ctx, input),
  "files.comments.delete": (ctx: Ctx, input: unknown) => commentsDelete(ctx, input),
  "files.markup.get": (ctx: Ctx, input: unknown) => markupGet(ctx, input),
  "files.markup.save": (ctx: Ctx, input: unknown) => markupSave(ctx, input),
  "files.external_links": (ctx: Ctx, input: unknown) => externalLinks(ctx, input),
  "files.revoke_external": (ctx: Ctx, input: unknown) => revokeExternal(ctx, input),
};
