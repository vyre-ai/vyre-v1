// The one tree (step 7): what a person sees on the front and inside a folder, from the answers the product gives.
import { caption } from "./view.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import { maps } from "./live.ts";
import { addPage, loadFind, loadFront, loadInside, readAgain } from "./place.ts";
import { noneChanged } from "./view.ts";

type Answers = Record<string, (input: Record<string, unknown>) => unknown>;
const folder = (folderId: string, name: string) => ({ folderId, name, fileCount: 2, folderCount: 0 });
const BASE: Answers = {
  "sites.list": () => ({ sites: [] }),
  "files.tree": () => ({
    roots: [
      { key: "personal", title: "Personal", folderId: "fld_me", count: 0 },
      { key: "agents", title: "Agents", folderId: "fld_agents", count: 3 },
      { key: "people", title: "People", folderId: "fld_people", count: 0 },
      { key: "projects", title: "Projects", folderId: "fld_projects", count: 2 },
      { key: "shared_knowledge", title: "Shared knowledge", folderId: "fld_know", count: 1 },
      { key: "trash", title: "Trash", count: 4 },
      { key: "knowledge", title: "Knowledge", folderId: "fld_views", count: 2 },
    ],
  }),
  "files.folder.search": () => ({ folders: [{ folderId: "fld_a", name: "Demo calls", path: "Projects/Demo calls", fileCount: 2, folderCount: 0 }] }),
  "search.query": () => ({ hits: [{ id: "fil_9", title: "Demo script.md", path: "Projects/Demo calls/Demo script.md" }] }),
  "files.list": (i) =>
    i["changed"] === true
      ? { files: [{ fileId: "fil_1", name: "Plan.md", updatedAt: 5, updatedBy: "agt_1", kind: "markdown" }, { fileId: "fil_8", name: "Mine.txt", updatedAt: 3 }, { fileId: "fil_7", name: "Old.md", updatedAt: 1 }], total: 3 }
      : i["folder"] === "fld_projects"
      ? { folders: [folder("fld_b", "Website"), folder("fld_a", "Demo calls"), folder("fld_drive", "Marketing")], files: [], total: 3 }
      : i["folder"] === "fld_know"
        ? { folders: [], files: [{ fileId: "fil_2", name: "Handbook.pdf", updatedAt: 1 }], total: 1 }
        : { folders: [], files: [{ fileId: "fil_3", name: "a.txt", updatedAt: 1 }], total: 250, next: "c2" },
  "schema.types.list": () => ({ types: [{ key: "lead", plural: "Leads", rowCount: 318 }, { key: "customer", plural: "Customers", rowCount: 214, syncedFrom: "HubSpot" }, { key: "envelope", plural: "Envelopes", rowCount: 0, system: true }] }),
  "mounts.database_list": () => ({ databases: [] }),
  "mounts.list": () => ({ mounts: [{ folderId: "fld_drive", name: "Marketing", provider: "Google Drive", state: "failing" }] }),
};
const data = (over: Answers = {}) => {
  const answers = { ...BASE, ...over };
  return createLiveProvider({ call: async (cap: string, input: unknown) => answers[cap]!(input as Record<string, unknown>) }, maps, { now: () => 0, later: () => () => undefined } as never);
};

test("the front: project folders by name, then Company, then the places that hold something; drives apart", async () => {
  const f = await loadFront(data());
  assert.deepEqual(f.folders.map((n) => n.name), ["Demo calls", "Website", "Company", "Personal", "Agents"]);
  assert.deepEqual(f.drives.map((n) => [n.name, n.from, n.away]), [["Marketing", "Google Drive", true]]);
  assert.deepEqual(f.changed.map((n) => [n.name, n.by]), [["Plan.md", "agt_1"], ["Mine.txt", undefined], ["Old.md", undefined]]);
  assert.equal(f.folders.find((n) => n.name === "Company")?.count, 3);
  assert.deepEqual(f.missing, []);
});

test("Company holds the lists as things to open, with their rows and where they come from, then the shared files", async () => {
  const c = await loadInside(data(), "company");
  assert.deepEqual(c.nodes.map((n) => [n.kind, n.name, n.count, n.from]), [
    ["list", "Customers", 214, "HubSpot"],
    ["list", "Leads", 318, undefined],
    ["file", "Handbook.pdf", undefined, undefined],
  ]);
  assert.equal(c.total, 3);
});

test("every project is a folder on the front, past the first page", async () => {
  const all = Array.from({ length: 105 }, (_, n) => folder(`fld_p${n}`, `Project ${String(n).padStart(3, "0")}`));
  const list = BASE["files.list"]!;
  const f = await loadFront(data({ "files.list": (i) => (i["folder"] === "fld_projects" ? (i["cursor"] ? { folders: all.slice(100), files: [], total: 105 } : { folders: all.slice(0, 100), files: [], total: 105, next: "100" }) : list(i)) }));
  assert.equal(f.folders.filter((n) => n.name.startsWith("Project ")).length, 105);
});

test("a long folder says there is more", async () => {
  const p = await loadInside(data(), "fld_a");
  assert.deepEqual([p.total, p.next], [250, "c2"]);
});

test("a part that cannot be read is named, and the rest still shows", async () => {
  const f = await loadFront(data({ "mounts.list": () => { throw new Error("no"); } }));
  assert.deepEqual(f.missing, ["drives"]);
  assert.ok(f.folders.length > 0);
});

test("the tree itself failing is a failure, never an empty screen", async () => {
  await assert.rejects(loadFront(data({ "files.tree": () => { throw new Error("no"); } })));
});

