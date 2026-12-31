import test from "node:test";
import assert from "node:assert/strict";
import postcss from "postcss";
import config from "../postcss.config.mjs";

test("the app's own style settings give a rounded box the continuous corner", () => {
  const css = postcss(config.plugins).process("a{border-radius:12px}", { from: undefined }).css;
  assert.equal(css, "a{border-radius:calc(12px * var(--corner-size, 1));corner-shape:var(--corner-shape, round)}");
});
