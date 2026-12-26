// Files on posts. The bytes are this module's own copy, sealed in its blob store and never served by a link: every opening comes through forum.file, which asks who may read the post now.
// Only a person at their own screen attaches, from their own device, so no stored file's readers are ever widened.
import { mintId } from "../../../lib/ids.ts";
import { agentBound } from "../../../lib/redact.ts";
import { redact } from "../../../lib/secret-scrub.ts";
import { raise, visible } from "../projections.ts";
import type { ForumCtx } from "../projections.ts";

export interface FileIn {
  name: string;
  data: string;
}
interface FileRow {
  id: string;
  post_id: string;
  blob_id: string;
  name: string;
  mime: string;
  size: number;
}
export interface Ready {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

const TOGETHER = 3 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** A picture is what its first bytes say, never what its name or its sender says. Anything else is a download. */
const PICTURES: [string, number[], number?][] = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["image/gif", [0x47, 0x49, 0x46, 0x38]],
  ["image/webp", [0x57, 0x45, 0x42, 0x50], 8],
];
const mimeOf = (b: Uint8Array): string =>
  PICTURES.find(([, sign, from = 0]) => sign.every((x, i) => b[from + i] === x))?.[0] ?? "application/octet-stream";
export const isPicture = (mime: string): boolean => mime.startsWith("image/");

/** The last part of the name, without characters that hide or reorder what is written. */
const cleanName = (name: string): string =>
  (name.split(/[/\\]/).pop() ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(-120) || "file";

/** Text with a key or password in it is not taken: unlike a post's words, a file cannot be cleaned and stay the file. */
function holdsKey(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  const text = Buffer.from(bytes).toString("utf8");
  return redact(text).text !== text;
}

/** Everything is checked before anything is stored. */
export function checkFiles(ctx: ForumCtx, files: FileIn[] | undefined): Ready[] {
  if (!files?.length) return [];
  if (agentBound(ctx)) raise(ctx, "permission.no_grant", "Agents cannot attach files in the Forum yet.");
  let total = 0;
  return files.map((f) => {
    const name = cleanName(f.name);
    if (f.data === "" || !BASE64.test(f.data)) raise(ctx, "validation.bad_input", `${name} could not be read.`);
    const bytes = new Uint8Array(Buffer.from(f.data, "base64"));
    total += bytes.byteLength;
    if (total > TOGETHER) raise(ctx, "validation.bad_input", "These files are too large. A post takes 3 MB in all.");
    if (holdsKey(bytes)) raise(ctx, "validation.bad_input", `${name} holds a key or password. Take it out and attach the file again.`);
    return { name, mime: mimeOf(bytes), bytes };
  });
}

/** The bytes first, because that takes a moment. The rows are written with the post, in one go (posts.ts save). */
export async function storeFiles(ctx: ForumCtx, files: Ready[]): Promise<(postId: string) => void> {
  const stored: { file: Ready; blobId: string }[] = [];
  for (const file of files) stored.push({ file, blobId: (await ctx.blobs.put(file.bytes, file.mime)).id });
  return (postId) => {
    for (const [seq, { file, blobId }] of stored.entries())
      ctx.db.run(
        "INSERT INTO forum_file (id, post_id, blob_id, name, mime, size, seq) VALUES (?, ?, ?, ?, ?, ?, ?)",
        mintId("ffl", ctx.now()).replaceAll("-", ""),
        postId,
        blobId,
        file.name,
        file.mime,
        file.bytes.byteLength,
        seq,
      );
  };
}

/** What a post says about its files. The bytes come from forum.file only. */
export function filesOf(ctx: ForumCtx, postId: string) {
  const rows = ctx.db.all("SELECT * FROM forum_file WHERE post_id = ? ORDER BY seq", postId) as FileRow[];
  return rows.map((f) => ({ fileId: f.id, name: f.name, mime: f.mime, size: f.size, image: isPicture(f.mime) }));
}

export async function file(ctx: ForumCtx, input: { postId: string; fileId: string }) {
  if (agentBound(ctx)) raise(ctx, "permission.no_grant", "Agents cannot open files in the Forum yet.");
  const post = await visible(ctx, input.postId);
  const row = ctx.db.all("SELECT * FROM forum_file WHERE id = ? AND post_id = ?", input.fileId, post.id)[0] as FileRow | undefined;
  const got = row ? await ctx.blobs.get(row.blob_id) : null;
  if (!row || !got) raise(ctx, "validation.not_found", "There is no such file.");
  return { name: row.name, mime: row.mime, base64: Buffer.from(got.bytes).toString("base64") };
}
