// @reads /scripts/app-export.mjs
// An app export whose pages load no script ends without an error and stays blank (22 Dec): the export stops on it, and each copy of the repository has a temporary folder of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// @ts-expect-error plain JavaScript
import { pagesWithoutScripts } from "./lib/export-pages.mjs";

test("a page that loads no script is named, a page that does is not, and an empty export is not fine", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "export-pages-"));
  try {
    assert.deepEqual(pagesWithoutScripts(dir), ["(no page at all)"]);
    fs.mkdirSync(path.join(dir, "deep"));
    fs.writeFileSync(path.join(dir, "index.html"), '<body><script src="/_expo/entry.js" defer></script></body>');
    assert.deepEqual(pagesWithoutScripts(dir), []);
    fs.writeFileSync(path.join(dir, "deep", "[place].html"), "<body><script>1</script></body>");
    assert.deepEqual(pagesWithoutScripts(dir), [path.join("deep", "[place].html")]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the export has a temporary folder of its own and looks at its pages before it is compressed", () => {
  const src = fs.readFileSync(new URL("./app-export.mjs", import.meta.url), "utf8");
  assert.match(src, /exportEnv\(\{ TMPDIR: tmp, TMP: tmp, TEMP: tmp \}\)/);
  assert.ok(
    src.indexOf("pagesWithoutScripts(path") > 0 &&
      src.indexOf("pagesWithoutScripts(path") < src.indexOf("precompress(path"),
  );
});
