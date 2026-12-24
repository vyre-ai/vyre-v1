// The signer's page: what a person reads on it. No browser here, so the page's own `show` runs against a box that prints what a real one would.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../src/routes/sign-assets/sign.js", import.meta.url), "utf8");

test("a request sent without a message shows no stray word on the signing page", () => {
  const show = /^function show\(\.\.\.nodes\) \{[\s\S]*?^\}/m.exec(source)?.[0];
  assert.ok(show);
  let shown: string[] = [];
  // A browser turns anything that is not an element into text, also null.
  const app = { replaceChildren: (...n: unknown[]) => void (shown = n.map(String)), querySelector: () => null };
  const run = new Function("app", "window", `${show}; show("before", null, false, "after");`);
  run(app, { scrollTo: () => {} });
  assert.deepEqual(shown, ["before", "after"]);
});
