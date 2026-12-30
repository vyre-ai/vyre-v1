// A file over 25 MB goes up in pieces, each sealed on its own, and is only a file once all of them are in.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, putUploadedBytes } from "../impl.ts";
import { PART_BYTES, STREAM_BYTES, UPLOAD_BYTES } from "../../../lib/file-limits.ts";
import { expectCode, idOf, open } from "./kit.ts";

const SIZE = UPLOAD_BYTES + 3 * 1024 * 1024 + 17; // seven whole pieces and a short one
const bytes = new Uint8Array(SIZE);
for (let i = 0; i < SIZE; i += 4093) bytes[i] = (i / 4093) % 251;
bytes[SIZE - 1] = 7;
const count = Math.ceil(SIZE / PART_BYTES);
const piece = (n: number) => bytes.subarray(n * PART_BYTES, Math.min(SIZE, (n + 1) * PART_BYTES));

async function started() {
  const t = open();
  const tree = await handlers["files.tree"](t.ctx, {});
  const folderId = idOf(tree.roots.find((r) => r.key === "personal")?.folderId, "personal");
  const slot = await handlers["files.upload_url"](t.ctx, { size: SIZE, mime: "application/pdf" });
  const token = slot.url.split("token=")[1] ?? "";
  const put = (n: number, b: Uint8Array = piece(n), who = "per_maya") => putUploadedBytes(t.ctx, slot.blobId, token, b, n, who);
  const create = () => handlers["files.create"](t.ctx, { folderId, name: "big.pdf", content: { blobId: slot.blobId } });
  const all = async () => {
    for (let n = 0; n < count; n++) await put(n);
  };
  return { ...t, folderId, slot, put, create, all };
}

test("a file sent in pieces reads back whole, in ranges, and is one file", async () => {
  const s = await started();
  await s.all();
  const made = await s.create();
  assert.equal(made.file.size, SIZE);
  const got = new Uint8Array(SIZE);
  for (let at = 0; at < SIZE; at += PART_BYTES) {
    const r = await handlers["files.read"](s.ctx, { fileId: made.file.fileId, as: "base64", offset: at, length: PART_BYTES });
    assert.equal(r.size, SIZE);
    got.set(Buffer.from(r.base64 ?? "", "base64"), at);
  }
  assert.equal(Buffer.compare(Buffer.from(got), Buffer.from(bytes)), 0);
  // a range that crosses from one piece into the next
  const across = await handlers["files.read"](s.ctx, { fileId: made.file.fileId, as: "base64", offset: PART_BYTES - 5, length: 10 });
  assert.deepEqual(Buffer.from(across.base64 ?? "", "base64"), Buffer.from(bytes.subarray(PART_BYTES - 5, PART_BYTES + 5)));
  assert.equal((await handlers["files.health"](s.ctx, {})).state, "healthy");
});

test("a big file is not read all at once, as bytes or as words", async () => {
  const s = await started();
  await s.all();
  const made = await s.create();
  await expectCode("validation.too_large", () => handlers["files.read"](s.ctx, { fileId: made.file.fileId, as: "base64" }));
  // asked for with no way named, a big PDF is read as its words; these bytes hold none
  await expectCode("validation.unsupported", () => handlers["files.read"](s.ctx, { fileId: made.file.fileId }));
});

test("until every piece is in there is no file, and no file can be made of it", async () => {
  const s = await started();
  for (let n = 0; n < count - 1; n++) await s.put(n);
  assert.equal(s.db.rows("files_blob").length, 0);
  await expectCode("validation.not_found", s.create);
  await s.put(count - 1);
  assert.equal((await s.create()).file.size, SIZE);
});

test("the same piece sent twice is one piece; another content in its place is refused", async () => {
  const s = await started();
  await s.put(0);
  await s.put(0);
  assert.equal(s.db.rows("files_blob_part").length, 1);
  const other = piece(0).slice();
  other[1] = (other[1] ?? 0) + 1;
  await expectCode("validation.bad_input", () => s.put(0, other));
});

test("a piece of the wrong length or place, or from somebody else, is refused", async () => {
  const s = await started();
  await expectCode("validation.bad_input", () => s.put(0, piece(0).subarray(1)));
  await expectCode("validation.bad_input", () => s.put(count, piece(0)));
  await expectCode("validation.bad_input", () => s.put(count - 1, piece(0)));
  await expectCode("validation.not_found", () => s.put(0, piece(0), "per_other"));
  await expectCode("validation.too_large", () => putUploadedBytes(s.ctx, s.slot.blobId, s.slot.url.split("token=")[1] ?? "", piece(0), undefined, "per_maya"));
});

