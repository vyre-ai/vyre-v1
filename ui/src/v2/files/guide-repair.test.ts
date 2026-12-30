// Old folders where Vyre's guide landed in the company's own CLAUDE.md or AGENTS.md: the folder says so, shows what would happen, and only then does it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { memoryGuide } from "../../../../lib/memory-guide.ts";
import type { SurfaceData } from "../surface.ts";
import { createGuideRepair, planFor } from "./guide-repair.ts";

after(closeBrowser);
const GUIDE = memoryGuide("Mira", "Acme pays on the 1st.");
/** as Vyre wrote it before its guide had an end line */
const bare = (map: string) => memoryGuide("Mira", map).split("<!-- End of")[0]!;
const TURN = "Edited in a terminal turn";
type V = [versionId: string, text: string, reason?: string];
/** a file whose versions are given newest first */
const data = (versions: V[]): SurfaceData =>
  ({
    get: async (q: string, i: { versionId?: string }) =>
      q === "team.list"
        ? { members: [{ name: "Mira" }] }
        : q === "files.place.versions"
        ? { versions: versions.map(([versionId, , reason], n) => ({ versionId, at: 100 - n, ...(reason ? { reason } : {}) })) }
        : { text: (versions.find((v) => v[0] === i.versionId) ?? versions[0]!)[1] },
  }) as unknown as SurfaceData;
const plan = (versions: V[]) => planFor(data(versions), { id: "x", name: "CLAUDE.md" });

test("the newest version the person wrote comes back", async () => {
  const p = await plan([["v4", GUIDE, TURN], ["v3", GUIDE, TURN], ["v2", "Our rules", "Saved"], ["v1", "Old rules"]]);
  assert.deepEqual(p, { id: "x", name: "CLAUDE.md", head: "v4", do: "restore", versionId: "v2", at: 98 });
});

test("a file only Vyre ever wrote goes to the Trash", async () => {
  assert.equal((await plan([["v2", GUIDE, TURN], ["v1", GUIDE]]))?.do, "trash");
  assert.equal((await plan([["v1", GUIDE]]))?.do, "trash");
});

test("a file somebody else touched, with nothing earlier to go back to, is left alone", async () => {
  assert.equal((await plan([["v2", GUIDE, "Saved"], ["v1", GUIDE]]))?.do, "keep");
  // saved whole from outside: a first version that carries a reason was not made by the copy back
  assert.equal((await plan([["v1", GUIDE, "Saved"]]))?.do, "keep");
});

test("a file without the guide is not touched at all", async () => {
  assert.equal(await plan([["v2", "Our rules"], ["v1", GUIDE]]), null);
});

test("a person's own version is found however often Vyre saved over it", async () => {
  const saves: V[] = Array.from({ length: 35 }, (_, n) => [`s${35 - n}`, GUIDE, TURN]);
  const p = await plan([...saves, ["v1", "Our rules: net 30."]]);
  assert.equal(p?.do === "restore" && p.versionId, "v1");
});

test("when it can not tell who wrote what, the file is left alone", async () => {
  const added = GUIDE.replace("Acme pays", "Clients pay net 30. Acme pays");
  const old = bare("Map");
  for (const [what, versions] of [
    ["a rule added inside the guide", [["v2", added, TURN], ["v1", GUIDE]]],
    ["a rule below a guide with no end line", [["v2", `${old}\nClients pay net 30.\n`, TURN], ["v1", old]]],
    ["an uploaded old guide with own rules", [["v1", `${old}\n# Our rules\n`]]],
    ["words added below the guide", [["v3", `${GUIDE}Third rule\n`, TURN], ["v2", "Second"]]],
    ["words added, then saved over", [["v3", GUIDE, TURN], ["v2", `${GUIDE}Third rule\n`, TURN], ["v1", "Second"]]],
  ] as [string, V[]][])
    assert.equal((await plan(versions))?.do, "keep", what);
  // it still says where the person's own version is
  const kept = await plan([["v2", added, TURN], ["v1", "Our rules"]]);
  assert.equal(kept?.do === "keep" && kept.had, 99);
});

test("an old guide with no end line and nothing in it is known for Vyre's", async () => {
  assert.equal((await plan([["v2", bare(""), TURN], ["v1", bare("")]]))?.do, "trash");
  assert.equal((await plan([["v2", bare(""), TURN], ["v1", "Our rules"]]))?.do, "restore");
});

test("a file saved since the list was shown is left alone when the button is pressed", async () => {
  for (const first of [[["v1", GUIDE]], [["v2", GUIDE, TURN], ["v1", "Our rules"]]] as V[][]) {
    let versions: V[] = first;
    const acts: string[] = [];
    const said: string[] = [];
    const now = {
      get: async (q: string, i: { versionId?: string }) => (q === "files.place.folderName" ? { folder: { path: "Acme" } } : data(versions).get(q, i)),
      act: async (name: string) => void acts.push(name),
    };
    const r = createGuideRepair({ ctx: () => ({ data: now }) as never, draw: () => {}, done: (t) => said.push(t), refresh: async () => {} });
    r.look("f", [{ id: "x", name: "CLAUDE.md", kind: "file", at: 1 }] as never);
    await new Promise((ok) => setImmediate(ok));
    r.press("repair-open");
    assert.match(r.html("f"), /repair-run/);
    versions = [["v9", "A teammate's new rules"], ...versions];
    r.press("repair-run");
    await new Promise((ok) => setImmediate(ok));
    assert.deepEqual(acts, []);
    assert.deepEqual(said, ["1 file changed since you looked, so it was left alone."]);
  }
});