test("finding by name shows folders first and says which folder each file is in", async () => {
  const r = await loadFind(data(), " demo ");
  assert.deepEqual(r.map((n) => [n.kind, n.name, n.where]), [["folder", "Demo calls", "Projects"], ["file", "Demo script.md", "Demo calls"]]);
  assert.deepEqual(await loadFind(data(), "  "), []);
});

test("a connected database stands with the drives, and opening it lists its tables", async () => {
  const d = data({
    "mounts.database_list": () => ({ databases: [{ databaseId: "mdb_1", name: "Shop" }] }),
    "mounts.database_tables": () => ({ tables: [{ id: "public.orders", schema: "public", name: "orders" }, { id: "billing.invoices", schema: "billing", name: "invoices" }] }),
  });
  const f = await loadFront(d);
  assert.deepEqual(f.drives.map((n) => [n.kind, n.name]), [["drive", "Marketing"], ["database", "Shop"]]);
  const inside = await loadInside(d, "mdb_1");
  assert.deepEqual(inside.nodes.map((n) => [n.kind, n.name, n.id]), [["dbtable", "orders", "mdb_1|public.orders"], ["dbtable", "billing.invoices", "mdb_1|billing.invoices"]]);
});

test("a published page shows as the page, not as the files behind it, on the front, in a folder and in a search", async () => {
  const sites = () => ({ sites: [{ siteId: "sit_1", name: "December numbers", updatedAt: 9, folderId: "fld_page" }] });
  const d = data({
    "sites.list": sites,
    "files.list": (i) =>
      i["changed"] === true
        ? { files: [{ fileId: "fil_i", folderId: "fld_page", name: "index.html", updatedAt: 9 }, { fileId: "fil_c", folderId: "fld_page", name: "style.css", updatedAt: 8 }, { fileId: "fil_1", folderId: "fld_x", name: "Plan.md", updatedAt: 5 }] }
        : i["folder"] === "fld_arts"
          ? { folders: [folder("fld_page", "December numbers"), folder("fld_other", "Other")], files: [], total: 2 }
          : BASE["files.list"]!(i),
  });
  const front = await loadFront(d);
  assert.deepEqual(front.changed.map((n) => [n.kind, n.id, n.name]), [["page", "sit_1", "December numbers"], ["file", "fil_1", "Plan.md"]]);
  assert.deepEqual(front.missing, []);
  const inside = await loadInside(d, "fld_arts");
  assert.deepEqual(inside.nodes.map((n) => [n.kind, n.id]), [["page", "sit_1"], ["folder", "fld_other"]]);
});

test("pages that cannot be read are said, and the rest still draws", async () => {
  const front = await loadFront(data({ "sites.list": () => { throw new Error("no"); } }));
  assert.deepEqual(front.missing, ["pages"]);
  assert.ok(front.folders.length > 0);
});

test("a folder says what it holds: folders are not counted as files", async () => {
  const f = await loadFront(data({ "files.tree": () => ({ roots: [{ key: "agents", title: "Agents", folderId: "fld_agents", count: 1, folderCount: 1 }, { key: "people", title: "People", folderId: "fld_people", count: 3, folderCount: 1 }, { key: "personal", title: "Personal", folderId: "fld_me", count: 2, folderCount: 0 }] }) }));
  const said = new Map(f.folders.map((n) => [n.name, caption(n, 0)]));
  assert.deepEqual([said.get("Agents"), said.get("People"), said.get("Personal")], ["1 folder", "1 folder, 2 files", "2 files"]);
});

test("a part an older server does not have stays quiet; one that fails is still named", async () => {
  const fail = (code: string) => () => { throw Object.assign(new Error("no"), { code }); };
  const older = await loadFront(data({ "mounts.database_list": fail("validation.unknown_capability") }));
  assert.deepEqual(older.missing, []);
  const broken = await loadFront(data({ "mounts.database_list": fail("internal") }));
  assert.deepEqual(broken.missing, ["databases"]);
});

test("\"Nothing has changed yet\" is not said when what changed could not be read", async () => {
  const fail = () => { throw Object.assign(new Error("no"), { code: "internal" }); };
  const broken = await loadFront(data({ "files.list": (i) => (i["changed"] ? fail() : BASE["files.list"]!(i)) }));
  assert.equal(noneChanged(broken.missing), "");
  assert.match(noneChanged((await loadFront(data({}))).missing), /Nothing has changed yet/);
});

/** A Company whose shared knowledge comes in two pages. */
const paged = () => data({ "files.list": (i) => (i["cursor"] ? { files: [{ fileId: "fil_second", name: "Second.pdf", updatedAt: 1 }], total: 2 } : { files: [{ fileId: "fil_first", name: "First.pdf", updatedAt: 2 }], total: 2, next: "2" }) });

test("more of a folder keeps what the folder said of itself, so a file can still be added in Company", async () => {
  const d = paged();
  const first = await loadInside(d, "company");
  const both = addPage(first, await loadInside(d, "company", first.next));
  assert.deepEqual([both.into, both.total, both.next], ["fld_know", first.total, undefined]);
  assert.deepEqual(both.nodes.slice(-2).map((n) => n.name), ["First.pdf", "Second.pdf"]);
});

test("a folder read again is read as far as it had been, so what More brought stays", async () => {
  const d = paged();
  const shown = (await loadInside(d, "fld_x")).nodes.length;
  assert.deepEqual((await readAgain(d, "fld_x", shown)).nodes.map((n) => n.name), ["First.pdf"]);
  assert.deepEqual((await readAgain(d, "fld_x", shown + 1)).nodes.map((n) => n.name), ["First.pdf", "Second.pdf"]);
});
