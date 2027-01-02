// The still copies of the mark (lib/vyre-mark.ts and the Chrome extension) must stay the dots the shell draws on a sharp screen.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MARK_DOTS } from "../lib/vyre-mark.ts";
import { MARK_DOTS as CHROME_DOTS } from "../apps/chrome/src/ui/mark-dots.js";
import { buildMark } from "../ui/src/v2/shell/notch-mark.ts";

test("the still mark is the mark the shell draws", () => {
  const made = () => {
    const a: Record<string, string> = {};
    const kids: { a: Record<string, string> }[] = [];
    return { a, kids, setAttribute: (k: string, v: string) => void (a[k] = v), appendChild: (c: (typeof kids)[number]) => void kids.push(c), textContent: "" };
  };
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  const before = { window: g.window, document: g.document };
  g.window = { devicePixelRatio: 2 };
  g.document = { createElementNS: made };
  const svg = made();
  try {
    buildMark(svg as unknown as SVGElement, false);
  } finally {
    Object.assign(g, before);
  }
  // one down: the drawing is 22 high in a box of 24
  const live = svg.kids.map(({ a }) => [Number(a.cx), Number(a.cy) + 1, Number(Number(a.r).toFixed(2)), a.class === "v" ? 1 : 0]);
  assert.deepEqual(MARK_DOTS, live);
  assert.deepEqual(CHROME_DOTS, live);
});