test("pieces that were swapped, or one that is gone, stop the file from opening", async () => {
  const s = await started();
  await s.all();
  const made = await s.create();
  const read = (offset: number) => handlers["files.read"](s.ctx, { fileId: made.file.fileId, as: "base64", offset, length: 10 });
  const rows = s.db.rows("files_blob_part");
  const a = rows.find((r) => r.n === 0)!;
  const b = rows.find((r) => r.n === 1)!;
  const keep = { key_id: a.key_id, nonce: a.nonce, bytes: a.bytes };
  const set = (to: typeof keep) => s.db.run("UPDATE files_blob_part SET key_id = ?, nonce = ?, bytes = ? WHERE blob_id = ? AND n = ?", to.key_id, to.nonce, to.bytes, s.slot.blobId, 0);
  set({ key_id: b.key_id, nonce: b.nonce, bytes: b.bytes });
  await expectCode("internal.unexpected", () => read(0));
  set(keep);
  await read(0);
  s.db.run("DELETE FROM files_blob_part WHERE blob_id = ? AND n = ?", s.slot.blobId, count - 1);
  await expectCode("internal.unexpected", () => read(SIZE - 10));
});

test("taking a picked file away leaves no piece behind, finished or not", async () => {
  for (const send of [2, count]) {
    const s = await started();
    for (let n = 0; n < send; n++) await s.put(n);
    await handlers["files.upload_drop"](s.ctx, { blobId: s.slot.blobId });
    assert.equal(s.db.rows("files_blob_part").length, 0);
    assert.equal(s.db.rows("files_blob").length, 0);
    assert.equal(s.db.rows("files_upload").length, 0);
  }
});

test("deleting the file for good removes its pieces", async () => {
  const s = await started();
  await s.all();
  const made = await s.create();
  await handlers["files.delete"](s.ctx, { fileId: made.file.fileId });
  await handlers["files.purge"](s.ctx, { fileId: made.file.fileId });
  assert.equal(s.db.rows("files_blob_part").length, 0);
});

test("over the largest size is refused, and so is piling up unfinished big files", async () => {
  const { ctx } = open();
  await expectCode("validation.too_large", () => handlers["files.upload_url"](ctx, { size: STREAM_BYTES + 1 }));
  for (let i = 0; i < 4; i++) await handlers["files.upload_url"](ctx, { size: STREAM_BYTES });
  await expectCode("validation.precondition_failed", () => handlers["files.upload_url"](ctx, { size: STREAM_BYTES }));
});

test("pieces of an upload nobody finished are deleted after a day", async () => {
  const s = await started();
  await s.put(0);
  const later = s.ctx.now() + 25 * 60 * 60 * 1000;
  s.ctx.now = () => later;
  await handlers["files.upload_url"](s.ctx, { size: 10 });
  assert.equal(s.db.rows("files_blob_part").length, 0);
});

test("a big text file is read in parts and searched to its very end", async () => {
  const t = open();
  const tree = await handlers["files.tree"](t.ctx, {});
  const folderId = idOf(tree.roots.find((r) => r.key === "personal")?.folderId, "personal");
  const words = new Uint8Array(SIZE).fill(0x61);
  const say = (at: number, s: string) => words.set(new TextEncoder().encode(s), at);
  say(PART_BYTES - 4, "Heron code"); // across two pieces
  say(SIZE - 40, "The HERON code is 4471.");
  const slot = await handlers["files.upload_url"](t.ctx, { size: SIZE, mime: "text/plain" });
  const token = slot.url.split("token=")[1] ?? "";
  for (let n = 0; n < count; n++)
    await putUploadedBytes(t.ctx, slot.blobId, token, words.subarray(n * PART_BYTES, (n + 1) * PART_BYTES), n, "per_maya");
  const made = await handlers["files.create"](t.ctx, { folderId, name: "notes.txt", content: { blobId: slot.blobId } });
  const fileId = made.file.fileId;

  const first = await handlers["files.read"](t.ctx, { fileId });
  assert.equal(first.text?.length, 25_000);
  assert.equal(first.truncated, true);
  const end = await handlers["files.read"](t.ctx, { fileId, offset: SIZE - 40, length: 40 });
  assert.match(end.text ?? "", /The HERON code is 4471\./);
  const found = await handlers["files.read"](t.ctx, { fileId, find: "heron code" });
  assert.match(found.text ?? "", /Every place with "heron code" \(2\)/);
  assert.match(found.text ?? "", /The HERON code is 4471/);
  assert.match(found.text ?? "", new RegExp(`offset ${PART_BYTES - 304}`));
  const none = await handlers["files.read"](t.ctx, { fileId, find: "pelican" });
  assert.match(none.text ?? "", /Nothing in this file holds "pelican"/);
});

test("a big file whose words cannot be read says so, with nothing that reads like its contents", async () => {
  const s = await started();
  await s.all();
  const made = await s.create();
  await assert.rejects(
    async () => handlers["files.read"](s.ctx, { fileId: made.file.fileId, find: "heron" }),
    (e: { error?: { message?: string } }) => /text of this file cannot be read|do not answer as if you had read it/i.test(e.error?.message ?? ""),
  );
});
