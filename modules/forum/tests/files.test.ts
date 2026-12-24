// Files and photos on Forum posts: the copy lives with its post and is read by exactly the post's readers, asked again at every opening.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, failed, harness, ME, OUTSIDE } from "../fixtures/harness.ts";

const SECRET = "prj_secret";
const world = () => harness({ projects: { [SECRET]: [ME, ALINA] }, threads: { thr_mine: {} } });
const b64 = (s: string | number[]) => Buffer.from(s as string).toString("base64");
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
const photo = { name: "desk.png", data: b64(PNG) };
const everyone = { place: "everyone" };

test("a photo posted is given back to people who read the post", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Look", ...everyone, files: [photo] })).post;
  const [f] = p.files;
  assert.deepEqual([f.name, f.image, f.size], ["desk.png", true, PNG.length]);
  const got = await w.call("forum.file", { postId: p.postId, fileId: f.fileId }, ALINA);
  assert.deepEqual([got.mime, got.base64], ["image/png", photo.data]);
  assert.equal((await w.call("forum.feed", {}, ALINA)).posts[0].files[0].fileId, f.fileId);
});

test("a file is opened only by someone who may read its post now", async () => {
  const w = world();
  const mine = (await w.call("forum.post", { body: "Note", place: "me", files: [photo] })).post;
  const secret = (await w.call("forum.post", { body: "Plan", place: "project", projectId: SECRET, files: [photo] })).post;
  const at = (p: { postId: string; files: { fileId: string }[] }) => ({ postId: p.postId, fileId: p.files[0]!.fileId });
  assert.equal(await failed(w.call("forum.file", at(mine), ALINA)), "validation.not_found");
  await w.call("forum.file", at(secret), ALINA);
  w.leave(SECRET, ALINA);
  assert.equal(await failed(w.call("forum.file", at(secret), ALINA)), "validation.not_found");
});

test("a post a person may read does not open another post's file", async () => {
  const w = world();
  const open = (await w.call("forum.post", { body: "Open", ...everyone, files: [photo] })).post;
  const mine = (await w.call("forum.post", { body: "Mine", place: "me", files: [photo] })).post;
  assert.equal(await failed(w.call("forum.file", { postId: open.postId, fileId: mine.files[0].fileId }, ALINA)), "validation.not_found");
});

test("an agent neither attaches nor opens a file", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Look", ...everyone, files: [photo] })).post;
  const agent = w.agent(ME, "thr_mine");
  assert.equal(await failed(w.call("forum.post", { body: "x", place: "me", files: [photo] }, agent)), "permission.no_grant");
  assert.equal(await failed(w.call("forum.file", { postId: p.postId, fileId: p.files[0].fileId }, agent)), "permission.no_grant");
});

test("an app from outside sees a file by name on a post it may read, and never opens the file", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Look", ...everyone, files: [photo] })).post;
  const app = { ...w.agent(ME), id: OUTSIDE };
  assert.equal((await w.call("forum.get", { postId: p.postId }, app)).post.files[0].name, "desk.png");
  assert.equal(await failed(w.call("forum.file", { postId: p.postId, fileId: p.files[0].fileId }, app)), "permission.no_grant");
});

test("only a real picture is shown as one; a page or drawing with code in it is a download, whatever its name", async () => {
  const w = world();
  const files = [
    { name: "a.png", data: b64("<html><script>alert(1)</script>") },
    { name: "b.svg", data: b64('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') },
  ];
  const p = (await w.call("forum.post", { body: "Look", ...everyone, files })).post;
  for (const f of p.files) {
    assert.equal(f.image, false);
    assert.equal((await w.call("forum.file", { postId: p.postId, fileId: f.fileId })).mime, "application/octet-stream");
  }
});

test("a text file holding a key is not taken, and nothing is posted", async () => {
  const w = world();
  const key = "sk-ant-api03-" + "a1B2".repeat(20);
  const files = [photo, { name: "env.txt", data: b64(`ANTHROPIC_API_KEY=${key}`) }];
  assert.equal(await failed(w.call("forum.post", { body: "Config", ...everyone, files })), "validation.bad_input");
  assert.deepEqual((await w.call("forum.feed", {})).posts, []);
});

test("an empty file, too much at once, and a post with neither words nor a file are refused", async () => {
  const w = world();
  const big = { name: "big.bin", data: Buffer.alloc(5 * 1024 * 1024).toString("base64") };
  for (const files of [[{ name: "none", data: "" }], [{ name: "odd", data: "@@@@" }], [big, big]])
    assert.equal(await failed(w.call("forum.post", { body: "x", ...everyone, files })), "validation.bad_input");
  assert.equal(await failed(w.call("forum.post", { body: "  ", ...everyone })), "validation.bad_input");
});

test("a post takes 3 MB in all, which fits in one request, and says so past that", async () => {
  const w = world();
  const of = (n: number) => ({ name: "a.bin", data: Buffer.alloc(n).toString("base64") });
  await w.call("forum.post", { body: "x", ...everyone, files: [of(3 * 1024 * 1024)] });
  assert.equal(await failed(w.call("forum.post", { body: "x", ...everyone, files: [of(3 * 1024 * 1024), of(1)] })), "validation.bad_input");
});

test("a photo alone is a post, a reply takes files too, and a name cannot carry a path", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "", ...everyone, files: [{ ...photo, name: "../../etc/\u202egnp.png" }] })).post;
  assert.equal(p.files[0].name, "gnp.png");
  const r = (await w.call("forum.reply", { postId: p.postId, body: "", files: [photo] })).post;
  assert.equal(r.files.length, 1);
});
