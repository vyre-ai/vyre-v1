// Every read the Files screen makes, against a real server: a wrong input or a wrong name here would leave the screen half empty.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { maps } from "../ui/src/v2/files/live.ts";
import { loadFind, loadFront, loadInside } from "../ui/src/v2/files/place.ts";
import { maps as tableMaps } from "../ui/src/v2/data/live.ts";
import { loadPeeks, loadPeople } from "../ui/src/v2/files/extras.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("Files reads a real Space: what changed, find by name, and a picture of a text file", { timeout: 115_000 }, async () => {
  const r = await bootReach();
  try {
    const tree = await r.must("owner", "files.tree", {});
    const mine = tree.roots.find((x: { key: string }) => x.key === "personal").folderId;
    await r.must("owner", "files.create", { folderId: mine, name: "Pricing page.md", content: { text: "# Pricing\nSolo 9\nTeam 29" } });
    const deals = (await r.must("owner", "files.folder.create", { parentId: mine, name: "Deals" })).folder.folderId;
    await r.must("owner", "files.create", { folderId: deals, name: "In my subfolder.md", content: { text: "x" } });
    const data = createLiveProvider({ call: (cap: string, input: unknown) => r.must("owner", cap, input as Record<string, unknown>) }, maps, { now: () => 0, later: () => () => undefined } as never);
    const front = await loadFront(data);
    assert.deepEqual(front.missing, []);
    assert.ok(front.changed.some((n) => n.name === "Pricing page.md"), "a new file of my own shows under Just changed");
    assert.ok(front.changed.some((n) => n.name === "In my subfolder.md"), "so does one in a folder of mine");
    assert.deepEqual(front.changed.map((n) => n.name).filter((n) => ["AGENT.md", "agent.toml", "MAP.md", "guide.md"].includes(n)), [], "an agent's own setup is not what changed");
    // the search index catches up a moment after a write: ask until it has, within a bound
    let found = await loadFind(data, "pricing");
    for (const until = Date.now() + 30_000; !found.length && Date.now() < until; found = await loadFind(data, "pricing")) await new Promise((done) => setTimeout(done, 500));
    assert.ok(found.some((n) => n.kind === "file" && n.name === "Pricing page.md"), JSON.stringify(found));
    const peeks = new Map();
    await loadPeeks(data, front.changed, peeks);
    const file = front.changed.find((n) => n.name === "Pricing page.md")!;
    assert.match(peeks.get(file.id)?.text ?? "", /Pricing/);
    await loadPeople(data);
    assert.deepEqual(data.errors(), []);
  } finally {
    await r.stop();
  }
});

test("a list in Files opens as a table with its rows, read from the real Space", { timeout: 115_000 }, async () => {
  const r = await bootReach();
  try {
    await r.must("owner", "records.create", { type: "company", fields: { name: "Tidewater Clinic" } });
    const call = (cap: string, input: unknown) => r.must("owner", cap, input as Record<string, unknown>);
    const clock = { now: () => 0, later: () => () => undefined } as never;
    const lists = await loadInside(createLiveProvider({ call }, maps, clock), "company");
    const list = lists.nodes.find((n) => n.kind === "list" && n.id === "company");
    assert.ok(list, "the company list sits in Company");
    const table = createLiveProvider({ call }, tableMaps, clock);
    const def = (await table.get("data.table.def", { id: list.id })) as { name: string; cols: { k: string }[] };
    const got = (await table.get("data.table.rows", { id: list.id })) as { rows: Record<string, unknown>[] };
    assert.ok(def.cols.length > 0);
    assert.ok(got.rows.some((x) => x["name"] === "Tidewater Clinic"), JSON.stringify(got));
    assert.deepEqual(table.errors(), []);
  } finally {
    await r.stop();
  }
});
