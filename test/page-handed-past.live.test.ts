// What hangs on a file goes along when it moves: its older versions, its comments, and what nobody can look into. A copy leaves its past behind.
import test from "node:test";
import assert from "node:assert/strict";
import { FACT, world } from "./handed-facts-kit.ts";

for (const [reader, layer] of [["usr_tess", "space"], ["usr_noah", "person"]] as const)
  test(`files_move: the fact in a comment or an older version waits before ${reader} can read it, and a file with a clean past does not`, { timeout: 170_000 }, async (t) => {
    const w = await world(t, layer, reader);
    const into = w.folderOf("Own");
    await w.give("folder", into);
    const at = (f: string): unknown => w.q("files_file", "SELECT folder_id FROM files_file WHERE id = ?", f)[0]!["folder_id"];
    for (const [name, past, comment, waits] of [["Clean", "Tea on Friday", "Nice", false], ["Comment", "Tea on Friday", FACT, true], ["Older", FACT, "Nice", true]] as const) {
      const folderId = await w.newFolder(name, w.root);
      const made = await w.ok("files.create", { folderId, name: `${name}.html`, content: { text: `<p>${past}</p>` } });
      const fileId = String(/fil_[a-z0-9]+/.exec(JSON.stringify(made))?.[0]);
      await w.ok("files.write", { fileId, content: { text: "<p>Soup on Monday</p>" } });
      await w.ok("files.comments.add", { fileId, anchor: { kind: "file" }, text: comment, ...w.key() });
      await w.ok("access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: w.agent.id }, level: "manage" });
      const before = w.holds(w.thread).length;
      await w.go(w.thread, w.tool("files_move", { fileId, toFolderId: into }));
      assert.equal(at(fileId), waits ? folderId : into, name);
      assert.equal(w.holds(w.thread).length - before, waits ? 1 : 0, name);
    }
  });

test("files_move: a picture nobody can look into waits before a colleague can open it", { timeout: 120_000 }, async (t) => {
  const w = await world(t, "person", "usr_noah");
  const into = w.folderOf("Own");
  await w.give("folder", into);
  const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const slot = await w.ok("files.upload_url", { size: Buffer.from(base64, "base64").length, mime: "image/png" });
  await w.d.hooks!.call("files.put_upload", { blobId: slot.blobId, token: new URL(slot.url, "http://v").searchParams.get("token"), base64 });
  const made = await w.ok("files.create", { folderId: w.root, name: "photo.png", content: { blobId: slot.blobId } });
  const fileId = String(/fil_[a-z0-9]+/.exec(JSON.stringify(made))?.[0]);
  await w.ok("access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: w.agent.id }, level: "manage" });
  await w.go(w.thread, w.tool("files_move", { fileId, toFolderId: into }));
  assert.equal(w.q("files_file", "SELECT folder_id FROM files_file WHERE id = ?", fileId)[0]!["folder_id"], w.root);
  assert.equal(w.holds(w.thread).length, 1);
});

test("files_copy: the fact in a comment and an older version stays behind, so nobody is asked and the copy holds neither", { timeout: 120_000 }, async (t) => {
  const w = await world(t, "person", "usr_noah");
  const into = w.folderOf("Own");
  await w.give("folder", into);
  const made = await w.ok("files.create", { folderId: w.root, name: "soup.html", content: { text: `<p>${FACT}</p>` } });
  const fileId = String(/fil_[a-z0-9]+/.exec(JSON.stringify(made))?.[0]);
  await w.ok("files.write", { fileId, content: { text: "<p>Soup on Monday</p>" } });
  await w.ok("files.comments.add", { fileId, anchor: { kind: "file" }, text: FACT, ...w.key() });
  await w.ok("access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: w.agent.id }, level: "manage" });
  await w.go(w.thread, w.tool("files_copy", { fileId, toFolderId: into }));
  assert.equal(w.holds(w.thread).length, 0);
  const copies = w.q("files_file", "SELECT id, blob FROM files_file WHERE folder_id = ? AND name LIKE ?", into, "soup%");
  assert.equal(copies.length, 1);
  const { id, blob } = copies[0]!;
  assert.deepEqual(w.q("files_comment", "SELECT id FROM files_comment WHERE file_id = ?", String(id)), []);
  assert.deepEqual(w.q("files_file_version", "SELECT id FROM files_file_version WHERE file_id = ? AND blob != ?", String(id), String(blob)), []);
});
