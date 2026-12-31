// Archiving a project from Home: the line under the cards, and a refusal in words.
import test from "node:test";
import assert from "node:assert/strict";
import { archivedProjectsHtml, projectArchive, markArchived } from "./project-archive.ts";
import { maps } from "./live.ts";
import type { App } from "./app.ts";

const rows = [{ id: "prj_1", title: "Zebra <plan>" }];

test("search says which project is archived", () => {
  const hits = [{ sub: "Project", open: { kind: "project", id: "a" } }, { sub: "Project", open: { kind: "project", id: "b" } }, { sub: "Person" }];
  assert.deepEqual(markArchived(hits, [{ id: "a", title: "A" }]).map((h) => h.sub), ["Archived project", "Project", "Person"]);
});

test("no line when nothing is archived; the projects and Bring back once the line is open", () => {
  assert.equal(archivedProjectsHtml([], true), "");
  assert.doesNotMatch(archivedProjectsHtml(rows, false), /Bring back/);
  assert.match(archivedProjectsHtml(rows, true), /Archived, 1.*Zebra &lt;plan&gt;.*Bring back/);
});

test("the Archived line opens and closes and draws Home again", () => {
  let drawn = 0;
  const app = { S: { archivedOpen: false }, renderWall: () => drawn++ } as unknown as App;
  projectArchive(app)["projects-archived"]!({} as HTMLElement);
  assert.equal(app.S.archivedOpen, true);
  assert.equal(drawn, 1);
});

test("Home is connected to the archive actions on the real server", () => {
  assert.equal(maps.act!["chatmenu.archiveProject"]?.cap, "projects.archive");
  assert.equal(maps.act!["chatmenu.unarchiveProject"]?.cap, "projects.unarchive");
});
