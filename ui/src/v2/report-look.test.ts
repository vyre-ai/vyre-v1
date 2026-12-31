import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* the report box is drawn outside the 2.0 page, so nothing else gives it 2.0 colours */
test("over 2.0 the report box button is ink, in light and dark, not the old purple", () => {
  const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
  const ink = [...css.matchAll(/--ink: *(#[0-9a-f]{6})/g)].map((m) => m[1]);
  assert.ok(css.includes(`body:has(.v2) [data-testid="report-sheet"]{--accent:${ink[0]};`), "light");
  assert.ok(css.includes(`body:has(.v2[data-theme="dark"]) [data-testid="report-sheet"]{--accent:${ink[1]};`), "dark");
});
