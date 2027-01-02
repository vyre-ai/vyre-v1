// The 2.0 corners on the older screens. They write `borderRadius: 8` in a style object and react-native-web turns it into CSS in one place (apps/app/rounded-styles.js stands
// there), so the size and the continuous corner are decided here once, as ui/src/v2/corner.ts does for the 2.0 stylesheets. Circles and capsules stay round.
import { corner } from "../v2/corner.ts";

type Style = Readonly<Record<string, unknown>>;

const ALL = "borderRadius";
const ONE_CORNER = [
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomLeftRadius",
  "borderBottomRightRadius",
  "borderTopStartRadius",
  "borderTopEndRadius",
  "borderBottomStartRadius",
  "borderBottomEndRadius",
];
const KEYS = [ALL, ...ONE_CORNER];
const SIDES = ["height", "width", "minHeight", "minWidth"];

/** A button, field or row by its height, as 2.0 draws them: [lowest, highest, corner]. */
const CONTROLS: readonly (readonly [number, number, number])[] = [
  [28, 36, 9],
  [37, 42, 11],
  [43, 48, 13],
];
const POPUP = 14;

const px = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d*\.?\d+px$/.test(value) ? Number.parseFloat(value) : Number.NaN;
  return n > 0 ? n : null;
};

/** The 2.0 size for a box: by its height for a control, 14 for what floats over the page, and as typed for the rest (cards and panels are 12 to 16 in both). */
function sizeFor(typed: number, style: Style): number {
  if (typed < 7 || typed > 14) return typed;
  const tall = px(style.height) ?? px(style.minHeight);
  const control = tall === null ? undefined : CONTROLS.find(([from, to]) => tall >= from && tall <= to);
  if (control) return control[2];
  return typed >= 10 && String(style.boxShadow ?? "").includes("--sh-pop") ? POPUP : typed;
}

/** A style with its corners in the 2.0 size and curve. One without a corner comes back as it is. */
export function rounded<S extends Style>(style: S): S {
  const keys = KEYS.filter((k) => style[k] != null);
  if (keys.length === 0) return style;
  const side = Math.min(...SIDES.map((k) => px(style[k]) ?? Number.POSITIVE_INFINITY));
  const out: Record<string, unknown> = { ...style };
  let shape = "round";
  for (const k of keys) {
    const typed = px(style[k]);
    if (typed === null || corner(`${typed}px`, side).shape === "round") continue;
    const c = corner(`${k === ALL ? sizeFor(typed, style) : typed}px`, side);
    out[k] = c.radius;
    shape = c.shape;
  }
  out.cornerShape = shape;
  return out as S;
}

/** Only where the browser draws the curve, as in ui/src/v2/tokens.css: a 2.0 page has these from there, an older one from here. */
export const CORNER_CSS = "@supports (corner-shape: superellipse(1.47)) { :root { --corner-size: 1.305; --corner-shape: superellipse(1.47); } }";
