// The continuous corner on every rounded box, put in while the styles are built: a stylesheet keeps saying `border-radius: 12px`, and nobody has to remember a second line.
// Fitted to Apple's published curve: the radius x 1.305 with superellipse(1.47). A browser without `corner-shape` keeps the plain round corner (tokens.css sets the two variables only where it can draw it).
// Circles and capsules stay round. Used by apps/app/postcss.config.mjs (the app), scripts/chrome-v2-build.mjs (the side panel) and harness/build.ts (the test pages).

/** The few things this step touches of a stylesheet read by postcss. Written out here, because the screens may not depend on a build package. */
type Line = { type: string; prop?: string; value?: string };
type Box = { type: string; each?(see: (line: Line) => void): unknown };
type Decl = { prop: string; value: string; parent?: Box | undefined; cloneAfter(over: { prop: string; value: string }): unknown };
type Sheet = { walkDecls(prop: RegExp, see: (d: Decl) => void): unknown };

const RADIUS = /^border-((?:top|bottom)-(?:left|right)-)?radius$/;
const PX = /^(\d*\.?\d+)px$/;
const TOKEN = /^var\(--r-(\d+)\)$/;
/** Under this a curve cannot be seen: the ends of a hairline or a bar in a chart. */
const SMALLEST = 4;
/** From here it is a capsule's "as round as it goes", not a size. */
const CAPSULE = 99;

const size = (word: string): number | null => {
  const m = PX.exec(word) ?? TOKEN.exec(word);
  return m ? Number(m[1]) : word === "0" ? 0 : null;
};

/** What one radius becomes: its new value and the shape that goes with it. `side` is the box's own height or width where the same rule gives it. */
export function corner(value: string, side = Number.POSITIVE_INFINITY): { radius: string; shape: string } {
  if (value === "inherit") return { radius: value, shape: value };
  const words = value.split(/\s+/);
  const sizes = words.map(size);
  const big = Math.max(...sizes.map((n) => n ?? CAPSULE));
  if (big < SMALLEST || big >= CAPSULE || big >= side / 2 - 1) return { radius: value, shape: "round" };
  return {
    radius: words.map((w, i) => (sizes[i] ? `calc(${w} * var(--corner-size, 1))` : w)).join(" "),
    shape: "var(--corner-shape, round)",
  };
}

function sideOf(rule: Box): number {
  let side = Number.POSITIVE_INFINITY;
  rule.each?.((d) => {
    const px = d.type === "decl" && /^(min-)?(height|width)$/.test(d.prop ?? "") ? PX.exec(d.value ?? "") : null;
    if (px && Number(px[1]) > 0) side = Math.min(side, Number(px[1]));
  });
  return side;
}

export const corners = {
  postcssPlugin: "vyre-corner",
  Once(root: Sheet): void {
    root.walkDecls(RADIUS, (d) => {
      const rule = d.parent;
      const c = corner(d.value.trim(), rule?.type === "rule" ? sideOf(rule) : undefined);
      const at = RADIUS.exec(d.prop)?.[1] ?? "";
      d.value = c.radius;
      d.cloneAfter({ prop: `corner-${at}shape`, value: c.shape });
    });
  },
};
