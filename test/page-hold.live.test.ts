// Real server, an agent in a chat that read a stranger's mail. A page only its person can see is theirs: no question. One others can see waits, and the question names them.
// A page written from those words keeps their mark, whichever chat puts it in front of others. Sharing any page with somebody new waits, from a clean chat too (test/share-asks.live.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { call, waitFor } from "./memory-live-kit.ts";
import { pageWorld, type Row } from "./page-hold-kit.ts";

test("publishing a private page asks nothing; a page others see, or one from outside words being shared, waits", { timeout: 400_000 }, async (t) => {
  const { d, agent, q, ok, mentions, start, holds, sites, writes, sayIn, publish, said, id, folderOf, fileOf, give, go, tess, noah, key, tool, root, newFolder } = await pageWorld(t);
  const dirty = await start();
  await sayIn(dirty, "TOOL inbox_needs_match {}", () => q("gate_taint", "SELECT 1 AS x FROM gate_taint WHERE thread_id = ?", dirty).length > 0);
  await sayIn(dirty, publish("Trip", "<p>1</p>"), () => writes("Trip") === 1);
  assert.deepEqual(holds(dirty), [], "a new page only its person can see asks nothing");
  await sayIn(dirty, publish("Trip", "<p>2</p>"), () => writes("Trip") === 2);
  assert.deepEqual(holds(dirty), [], "nor does changing it");

  // shared by the person: from now on a change waits, found by the title alone
  const trip = String(sites("Trip")[0]!["id"]);
  await ok("access.share", { resource: { type: "site", id: trip }, subject: { kind: "person", id: "usr_tess" }, level: "view" });
  await sayIn(dirty, publish("Trip", "<p>3</p>"), () => writes("Trip") === 3);
  assert.deepEqual(holds(dirty).map((h) => h["cap_name"]), ["sites.artifact_publish"]);
  assert.equal(writes("Trip"), 2, "nothing was written");
  const asked = (await call(d, "gate.holds.list", { states: ["held"] })).data["holds"] as Row[];
  const task = JSON.stringify(await ok("tasks.get", { taskId: asked.at(-1)?.["taskId"] }));
  assert.match(task, /change the page “Trip”, which .*Tess.* can see/, task);
  // a Deny with a reason leaves a lesson in the company's memory, which every later chat of this agent is given: the guest further down may not open it
  await ok("gate.deny", { holdId: asked.at(-1)?.["id"], taskId: asked.at(-1)?.["taskId"], mode: "drop", note: "Always ask me before you change a page that others can see" });
  assert.equal(q("memory_facts", "SELECT 1 AS x FROM memory_facts").length, 1, "the reason is kept");

  // the file behind that page: changing it in Files is no way around the question
  const folder = String(q("sites_site", "SELECT target_folder FROM sites_site WHERE id = ?", trip)[0]!["target_folder"]);
  const file = String(q("files_file", "SELECT id FROM files_file WHERE folder_id = ? AND name = 'index.html'", folder)[0]!["id"]);
  const version = (): number => Number(q("files_file", "SELECT version FROM files_file WHERE id = ?", file)[0]!["version"]);
  const was = version();
  const write = tool("files_write", { fileId: file, content: { text: "<p>from Dana</p>" } });
  await ok("chat.post", { threadId: dirty, body: write, mentions });
  await waitFor(async () => {
    await d.hooks?.pump?.();
    return version() !== was || (await said(dirty)).includes("which others can see") ? true : null;
  }, 20_000);
  assert.equal(version(), was, "readers keep the old page");
  assert.match(await said(dirty), /artifact_publish with artifactId/, "the agent is told to publish instead");
  // the page is made of the stranger's words, and a write looks at them first: so a fresh chat is sent to publishing as well
  const fresh = await start();
  await ok("chat.post", { threadId: fresh, body: write, mentions });
  await waitFor(async () => {
    await d.hooks?.pump?.();
    return version() !== was || (await said(fresh)).includes("which others can see") ? true : null;
  }, 20_000);
  assert.equal(version(), was, "nor from a fresh chat");
  // a page that never held such words, and that a colleague can open, is changed as before
  const quiet = await start();
  await sayIn(quiet, publish("Own", "<p>o</p>"), () => writes("Own") === 1);
  const own = sites("Own")[0]!;
  await ok("access.share", { resource: { type: "site", id: String(own["id"]) }, subject: { kind: "person", id: "usr_noah" }, level: "view" });
  const ownFile = q("files_file", "SELECT id, version FROM files_file WHERE folder_id = ?", String(q("sites_site", "SELECT target_folder FROM sites_site WHERE id = ?", String(own["id"]))[0]!["target_folder"]))[0]!;
  const ownVersion = (): number => Number(q("files_file", "SELECT version FROM files_file WHERE id = ?", String(ownFile["id"]))[0]!["version"]);
  await ok("access.share", { resource: { type: "file", id: String(ownFile["id"]) }, subject: { kind: "agent", id: agent.id }, level: "edit" });
  const changing = await start();
  await sayIn(changing, tool("files_write", { fileId: String(ownFile["id"]), content: { text: "<p>new</p>" } }), () => ownVersion() !== ownFile["version"]);
  assert.notEqual(ownVersion(), ownFile["version"], "a page without outside words changes as before");
  assert.deepEqual(holds(changing), [], "and asks nothing");
  // Tess is a guest: she may not open the company, and memory gave this agent words from it (the reason above). With her as a reader the same change asks once
  await ok("access.share", { resource: { type: "site", id: String(own["id"]) }, subject: { kind: "person", id: "usr_tess" }, level: "view" });
  const before = ownVersion();
  const guest = await start();
  await sayIn(guest, tool("files_write", { fileId: String(ownFile["id"]), content: { text: "<p>newer</p>" } }), () => ownVersion() !== before);
  assert.deepEqual(holds(guest).map((h) => h["cap_name"]), ["files.write"], "a guest among the readers: it asks");
  assert.equal(ownVersion(), before, "and the guest keeps the old page");

  // a site the team can open: other code behind it waits, a new name does not
  const team = (await ok("sites.create", { name: "Team site", access: "space", port: 4321 }))["site"].siteId as string;
  await ok("access.share", { resource: { type: "site", id: team }, subject: { kind: "agent", id: agent.id }, level: "edit" });
  const site = (): Record<string, unknown> => q("sites_site", "SELECT name, source FROM sites_site WHERE id = ?", team)[0]!;
  const updating = await start();
  await sayIn(updating, "TOOL inbox_needs_match {}", () => q("gate_taint", "SELECT 1 AS x FROM gate_taint WHERE thread_id = ?", updating).length > 0);
  await sayIn(updating, tool("sites_update", { siteId: team, name: "Our site" }), () => site()["name"] === "Our site");
  assert.deepEqual(holds(updating), [], "a new name asks nothing");
  await sayIn(updating, tool("sites_update", { siteId: team, source: { repo: "https://github.com/x/y", branch: "main" } }), () => site()["source"] !== null);
  assert.deepEqual(holds(updating).map((h) => h["cap_name"]), ["sites.update"], "other code behind a team site waits");
  assert.equal(site()["source"], null, "nothing was changed");

  // written from the stranger's words, then shared from a chat that never read them
  const other = await start();
  await sayIn(other, publish("Notes", "<p>n</p>"), () => writes("Notes") === 1);
  await sayIn(dirty, publish("Plan", "<p>p</p>"), () => writes("Plan") === 1);
  const share = async (thread: string, name: string): Promise<void> => {
    const id = String(sites(name)[0]!["id"]);
    await ok("access.share", { resource: { type: "site", id }, subject: { kind: "agent", id: agent.id }, level: "manage" });
    const shared = (): boolean => q("access_grants", 'SELECT 1 AS x FROM access_grants WHERE "resourceId" = ? AND "subjectId" = ?', id, "usr_tess").length > 0;
    await sayIn(thread, tool("access_share", { resource: { type: "site", id }, subject: { kind: "person", id: "usr_tess" }, level: "view", idempotencyKey: `sh-${name}` }), shared);
  };
  const clean = await start();
  await share(clean, "Notes");
  assert.deepEqual(holds(clean).map((h) => h["cap_name"]), ["access.share"], "sharing a page asks, also from a clean chat");
  const later = await start();
  await share(later, "Plan");
  assert.deepEqual(holds(later).map((h) => h["cap_name"]), ["access.share"], "the page keeps the mark");

  // its folder and its file keep it too, and so does what is made from them (each road to a reader: page-hold.roads.live.test.ts)
  for (const name of ["Plan", "Notes"]) {
    await give("folder", folderOf(name));
    await give("file", fileOf(name));
  }
  // made privately in one chat, shared in another that never saw where it came from
  for (const [name, made] of [["Copy", { fileId: fileOf("Plan") }], ["Second", { folderId: folderOf("Plan") }]] as const) {
    const making = await start();
    await go(making, tool("artifact_publish", { title: name, ...made, ...key() }));
    assert.deepEqual(holds(making), [], `${name}: private, so nothing is asked`);
    await give("site", id(name));
    const thread = await start();
    await go(thread, tool("access_share", { resource: { type: "site", id: id(name) }, ...tess, ...key() }));
    assert.equal(holds(thread).length, 1, `${name}: sharing it asks`);
    // the file behind it was written by the server, and carries the words just the same
    await give("file", fileOf(name));
    const alone = await start();
    await go(alone, tool("access_share", { resource: { type: "file", id: fileOf(name) }, ...tess, ...key() }));
    assert.equal(holds(alone).length, 1, `${name}: sharing the file behind it asks`);
  }
  // a whole folder moved to where a shared page shows it: what is deep in it counts
  const shown = await newFolder("Shown here", root);
  await give("folder", shown);
  await go(await start(), tool("artifact_publish", { title: "Shelf", folderId: shown, ...key() }));
  await ok("access.share", { resource: { type: "site", id: id("Shelf") }, ...noah });
  const parentOf = (f: string): unknown => q("files_folder", "SELECT parent_id FROM files_folder WHERE id = ?", f)[0]!["parent_id"];
  for (const from of ["Notes", "Plan"]) {
    if (from === "Plan") await ok("access.share", { resource: { type: "site", id: id("Shelf") }, ...tess });
    const top = await newFolder(`From ${from}`, root);
    await ok("files.copy", { fileId: fileOf(from), toFolderId: await newFolder("Deeper", top), name: "page.html" });
    await give("folder", top);
    const thread = await start();
    await go(thread, tool("files_folder_move", { folderId: top, toParentId: shown, ...key() }));
    assert.equal(parentOf(top), from === "Plan" ? root : shown, `moving a folder made from ${from}`);
    if (from === "Plan") assert.match(await said(thread), /which others can see/);
  }
});
