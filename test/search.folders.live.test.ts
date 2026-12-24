// Top search finds a folder only for somebody who may open it: a folder of a project closed to them, and a Confidential folder, checked against files.folder.get for the same person.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { assistantReady, bootHour, twoMembers } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
let h: Any, a: Any, b: Any;
let closed: string, secret: string;
const key = (): string => `folders-${++k}`;

before(async () => {
  h = await bootHour("search-folders");
  ({ a, b } = await twoMembers(h));
  await assistantReady(a);
  await assistantReady(b);
  const project = await a.call("projects.create", { type: "project", title: "Kestrel zebra", idempotencyKey: key() });
  await h.d.hooks!.pump();
  const tree = await a.call("files.tree", {});
  const root = (name: string): string => tree.roots.find((r: Any) => r.key === name).folderId;
  closed = (await a.call("files.folder.search", { q: "Kestrel zebra" })).folders[0].folderId; // the folder the project made for itself
  secret = (await a.call("files.folder.create", { parentId: root("shared_knowledge"), name: "Salary zebra", idempotencyKey: key() })).folder.folderId;
  await h.owner.call("files.folder.settings", { folderId: secret, label: "confidential", idempotencyKey: key() });
  await a.call("access.audience_set", { resource: { type: "record", id: project.recordId }, audience: "added", idempotencyKey: key() });
  await h.d.hooks!.pump();
}, { timeout: 300_000 });
after(async () => { await h.stop(); });

test("search offers a folder exactly to those who may open it", { timeout: 200_000 }, async () => {
  const seen: Record<string, string[]> = {};
  for (const [name, who] of [["owner", h.owner], ["maker", a], ["colleague", b]] as const) {
    const found: string[] = (await who.call("search.query", { q: "zebra", types: ["folder"] })).hits.map((x: Any) => x.id);
    for (const id of [closed, secret])
      assert.equal(found.includes(id), (await who.attempt("files.folder.get", { folderId: id })).ok, `${name} ${id === closed ? "closed project" : "Confidential"}`);
    seen[name] = found;
  }
  assert.ok(seen["maker"]!.includes(closed), "the maker finds their closed project folder");
  assert.ok(!seen["colleague"]!.includes(closed), "a colleague outside the project does not");
});