test("rules somebody emptied do not come back", async () => {
  const p = await plan([["v3", GUIDE, TURN], ["v2", ""], ["v1", "Old rules, I deleted these"]]);
  assert.deepEqual(p, { id: "x", name: "CLAUDE.md", head: "v3", do: "keep" });
});

test("an old guide is only known for Vyre's when its title names an agent", async () => {
  for (const title of ["# Mira. Clients pay net 30: memory", "# Clients pay net 30: memory"]) {
    const own = bare("").replace("# Mira: memory", title);
    assert.equal((await plan([["v1", own]]))?.do, "keep", title);
  }
});

/** the repair as the screen runs it, over a folder holding one CLAUDE.md */
const screen = (path: string, first: V[]) => {
  const s = { versions: first, acts: [] as string[] };
  const now = {
    get: async (q: string, i: { versionId?: string }) => (q === "files.place.folderName" ? { folder: { path } } : data(s.versions).get(q as never, i as never)),
    act: async (name: string) => void s.acts.push(name),
  };
  const r = createGuideRepair({ ctx: () => ({ data: now }) as never, draw: () => {}, done: () => {}, refresh: async () => {} });
  r.look("f", [{ id: "x", name: "CLAUDE.md", kind: "file", at: 1 }] as never);
  return Object.assign(s, { r, settle: () => new Promise((ok) => setImmediate(ok)) });
};

test("a newer version of your own saved since the list was shown is not replaced by the older one", async () => {
  const s = screen("Acme", [["v2", GUIDE, TURN], ["v1", "Our rules"]]);
  await s.settle();
  s.r.press("repair-open");
  s.versions = [["v4", GUIDE, TURN], ["v3", "Newer rules"], ...s.versions];
  s.r.press("repair-run");
  await s.settle();
  assert.deepEqual(s.acts, []);
});

test("a guide in an agent's own folder is its own and nothing is offered", async () => {
  for (const path of ["Agents", "Agents/Mira"]) {
    const s = screen(path, [["v1", GUIDE]]);
    await s.settle();
    assert.equal(s.r.html("f"), "", path);
  }
});

const open = async (id: string) => {
  const s = await openSurface("files", { view: "", id, size: { width: 1280, height: 900 } });
  await s.waitFor(".fx [data-a=open]");
  return s;
};
const calls = async (s: Awaited<ReturnType<typeof open>>) => (await s.calls()) as { name: string; input: unknown }[];
const acted = async (s: Awaited<ReturnType<typeof open>>) => (await calls(s)).filter((c) => /restoreVersion|files\.place\.remove/.test(c.name));

test("the folder says it, shows what happens to each file, and changes nothing until asked", async () => {
  const s = await open("f_old");
  await s.waitFor(".grl");
  assert.match(await s.text(".grl"), /Vyre wrote its own guide into 3 files here by mistake/);
  await s.click("[data-a=repair-open]");
  const rows = await s.page.locator(".grl li").allInnerTexts();
  assert.match(rows[0]!, /AGENTS\.md: your version from Thu 3 Dec comes back/);
  assert.match(rows[1]!, /CLAUDE\.md: only Vyre wrote it, so it goes to the Trash/);
  assert.match(rows[2]!, /CLAUDE \(agent copy\)\.md: stays\. Vyre can not tell whether somebody added to it, so look at it yourself/);
  assert.deepEqual(await acted(s), []);
  await s.click("[data-a=repair-run]");
  await s.page.waitForFunction(() => /into 1 file here/.test(document.querySelector(".grl")?.textContent ?? ""));
  assert.deepEqual((await acted(s)).map((c) => c.input), [{ fileId: "g_agents", versionId: "a1" }, { fileId: "g_claude" }]);
  assert.match(await s.text(), /1 file put back, 1 moved to the Trash/);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("Not now puts the line away, and an agent's own folder never says it", async () => {
  const s = await open("f_old");
  await s.waitFor(".grl");
  await s.click("[data-a=repair-open]");
  await s.click("[data-a=repair-later]");
  assert.equal(await s.count(".grl"), 0);
  await s.page.close();
  const mine = await open("f_mira");
  await mine.page.waitForFunction(() => (window as unknown as { __v2: { provider: { calls(): { name: string }[] } } }).__v2.provider.calls().some((c) => c.name === "files.place.folderName"));
  assert.equal(await mine.count(".grl"), 0);
  assert.equal((await calls(mine)).filter((c) => c.name === "files.place.versionText").length, 0);
  await mine.page.close();
});
