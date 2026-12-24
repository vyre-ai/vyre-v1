// A link may name a project by its own id, or one Home does not list.
import test from "node:test";
import assert from "node:assert/strict";
import { findProject, known, unlisted } from "./find-project.ts";
import { paneFor } from "./stage.ts";
import type { App } from "./app.ts";
import type { Project } from "./types.ts";

const listed = [{ id: "gol_1", projectId: "prj_1", title: "Book calls" } as Project];
const app = (answer: (id: string) => { name: string } | null): App =>
  ({ S: { projects: listed }, found: [], get: async (_n: string, i: { projectId: string }) => { const r = answer(i.projectId); if (!r) throw new Error("not found"); return r; } }) as unknown as App;

test("a project link opens the project Home lists under its goal", () => {
  assert.equal(unlisted({ kind: "project", id: "prj_1" }, listed), false);
  assert.equal(paneFor({ kind: "project", id: "prj_1" }, listed)?.key, "room.gol_1");
});

test("a project with no goal is read by its id and opens under its own name", async () => {
  const a = app(() => ({ name: "Zebra project" }));
  assert.equal(unlisted({ kind: "project", id: "prj_2" }, known(a)), true);
  assert.equal(await findProject(a, "prj_2"), true);
  assert.equal(paneFor({ kind: "project", id: "prj_2" }, known(a))?.title, "Zebra project");
});

test("a project that cannot be read is not opened", async () => {
  const a = app(() => null);
  assert.equal(await findProject(a, "prj_9"), false);
  assert.equal(paneFor({ kind: "project", id: "prj_9" }, known(a)), null);
});
