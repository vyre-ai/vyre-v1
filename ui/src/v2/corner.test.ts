import test from "node:test";
import assert from "node:assert/strict";
import postcss from "postcss";
import { corners } from "./corner.ts";

const built = (css: string): string => postcss([corners]).process(css, { from: undefined }).css;
const SOFT = "var(--corner-shape, round)";

test("a rounded box gets the continuous corner, from a number or a shared size", () => {
  assert.equal(built("a{border-radius:12px}"), `a{border-radius:calc(12px * var(--corner-size, 1));corner-shape:${SOFT}}`);
  assert.equal(built("a{border-radius:var(--r-10)}"), `a{border-radius:calc(var(--r-10) * var(--corner-size, 1));corner-shape:${SOFT}}`);
  assert.match(built("a{border-radius:18px 18px 0 0}"), /calc\(18px \* var\(--corner-size, 1\)\) calc\(18px [^;]+ 0 0;/);
});

test("circles, capsules and hairlines stay round, and say so to undo a rule they overrule", () => {
  for (const r of ["50%", "999px", "var(--r-pill)", "2px", "0"])
    assert.equal(built(`a{border-radius:${r}}`), `a{border-radius:${r};corner-shape:round}`);
  assert.equal(built("a{height:28px;border-radius:14px}"), "a{height:28px;border-radius:14px;corner-shape:round}");
  assert.match(built("a{height:28px;border-radius:8px}"), /corner-shape:var/);
});

test("one corner of its own, and a rule that must win, keep both lines together", () => {
  assert.match(built("a{border-bottom-left-radius:10px}"), /corner-bottom-left-shape:var/);
  assert.equal(built("a{border-radius:8px !important}").match(/!important/g)?.length, 2);
});
