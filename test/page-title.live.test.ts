// Real server: an agent that read a task a guest may not open changes a page the guest reads. It asks, however it names the page, and whatever of the page is shared.
import test from "node:test";
import assert from "node:assert/strict";
import { pageWorld } from "./page-hold-kit.ts";

test("closed words on a guest's page ask, also when the page is named by its title alone", { timeout: 300_000 }, async (t) => {
  const { ok, start, holds, writes, go, publish, tess, id, folderOf, fileOf, tool, key } = await pageWorld(t);
  const task = (await ok("tasks.create", { title: "Cedar pays 310k", assigned: { kind: "person", id: "usr_olivia" } }))["task"].id as string;
  const made = async (name: string): Promise<void> => go(await start(), publish(name, "<p>first</p>"));
  const read = async (): Promise<string> => {
    const thread = await start();
    await go(thread, tool("tasks_get", { taskId: task }));
    return thread;
  };
  for (const name of ["Whole", "Folder", "File", "Mine"]) await made(name);
  await ok("access.share", { resource: { type: "site", id: id("Whole") }, ...tess });
  await ok("access.share", { resource: { type: "folder", id: folderOf("Folder") }, ...tess });
  await ok("access.share", { resource: { type: "file", id: fileOf("File") }, ...tess });

  const html = "<p>Cedar pays 310k</p>";
  const ways: Record<string, (name: string) => string> = {
    "by its title": (name) => publish(name, html),
    "by its title with spaces around it": (name) => publish(`  ${name} `, html),
    "by its id": (name) => tool("artifact_publish", { title: name, artifactId: id(name), html, ...key() }),
  };
  for (const [way, line] of Object.entries(ways))
    for (const name of ["Whole", "Folder", "File"]) {
      const thread = await read();
      await go(thread, line(name));
      assert.deepEqual(holds(thread).map((h) => h["cap_name"]), ["sites.artifact_publish"], `${name}, ${way}: it asks`);
      assert.equal(writes(name), 1, `${name}, ${way}: nothing was written`);
    }

  // a page only its person can open, and a new one, ask nothing
  const quiet = await read();
  await go(quiet, publish("Mine", html));
  await go(quiet, publish("Brand new", html));
  assert.deepEqual(holds(quiet), []);
  assert.equal(writes("Mine"), 2);
  assert.equal(writes("Brand new"), 1);
});
