// @nocache  (reads the boundary config)
// K1, pass 5 of the review: a template-literal lookup on the global, and node:repl.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reach } from "./reach.ts";

/** One finding of the boundaries checker. */
type Violation = { rule: string; spec?: string; count?: number };
const { checkSources } = await reach("scripts/boundaries.ts");
const config = JSON.parse(readFileSync(new URL("../../scripts/boundaries.json", import.meta.url), "utf8")) as never;
const allowlist = JSON.parse(readFileSync(new URL("../../scripts/allowlist.json", import.meta.url), "utf8")) as never;
const build = (file: string, src: string) => checkSources({ [file]: `${src}\n` }, config, allowlist);

test("K1: globalThis[`fetch`] and node:repl fail to build in modules and agent", () => {
  for (const file of ["modules/records/x.ts", "agent/src/x.ts"]) {
    for (const code of ["export const f = (u) => globalThis[`fetch`](u);", "export const f = (u) => globalThis['fetch'](u);", 'import r from "node:repl"; export default r;']) {
      assert.ok(build(file, code).some((v: Violation) => v.rule === "B9"), `${file}: ${code} must fail`);
    }
  }
});
