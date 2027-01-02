// The older screens get the 2.0 corners while react-native-web reads their styles: the build must send that one file to rounded-styles.js, and it must hand on everything else unchanged.
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { installDom } from "../../../ui/src/testing/dom.ts";

installDom();
const require = createRequire(import.meta.url);
// Metro finds "…/StyleSheet/preprocess" without its ending; node needs the CommonJS copy of the same file.
registerHooks({
  resolve: (name, context, next) =>
    next(name.replace(/^react-native-web\/dist\/(exports\/.+)$/, "react-native-web/dist/cjs/$1.js"), context),
});
// @ts-expect-error a plain script with no types of its own
const { preprocess } = await import("../rounded-styles.js");

test("the web build reads styles through rounded-styles.js, a phone build does not", () => {
  const { resolver } = require("../metro.config.cjs");
  const other = { type: "sourceFile", filePath: "as it was" };
  const from = (file: string, platform: string) =>
    resolver.resolveRequest({ originModulePath: file, resolveRequest: () => other }, "./preprocess", platform).filePath;
  const sheet = join(dirname(require.resolve("react-native-web/package.json")), "dist/exports/StyleSheet/index.js");
  assert.equal(from(sheet, "web"), require.resolve("../rounded-styles.js"));
  assert.equal(from(sheet, "ios"), "as it was");
  assert.equal(from("/some/other/file.js", "web"), "as it was");
});

test("a style comes out with the corner and the rest of it", () => {
  assert.deepEqual(preprocess({ height: 32, borderRadius: 12, color: "red" }), {
    height: 32,
    borderRadius: "calc(9px * var(--corner-size, 1))",
    cornerShape: "var(--corner-shape, round)",
    color: "red",
  });
  assert.deepEqual(preprocess({ color: "red" }), { color: "red" });
});
