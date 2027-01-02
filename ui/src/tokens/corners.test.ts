import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CORNER_CSS, rounded } from "./corners.ts";

const soft = (n: number) => ({ borderRadius: `calc(${n}px * var(--corner-size, 1))`, cornerShape: "var(--corner-shape, round)" });

test("a button, a field, a list row and a popup take the 2.0 size, a card keeps its own", () => {
  assert.deepEqual(rounded({ height: 32, borderRadius: 12 }), { height: 32, ...soft(9) });
  assert.deepEqual(rounded({ minHeight: 40, borderRadius: 8 }), { minHeight: 40, ...soft(11) });
  assert.deepEqual(rounded({ height: 44, borderRadius: 10 }), { height: 44, ...soft(13) });
  assert.deepEqual(rounded({ boxShadow: "var(--sh-pop)", borderRadius: 12 }), { boxShadow: "var(--sh-pop)", ...soft(14) });
  for (const [minHeight, r] of [[28, 9], [44, 13], [62, 11]] as const) assert.deepEqual(rounded({ minHeight, borderRadius: 11 }), { minHeight, ...soft(r) });
  assert.deepEqual(rounded({ padding: 16, borderRadius: 12 }), { padding: 16, ...soft(12) });
});

test("circles, capsules, percentages and hairlines stay round", () => {
  for (const s of [{ width: 28, height: 28, borderRadius: 14 }, { height: 20, borderRadius: 10 }, { borderRadius: 99 }, { borderRadius: "50%" }, { borderRadius: 2 }, { borderRadius: 0 }])
    assert.deepEqual(rounded(s), { ...s, cornerShape: "round" });
});

test("a box with single corners gets the curve and keeps its square ones", () => {
  assert.deepEqual(rounded({ borderTopLeftRadius: 12, borderBottomLeftRadius: 0 }), {
    borderTopLeftRadius: "calc(12px * var(--corner-size, 1))",
    borderBottomLeftRadius: 0,
    cornerShape: "var(--corner-shape, round)",
  });
});

test("a style without a corner is not copied", () => {
  const s = { height: 32 };
  assert.equal(rounded(s), s);
});

test("the older screens and 2.0 draw one curve", () => {
  const flat = (css: string) => css.replace(/\s+/g, "");
  const tokens = String(readFileSync(new URL("../v2/tokens.css", import.meta.url).pathname));
  assert.ok(flat(tokens).includes(flat(CORNER_CSS).replace(/;}}$/, ";}}")), "tokens.css and corners.ts give another curve");
});
