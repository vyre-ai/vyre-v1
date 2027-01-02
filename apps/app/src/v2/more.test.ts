// Every line behind a window's "More" opens a 2.0 window or does its job right there; none is a dead end and none opens an old page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { jobsFor, newPlace } from "../../../../ui/src/v2/more.ts";
import { pageById } from "../console/shell/nav.ts";
import { registry } from "../../../../ui/src/v2/registry.ts";
import { createOlder } from "./older.ts";

const KINDS = ["mail", "files", "file", "data", "autos", "run", "running", "loop", "vault", "team", "settings", "ai", "customize", "sys", "apps"];
const VIEWS: Record<string, readonly string[]> = { settings: ["team", "members", "general", "spend", "audit", "numbers"], learn: ["apps"] };
const windows = [
  ...KINDS.map((kind) => ({ kind, surface: kind, id: "x1" })),
  ...KINDS.map((kind) => ({ kind, surface: kind })),
  { kind: "room7", surface: "room", id: "c:t1" },
  { kind: "room7", surface: "room", id: "g1", projectId: "p1" },
];
/* an owner of a Team Space, who has every permission a page asks for */
const need = ["console.access", "records.delete", "records.export", "schema.manage"];
for (const w of windows) for (const j of jobsFor(w)) { const n = pageById(j.id)?.needs; if (n) need.push(n); }
const owner = { kind: "team", permissions: new Set(need) } as const;

test("each job is a 2.0 window or is done right there: no line opens an old page", () => {
  let seen = 0;
  for (const w of windows) {
    for (const j of jobsFor(w)) {
      // "here:" is done by the window itself, with no old page (more-button.test.ts presses it)
      if (j.id.startsWith("here:")) continue;
      // a number is called right here, on the card
      if (j.id === "dial") {
        assert.equal(typeof createOlder(owner)(j.id), "function", "Call a number does nothing");
        seen++;
        continue;
      }
      const here = newPlace(j.id);
      if (here !== null) {
        // "add-project" is no window: the shell opens the name box on Home (more-button.test.ts presses it)
        const [kind, view] = here.split(":") as [string, string?];
        assert.ok(here === "add-project" || registry.has(kind), `${w.kind}: ${j.id} leads nowhere`);
        // "kind:view" is a place inside a window, and these are the ones it opens on
        if (view !== undefined) assert.ok(VIEWS[kind!]?.includes(view), `${w.kind}: ${j.id} leads nowhere`);
        seen++;
        continue;
      }
      assert.fail(`${w.kind}: ${j.id} is neither a 2.0 window nor done in this one`);
    }
  }
  // every line counts
  assert.ok(seen > 20, String(seen));
});
