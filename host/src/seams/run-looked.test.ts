import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { namedAtStart, shownTo, touchedBy } from "./run-looked.ts";

const TYPES: Record<string, string> = { fil: "file", fld: "folder", cld: "calendar", evt: "event" };
const typeOf = (id: string): string | undefined => (/^[a-z]{3}_/.test(id) ? TYPES[id.slice(0, 3)] : undefined);

test("a step was shown the place it looked in and each thing in the answer", () => {
  const events = { events: [{ calendarId: "cld_own", title: "Surgery" }] };
  assert.deepEqual(shownTo("calendar.list_events", { type: "space", id: "spc_1" }, events, typeOf), [{ type: "space", id: "spc_1" }, { type: "calendar", id: "cld_own" }]);
});
test("a search that found nothing still counts the place it looked in", () => {
  assert.deepEqual(shownTo("files.list", { type: "folder", id: "fld_1" }, { files: [] }, typeOf), [{ type: "folder", id: "fld_1" }]);
});
test("words that name no thing count as closed", () => {
  assert.deepEqual(shownTo("x.read", null, { text: "Surgery" }, typeOf), [{ type: "*", id: null }]);
});
test("what started a run names its things, not the folder a file is in", () => {
  assert.deepEqual(namedAtStart({ file: { fileId: "fil_1", folderId: "fld_home", name: "Offer" } }, typeOf), [{ type: "file", id: "fil_1" }]);
  assert.deepEqual(namedAtStart({ calendarId: "cld_own", title: "Surgery" }, typeOf), [{ type: "calendar", id: "cld_own" }]);
  assert.deepEqual(namedAtStart({ text: "typed by hand" }, typeOf), []);
  assert.deepEqual(namedAtStart(null, typeOf), []);
});
test("a step that changes a file tells about that file, also when it fails", () => {
  assert.deepEqual(touchedBy("files.move", { fileId: "fil_1", toFolderId: "fld_open" }, typeOf), [{ type: "file", id: "fil_1" }, { type: "folder", id: "fld_open" }]);
  assert.deepEqual(touchedBy("sheets.update_row", { fileId: "fil_1", key: { column: "Client", value: "Zed" }, values: {} }, typeOf), [{ type: "file", id: "fil_1" }]);
  assert.deepEqual(touchedBy("documents.fill", { templateFileId: "fil_1", intoFolderId: "fld_open" }, typeOf), [{ type: "file", id: "fil_1" }, { type: "folder", id: "fld_open" }]);
});
test("adding a row and sharing say nothing about the file, and a step that names no file has none", () => {
  assert.deepEqual(touchedBy("sheets.append_rows", { fileId: "fil_1", rows: [{ a: "1" }] }, typeOf), []);
  assert.deepEqual(touchedBy("files.share", { fileId: "fil_1", level: "view" }, typeOf), []);
  assert.deepEqual(touchedBy("x.y", null, typeOf), []);
});
test("every changing step that takes a file tells about it, but for the two that are listed", () => {
  const caps = new Map((registry.capabilities as unknown as { name: string; effects: string; bindings?: unknown; input: unknown }[]).map((c) => [c.name, c] as const));
  const steps = registry.steps as unknown as { cap?: string }[];
  const names = [...new Set(steps.flatMap((s) => (s.cap ? [s.cap] : [])))].filter((n) => caps.get(n)?.effects === "write").sort();
  const tells = names.filter((n) => touchedBy(n, { fileId: "fil_1" }, typeOf).length > 0);
  assert.deepEqual(names.filter((n) => !tells.includes(n)), ["files.share", "sheets.append_rows"]);
});
test("a step that puts a file in a folder tells about the folder: a name that is taken is refused", () => {
  const folder = [{ type: "folder", id: "fld_1" }];
  assert.deepEqual(touchedBy("files.create", { folderId: "fld_1", name: "Offer" }, typeOf), folder);
  assert.deepEqual(touchedBy("sheets.create", { folderId: "fld_1", name: "Offer", columns: ["A"] }, typeOf), folder);
  assert.deepEqual(touchedBy("files.copy", { fileId: "fil_1", toFolderId: "fld_1" }, typeOf), [{ type: "file", id: "fil_1" }, ...folder]);
});

test("starting another automation shows its run; the automation itself only when it failed, for then its words come along", () => {
  const kinds = (id: string): string | undefined => ({ run_: "run", aut_: "automation" })[id.slice(0, 4)];
  const shown = (status?: string) => shownTo("runs.get", { type: "run", id: "run_1" }, { run: { id: "run_1", ...(status ? { status } : {}), subject: { type: "automation", id: "aut_1" }, summary: "words" } }, kinds).map((t) => t.type);
  for (const status of ["queued", "running", "waiting", "succeeded"]) assert.ok(shown(status).includes("run") && !shown(status).includes("automation"), status);
  for (const status of ["failed", "stopped", undefined]) assert.ok(shown(status).includes("automation"), String(status));
});
