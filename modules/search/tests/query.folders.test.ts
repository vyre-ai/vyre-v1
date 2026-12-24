// Folders in top search: they are not in the shared index. search.query asks files.folder.search as the asker, so the files module decides which folders a person or an agent finds.
import test from "node:test";
import assert from "node:assert/strict";
import { query } from "../handlers/query.ts";
import { contractErrors, harness } from "../fixtures/harness.ts";

const folders = [
  { folderId: "fld_desk", name: "Front desk", path: "Projects/Front desk", updatedAt: 5 },
  { folderId: "fld_home", name: "Desk notes", path: "Agents/Ava/Desk notes", updatedAt: 6 },
];
const respond = { "files.folder.search": () => ({ folders }) };

test("an empty folder is found by its name, with a link that opens it; an agent home is not offered", async () => {
  const h = harness({ respond });
  const out = await query(h.ctx, { q: "desk" });
  assert.deepEqual(
    out.hits.map((x) => [x.kind, x.id, x.title, x.path, x.link]),
    [["folder", "fld_desk", "Front desk", "Projects/Front desk", "vyre://folder/fld_desk"]],
  );
  assert.deepEqual(contractErrors("search.query", "out", out), []);
});

test("types narrows to folders, and leaves them out when it asks for something else", async () => {
  const h = harness({ respond });
  assert.deepEqual((await query(h.ctx, { q: "desk", types: ["folder"] })).hits.map((x) => x.id), ["fld_desk"]);
  assert.deepEqual((await query(h.ctx, { q: "desk", types: ["file"] })).hits, []);
});

test("an agent finds a folder in its own home", async () => {
  const h = harness({ respond });
  const agent = { ...h.ctx, principal: { ...h.ctx.principal, kind: "agent" as const } };
  assert.deepEqual((await query(agent, { q: "desk" })).hits.map((x) => x.id), ["fld_desk", "fld_home"]);
});
