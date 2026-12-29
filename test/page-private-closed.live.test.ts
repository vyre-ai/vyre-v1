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

test("after a closed read in a chat with somebody who can not open it: publishing asks, for its title shows there", { timeout: 400_000 }, async (t) => {
  const { ok, holds, writes, sayIn, tool, give, go, key, newFolder, root, agent } = await pageWorld(t);
  const folder = await newFolder("Pay", root);
  const file = String((await ok("files.create", { folderId: folder, name: "pay.md", content: { text: "Dana earns 91000" } }))["file"].fileId);
  await give("file", file);
  const made = await ok("chat.start", { kind: "chat", agentIds: [agent.id], personId: "usr_tess" });
  const thread = String(made["thread"].threadId);
  await go(thread, tool("files_read", { fileId: file, as: "text" }));
  await sayIn(thread, tool("artifact_publish", { title: "Dana pay review", html: "<p>1</p>", ...key() }), () => writes("Dana pay review") === 1);
  assert.deepEqual(holds(thread).map((h) => h["cap_name"]), ["sites.artifact_publish"]);
});

test("after a closed read: changing a page somebody else can open still asks", { timeout: 400_000 }, async (t) => {
  const { ok, start, holds, writes, sayIn, tool, id, give, go, tess, key, newFolder, root } = await pageWorld(t);
  const folder = await newFolder("Pay", root);
  const file = String((await ok("files.create", { folderId: folder, name: "pay.md", content: { text: "Dana earns 91000" } }))["file"].fileId);
  await give("file", file);
  await go(await start(), tool("artifact_publish", { title: "team board", html: "<p>b</p>", ...key() }));
  await ok("access.share", { resource: { type: "site", id: id("team board") }, ...tess });
  await give("site", id("team board"));
  const thread = await start();
  await go(thread, tool("files_read", { fileId: file, as: "text" }));
  await sayIn(thread, tool("artifact_publish", { title: "team board", html: "<p>2</p>", ...key() }), () => writes("team board") === 2);
  assert.deepEqual(holds(thread).map((h) => h["cap_name"]), ["sites.artifact_publish"]);
});

// A page is closed only if what holds its words is closed too: the folder behind it, and every agent besides the one publishing.
for (const [how, open] of [
  ["its folder also feeds a page somebody else can open", async (w: Awaited<ReturnType<typeof pageWorld>>) => {
    const two = String((await w.ok("sites.create", { name: "Two", folderId: w.folderOf("plan") }))["site"].siteId);
    await w.ok("access.share", { resource: { type: "site", id: two }, ...w.tess });
  }],
  ["another agent can open it", async (w: Awaited<ReturnType<typeof pageWorld>>) => {
    const other = await newAgent(w.d, "Second");
    await w.ok("access.share", { resource: { type: "site", id: w.id("plan") }, subject: { kind: "agent", id: other.id }, level: "view" });
  }],
  ["one of its files is shared with somebody", async (w: Awaited<ReturnType<typeof pageWorld>>) => {
    await w.ok("access.share", { resource: { type: "file", id: w.fileOf("plan") }, ...w.tess });
  }],
  ["one of its files has a link that opens", async (w: Awaited<ReturnType<typeof pageWorld>>) => {
    // nothing in the product makes this link yet, so the row is written as the server would keep it
    w.put("INSERT INTO files_external_link (id, file_id, token_hash, created_by, created_at) VALUES (?, ?, ?, ?, 1)", "files_external_link", "lnk_t", w.fileOf("plan"), "h", "usr_olivia");
  }],
  ["the page is open to the whole company", async (w: Awaited<ReturnType<typeof pageWorld>>) => {
    await w.ok("sites.update", { siteId: w.id("plan"), access: "space" });
  }],
  ["the page is open to anyone with its address", async (w: Awaited<ReturnType<typeof pageWorld>>) => {
    await w.ok("sites.update", { siteId: w.id("plan"), access: "public" });
  }],
] as const)
  test(`after a closed read: changing a private page asks when ${how}`, { timeout: 400_000 }, async (t) => {
    const w = await pageWorld(t);
    const { ok, start, holds, writes, sayIn, tool, id, give, go, key, newFolder, root } = w;
    const folder = await newFolder("Pay", root);
    const file = String((await ok("files.create", { folderId: folder, name: "pay.md", content: { text: "Dana earns 91000" } }))["file"].fileId);
    await give("file", file);
    await go(await start(), tool("artifact_publish", { title: "plan", html: "<p>b</p>", ...key() }));
    await open(w);
    await give("site", id("plan"));
    const thread = await start();
    await go(thread, tool("files_read", { fileId: file, as: "text" }));
    await sayIn(thread, tool("artifact_publish", { title: "plan", html: "<p>2</p>", ...key() }), () => writes("plan") === 2);
    assert.deepEqual(holds(thread).map((h) => h["cap_name"]), ["sites.artifact_publish"]);
  });
