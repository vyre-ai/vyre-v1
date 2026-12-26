// Moving never opens a closed project or deal: the folder of one is not moved, and what lies in a closed one is not moved out.
import test from "node:test";
import assert from "node:assert/strict";
import { moveRefused, staysPut } from "../src/gateway/closed-moves.ts";
import { createResourceRegistrar } from "../src/gateway/resources.ts";
import type { ResourceRow } from "../../kernel/src/authorize/index.ts";

const row = (id: string, type: string, parent_id: string | null, home?: string): ResourceRow => ({
  id, type, parent_id, label: 0, owner_id: "usr_noah", holds: 0, ...(home === undefined ? {} : { home }),
});
const rows = new Map(
  [
    row("spc_1", "space", null),
    row("project", "record_type", "spc_1"),
    row("rec_closed", "record", null, "project"),
    row("rec_open", "record", "project"),
    row("rec_half", "record", "project"),
    row("fld_projects", "folder", "spc_1"),
    row("fld_closed", "folder", "rec_closed"),
    row("fld_sub", "folder", "fld_closed"),
    row("fld_open", "folder", "rec_open"),
    // the folder itself was closed, its record was not
    row("fld_half", "folder", null, "rec_half"),
    // only a folder inside an open project was closed
    row("fld_wages", "folder", null, "fld_open"),
    row("fld_wages_sub", "folder", "fld_wages"),
    row("fil_wages", "file", "fld_wages"),
    row("fil_wages_deep", "file", "fld_wages_sub"),
    row("fld_mine", "folder", null),
    row("fil_closed", "file", "fld_closed"),
    row("fil_deep", "file", "fld_sub"),
    row("fil_open", "file", "fld_open"),
    row("fil_half", "file", "fld_half"),
    row("fil_mine", "file", "fld_mine"),
  ].map((r) => [r.id, r]),
);
const NOAH = { kind: "person", id: "usr_noah" };
const ask = (type: string, payload: unknown, who = NOAH): string | null => moveRefused([{ type, payload }], (id) => rows.get(id), who);
const file = (fileId: string, toFolderId: string): string | null => ask("file.moved", { fileId, toFolderId });
const folder = (folderId: string, toParentId: string): string | null => ask("folder.moved", { folderId, toParentId });

test("the folder of a project or a deal is not moved, closed or open", () => {
  for (const f of ["fld_closed", "fld_open", "fld_half"]) assert.match(folder(f, "fld_projects") ?? "", /stays where it is/, f);
});
test("what is in a closed one is not moved out, not even into another project, nor brought back from the Trash elsewhere", () => {
  for (const [f, to] of [["fil_closed", "fld_projects"], ["fil_closed", "fld_open"], ["fil_deep", "fld_projects"], ["fil_half", "fld_projects"]] as const)
    assert.match(file(f, to) ?? "", /stays in that folder/, `${f} to ${to}`);
  assert.match(folder("fld_sub", "fld_open") ?? "", /stays in that folder/);
  assert.match(ask("file.restored", { fileId: "fil_closed", folderId: "fld_open", movedTo: "fld_open" }) ?? "", /stays in that folder/);
});
test("what is in a closed folder inside an open project does not leave the project; the closed folder itself may, for it stays closed", () => {
  for (const f of ["fil_wages", "fil_wages_deep"]) assert.match(file(f, "fld_projects") ?? "", /stays in that project/, f);
  assert.match(folder("fld_wages_sub", "fld_projects") ?? "", /stays in that project/);
  assert.match(ask("item.moved", { resource: { type: "file", id: "fil_wages" }, toFolderId: "fld_mine" }) ?? "", /stays in that project/);
  const find = (id: string): ResourceRow | undefined => (id === "fil_shelf" ? row("fil_shelf", "file", "fld_mine") : rows.get(id));
  assert.match(staysPut(find, "fil_shelf", "fld_projects", NOAH, "fld_wages") ?? "", /stays in that project/, "one on a shelf");
  assert.equal(folder("fld_wages", "fld_projects"), null);
  assert.equal(file("fil_wages", "fld_wages_sub"), null);
  assert.equal(file("fil_wages", "fld_open"), null, "inside the project it moves as always");
  assert.equal(file("fil_open", "fld_projects"), null, "what lies beside it is not held");
});
test("inside it, into it, and out of an open one, things move as always", () => {
  assert.equal(file("fil_closed", "fld_sub"), null);
  assert.equal(file("fil_deep", "fld_closed"), null);
  assert.equal(file("fil_open", "fld_projects"), null);
  assert.equal(file("fil_mine", "fld_closed"), null);
  assert.equal(file("fil_mine", "fld_projects"), null);
  assert.equal(ask("file.restored", { fileId: "fil_closed", folderId: "fld_closed" }), null);
});
test("the server's own filing is not refused; a service of somebody else is", () => {
  assert.equal(ask("file.moved", { fileId: "fil_closed", toFolderId: "fld_open" }, { kind: "service", id: "svc_host" }), null);
  assert.notEqual(ask("file.moved", { fileId: "fil_closed", toFolderId: "fld_open" }, { kind: "service", id: "svc_other" }), null);
});
test("a file on a shared shelf still belongs to the closed project it lies in", () => {
  const find = (id: string): ResourceRow | undefined => (id === "fil_shelf" ? row("fil_shelf", "file", "fld_mine") : rows.get(id));
  assert.match(staysPut(find, "fil_shelf", "fld_open", NOAH, "fld_sub") ?? "", /stays in that folder/);
  assert.equal(staysPut(find, "fil_shelf", "fld_closed", NOAH, "fld_sub"), null);
  assert.equal(staysPut(find, "fil_shelf", "fld_projects", NOAH, "fld_open"), null);
  assert.match(ask("item.moved", { resource: { type: "file", id: "fil_closed" }, toFolderId: "fld_mine" }) ?? "", /stays in that folder/);
});
test("a project's folder the server files into a Restricted folder keeps its tie and takes that mark", () => {
  const marked = new Map([...rows, ["fld_hr", { ...row("fld_hr", "folder", "spc_1"), label: 3 }], ["fld_in_hr", row("fld_in_hr", "folder", "fld_hr")]]);
  const r = createResourceRegistrar({
    events: [{ name: "folder.moved", subject: { type: "folder", id: "/folderId" } }],
    exists: (id) => marked.has(id),
    resource: (id) => marked.get(id),
  });
  const filed = (folderId: string, toParentId: string): unknown =>
    r
      .register({
        cap: { name: "x.move", resource: { type: "space" } },
        input: {},
        space: "spc_1",
        owner: "usr_noah",
        principal: { kind: "service", id: "svc_host" },
        events: [{ type: "folder.moved", payload: { folderId, toParentId } }],
      } as never)
      .map((x) => [x.id, x.parent_id, x.label]);
  assert.deepEqual(filed("fld_closed", "fld_in_hr"), [["fld_closed", "rec_closed", 3]]);
  assert.deepEqual(filed("fld_closed", "fld_projects"), [], "an ordinary place changes nothing");
});
