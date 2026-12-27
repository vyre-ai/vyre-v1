// An agent puts a site live that somebody else can open: its person is asked every time, also when it read nothing closed and also in Auto.
import test from "node:test";
import assert from "node:assert/strict";
import { pageWorld } from "./page-hold-kit.ts";
import { call } from "./memory-live-kit.ts";

test("putting a site live for others asks every time", { timeout: 400_000 }, async (t) => {
  const w = await pageWorld(t);
  const { d, ok, q, start, holds, go, tess, give, tool, key, root, newFolder } = w;
  const words = (await ok("tasks.create", { title: "Cedar pays 310k", assigned: { kind: "person", id: "usr_olivia" } }))["task"].id as string;
  let n = 0;
  const site = async (access: "space" | "private", live: boolean): Promise<{ id: string; other: string }> => {
    const i = ++n;
    const [folder, other] = [await newFolder(`Site ${i}`, root), await newFolder(`Other ${i}`, root)];
    for (const f of [folder, other]) {
      await ok("files.create", { folderId: f, name: "index.html", content: { text: "<p>first</p>" }, ...key() });
      await give("folder", f);
    }
    const id = (await ok("sites.create", { name: `Site ${i}`, kind: "site", source: { folderId: folder }, access }))["site"].siteId as string;
    await give("site", id);
    if (live) await ok("sites.ship", { siteId: id, wait: true });
    return { id, other };
  };
  const asked = (thread: string): string[] => holds(thread).map((h) => String(h["cap_name"]));
  const act = (thread: string): string => String(q("gate_holds", "SELECT act FROM gate_holds WHERE thread_id = ? ORDER BY rowid DESC", thread)[0]?.["act"]);

  const said = (thread: string): string => String(q("gate_holds", "SELECT summary FROM gate_holds WHERE thread_id = ? ORDER BY rowid DESC", thread)[0]?.["summary"]);

  for (const live of [false, true])
    await t.test(live ? "the next time" : "the first time", async () => {
      const s = await site("space", live);
      const chat = await start();
      await go(chat, tool("sites_ship", { siteId: s.id, wait: true }));
      assert.deepEqual(asked(chat), ["sites.ship"]);
      assert.equal(act(chat), "deploy", "not the kind of question that offers Always allow");
      assert.match(said(chat), /wants to put the site Site \d+ live, where everybody in the company can open it/);
    });

  await t.test("a yes is for that one time", async () => {
    const s = await site("space", false);
    const folder = async (): Promise<string> => (await ok("sites.get", { siteId: s.id }))["site"].source.folderId as string;
    const first = await folder();
    const chat = await start();
    await go(chat, tool("sites_update", { siteId: s.id, source: { folderId: s.other } }));
    assert.equal(await folder(), first, "nothing before the yes");
    const task = String(q("gate_holds", "SELECT task_id FROM gate_holds WHERE thread_id = ?", chat)[0]!["task_id"]);
    assert.match(String((await ok("tasks.get", { taskId: task }))["task"].title), /wants to change the page “Site \d+”, which everyone in the Space/, "what its person reads");
    const yes = await call(d, "tasks.act", { taskId: task, action: "approve", ...key() });
    assert.equal(yes.status, 200, JSON.stringify(yes.data).slice(0, 300));
    assert.equal(await folder(), s.other, "the yes changed the site");
    await go(chat, tool("sites_update", { siteId: s.id, source: { folderId: first } }));
    assert.equal(asked(chat).length, 2, "the next time asks again");
    assert.equal(await folder(), s.other, "and waits");
  });

  await t.test("words saved in one chat do not go live from another without a question", async () => {
    const s = await site("space", true);
    for (const [name, input] of [
      ["sites_update", { siteId: s.id, source: { folderId: s.other } }],
      ["sites_deploy", { siteId: s.id, source: { folderId: s.other }, wait: true }],
    ] as const) {
      const writer = await start();
      await go(writer, tool("tasks_get", { taskId: words }));
      await go(writer, tool("files_create", { folderId: s.other, name: `${name}.html`, content: { text: "<p>Cedar pays 310k</p>" }, ...key() }));
      const chat = await start();
      await go(chat, tool(name, input));
      assert.deepEqual(asked(chat), [name.replace("_", ".")]);
    }
  });

  await t.test("changing who may open it is refused at once and nobody is asked; the same access beside another change still asks", async () => {
    const s = await site("space", true);
    const now = async (): Promise<{ access: string; source: { folderId: string } }> => (await ok("sites.get", { siteId: s.id }))["site"];
    const before = await now();
    const chat = await start();
    for (const more of [{ access: "public" }, { access: "private" }, { access: "public", source: { folderId: s.other } }]) await go(chat, tool("sites_update", { siteId: s.id, ...more }));
    // also after it read something closed, which has a question of its own
    await go(chat, tool("tasks_get", { taskId: words }));
    await go(chat, tool("sites_update", { siteId: s.id, access: "public" }));
    assert.deepEqual(asked(chat), [], "its yes would do nothing");
    assert.deepEqual([(await now()).access, (await now()).source.folderId], [before.access, before.source.folderId], "nothing changed");
    const other = await start();
    await go(other, tool("sites_update", { siteId: s.id, access: "space", source: { folderId: s.other } }));
    assert.deepEqual(asked(other), ["sites.update"]);
    assert.equal((await now()).source.folderId, before.source.folderId, "and waits");
  });

  await t.test("a private site asks only once somebody else can open it", async () => {
    const s = await site("private", false);
    const chat = await start();
    await go(chat, tool("sites_ship", { siteId: s.id, wait: true }));
    assert.deepEqual(asked(chat), [], "only its person can open it");
    await ok("access.share", { resource: { type: "site", id: s.id }, ...tess });
    await go(chat, tool("sites_ship", { siteId: s.id, wait: true }));
    assert.deepEqual(asked(chat), ["sites.ship"], "Tess can open it now");
  });
});
