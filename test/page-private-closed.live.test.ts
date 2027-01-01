// A page only the asking person can open goes up with no question also after the agent read something not open to everyone: nobody new can read it. The words are judged when the page is shared, and then it asks.
import test from "node:test";
import assert from "node:assert/strict";
import { newAgent } from "./memory-live-kit.ts";
import { pageWorld } from "./page-hold-kit.ts";

test("after a closed read: a private page asks nothing, sharing it asks", { timeout: 400_000 }, async (t) => {
  const { ok, start, holds, writes, sayIn, tool, id, give, go, tess, key, newFolder, root, answers } = await pageWorld(t);
  const folder = await newFolder("Pay", root);
  const file = String((await ok("files.create", { folderId: folder, name: "pay.md", content: { text: "Dana earns 91000" } }))["file"].fileId);
  await give("file", file);
  const thread = await start();
  await go(thread, tool("files_read", { fileId: file, as: "text" }));
  await sayIn(thread, tool("artifact_publish", { title: "zoom findings", html: "<p>1</p>", ...key() }), () => writes("zoom findings") === 1);
  assert.deepEqual(holds(thread), [], "new private page");
  await sayIn(thread, tool("artifact_publish", { title: "zoom and more", artifactId: id("zoom findings"), html: "<p>2</p>", ...key() }), () => writes("zoom findings") === 2 || writes("zoom and more") === 2);
  assert.deepEqual(holds(thread), [], "the same page again");
  const share = tool("access_share", { resource: { type: "site", id: id("zoom findings") }, ...tess, ...key() });
  await sayIn(thread, share, () => answers(thread) > 3);
  assert.deepEqual(holds(thread).map((h) => h["cap_name"]), ["access.share"], "sharing it from the same chat asks");
  const fresh = await start();
  await sayIn(fresh, tool("access_share", { resource: { type: "site", id: id("zoom findings") }, ...tess, ...key() }), () => answers(fresh) > 0);
  assert.deepEqual(holds(fresh).map((h) => h["cap_name"]), ["access.share"], "sharing it from a chat that read nothing asks too");
});
