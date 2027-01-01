// The Mac app draws Apple\x27s corner only if the shell switches WebKit\x27s `corner-shape` on before the page is read (src-tauri/src/corners.rs). The styles give no sign when it is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = (name: string): string => {
  const file = new URL(`../src-tauri/src/${name}`, import.meta.url);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};

test("the Mac shell switches the continuous corner on for its own window, as it opens", () => {
  assert.match(source("corners.rs"), /CSSCornerShapeEnabled/);
  const shell = source("lib.rs");
  const setup = shell.slice(shell.indexOf(".setup(move |app|"));
  assert.match(setup.slice(0, 900), /with_webview[\s\S]{0,120}corners::switch_on/);
});
