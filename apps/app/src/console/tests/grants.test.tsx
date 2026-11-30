import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { Grants, expiryConditions } from "../pages/Grants.tsx";
import { Checker } from "../pages/Checker.tsx";
import { CANNOT_OPEN, folderNames, knownName, resourceNameRequest } from "../objects/names.ts";
import { ConsoleDataProvider } from "../shell/data.tsx";
import { createSampleConsole } from "../shell/sample.ts";
const NOW = 1790000000000;
function draw(child: React.ReactNode): string {
  const base = createSampleConsole().data;
  const rows: Record<string, unknown> = {
    "access.grants.list": { grants: [] },
    "files.folder.search": { folders: [] },
  };
  return renderToStaticMarkup(
    <ConsoleDataProvider
      value={{
        ...base,
        screens: {
          ...base.screens,
          capQuery: (cap: string) => {
            const state = { status: "ready", data: rows[cap] };
            return { subscribe: () => () => undefined, getSnapshot: () => state };
          },
        } as never,
      }}
    >
      {child}
    </ConsoleDataProvider>,
  );
}
test("expiry edits preserve row, field, label and window bounds and reject invalid/past dates", () => {
  const previous = {
    rowFilter: { op: "owner_me" },
    hiddenFields: ["salary"],
    labelCeiling: "internal" as const,
    window: { from: NOW - 1000, to: NOW + 100000 },
    expiresAt: NOW + 1000,
  };
  const next = expiryConditions(previous, "week", "", NOW);
  assert.deepEqual({ ...next, expiresAt: previous.expiresAt }, previous);
  assert.equal(next.expiresAt, NOW + 7 * 86400000);
  assert.equal(expiryConditions(previous, "never", "", NOW).expiresAt, undefined);
  assert.equal(previous.expiresAt, NOW + 1000);
  assert.throws(() => expiryConditions(previous, "custom", "bad", NOW));
  assert.throws(() => expiryConditions(previous, "custom", "2020-01-01 00:00", NOW));
});
test("Grants offers real create, resource filter and searchable shared list without raw identifier inputs", () => {
  const html = draw(<Grants />);
  for (const text of ["Give access", "Filter by resource", "grants-list", "Search"])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Resource id|Subject id|operations JSON/);
});
test("Checker selects named principals/resources, levels and generated permissions and does not expose fake View-as token", () => {
  const html = draw(<Checker />);
  for (const text of ["Check access", "Resource kind", "Action level", "Permission"])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Principal id|Resource id|previewToken|vas_/);
});
test("resource names resolve only through typed authorized resource capabilities", () => {
  for (const type of ["file", "project", "channel", "task"])
    assert.equal(resourceNameRequest({ type, id: "x_1" }), null, `${type}: no read an admin may be refused`);
  assert.equal(
    resourceNameRequest({ type: "folder", id: "fld_1" }),
    null,
    "a folder is not read by its id (another person's Personal folder is refused to an admin, a call bound to fail): its name comes from the list of folders the viewer may see",
  );
  assert.deepEqual(resourceNameRequest({ type: "record_type", id: "rty_1" }), {
    cap: "schema.types.get",
    input: { type: "rty_1" },
    field: "type",
    label: "title",
  });
  assert.equal(resourceNameRequest({ type: "untrusted", id: "secret" }), null);
});

test("a shared thing never reads as Someone: Someone is not a name, and a refused read says so plainly", () => {
  assert.equal(knownName("Someone", "fld_1"), null);
  assert.equal(knownName("fld_1", "fld_1"), null);
  assert.equal(knownName("Launch files", "fld_1"), "Launch files");
  assert.equal(CANNOT_OPEN, "an item you cannot open");
});

test("folder names come from the list of folders the viewer may see: a folder in it has its name, one that is not is an item they cannot open, and no read of a folder by its id is made", async () => {
  const calls: string[] = [];
  const names = await folderNames(async (cap, input) => {
    calls.push(`${cap} ${JSON.stringify(input)}`);
    return {
      rows: [
        { id: "fld_a", title: "Matters" },
        { id: "fld_b", title: "" },
        { id: "fld_c", title: "fld_c" },
      ],
      total: 3,
    };
  });
  assert.deepEqual(
    [...names],
    [
      ["fld_a", "Matters"],
      ["fld_b", ""],
      ["fld_c", ""],
    ],
    "a visible folder with no real name is in the map with an empty name: the page says Folder, never its id",
  );
  assert.equal(names.get("fld_personal_of_someone") ?? CANNOT_OPEN, CANNOT_OPEN);
  assert.deepEqual(calls, ['access.lists {"type":"folder","limit":200}'], "one list, never files.folder.get");
});
