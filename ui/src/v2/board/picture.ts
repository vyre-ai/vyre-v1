// Reads the picture a board drawing answered with. The drawing is somebody else's code, so its answer is only text: it is read against the lists below, and what is not on them is left out.
// Nothing here can load, link, be pressed or run, and every colour is one of Vyre's. What comes out is built by picture-frame.ts.

/** The colours a drawing may name, by name. */
export const TOKENS = ["ink", "ink2", "ink3", "ink4", "line", "line2", "main", "tile", "raised", "strip", "desk", "field", "hover", "sel", "track", "act", "act-ink", "green", "amber", "amber-bg", "amber-line", "red"] as const;
export const MAX_PARTS = 4000;
const MAX_DEPTH = 40;

export interface Part {
  tag: string;
  svg: boolean;
  attrs: [string, string][];
  style: [string, string][];
  kids: (Part | string)[];
}

type Check = (v: string) => boolean;
const like = (re: RegExp): Check => (v) => re.test(v);
const words = (...w: string[]): Check => (v) => w.includes(v);
const any = (...c: Check[]): Check => (v) => c.some((f) => f(v));

const COLOUR = `(?:transparent|currentColor|var\\(--(?:${TOKENS.join("|")})\\))`;
const N = "-?(?:\\d{1,5}(?:\\.\\d{1,4})?|\\.\\d{1,4})";
const SIZE = `(?:${N}(?:px|%|em|rem|vw|vh)?|auto|min-content|max-content|fit-content)`;
const TRACK = `(?:${N}fr|${SIZE}|minmax\\(${SIZE}, ?(?:${N}fr|${SIZE})\\))`;
const TRACKS = `${TRACK}(?: ${TRACK}){0,23}`;
const REPEAT = `repeat\\((?:\\d{1,2}|auto-fit|auto-fill), ?${TRACKS}\\)`;

const colour = like(new RegExp(`^${COLOUR}$`));
const paint = any(colour, words("none"));
const size = like(new RegExp(`^(?:${SIZE}|none)$`));
const sizes = like(new RegExp(`^${SIZE}(?: ${SIZE}){0,3}$`));
const number = like(new RegExp(`^${N}$`));
const numbers = like(/^[\d\s.,eE+-]{1,20000}$/);
const tracks = like(new RegExp(`^(?:${REPEAT}|${TRACK})(?: (?:${REPEAT}|${TRACK})){0,23}$`));
const line = any(words("none", "0"), like(new RegExp(`^\\d{1,2}px (?:solid|dashed|dotted) ${COLOUR}$`)));
const span = like(/^(?:span )?\d{1,2}(?: ?\/ ?(?:span )?-?\d{1,2})?$/);
const place = words("start", "end", "center", "stretch", "baseline", "flex-start", "flex-end", "space-between", "space-around", "space-evenly");

const all = (names: string, c: Check): [string, Check][] => names.split(" ").map((n) => [n, c]);
/** A number without a unit means px here, except for these. */
const BARE = new Set(["opacity", "flex", "flex-grow", "flex-shrink", "order", "font-weight", "line-height", "z-index", "grid-column", "grid-row"]);
const STYLES = new Map<string, Check>([
  ...all("color background-color border-color", colour),
  ...all("border border-top border-right border-bottom border-left", line),
  ...all("width height min-width min-height max-width max-height font-size flex-basis top right bottom left row-gap column-gap letter-spacing", size),
  ...all("padding margin inset gap border-radius padding-top padding-right padding-bottom padding-left margin-top margin-right margin-bottom margin-left", sizes),
  ...all("grid-template-columns grid-template-rows grid-auto-rows grid-auto-columns", tracks),
  ...all("grid-column grid-row", span),
  ...all("align-items align-content align-self justify-content justify-items justify-self", place),
  ...all("opacity flex-grow flex-shrink order z-index", number),
  ...all("overflow", words("hidden", "auto", "visible")),
  ["line-height", size],
  ["flex", like(new RegExp(`^${N}(?: ${N}(?: ${SIZE})?)?$|^(?:auto|none)$`))],
  ["display", words("block", "inline", "inline-block", "flex", "inline-flex", "grid", "none")],
  ["flex-direction", words("row", "column", "row-reverse", "column-reverse")],
  ["flex-wrap", words("wrap", "nowrap")],
  ["font-weight", words("400", "500", "600", "700", "normal", "bold")],
  ["font-style", words("normal", "italic")],
  ["text-align", words("left", "right", "center", "start", "end")],
  ["text-overflow", words("ellipsis")],
  ["text-decoration", words("none", "line-through", "underline")],
  ["vertical-align", words("top", "middle", "bottom", "baseline")],
  ["font-variant-numeric", words("tabular-nums")],
  ["white-space", words("normal", "nowrap", "pre-wrap")],
  ["position", words("relative", "absolute", "sticky")],
  ["box-sizing", words("border-box")],
]);

const HTML = new Set("div section header footer span p h1 h2 h3 ul ol li b strong em small br hr table thead tbody tr th td".split(" "));
const SVG = new Set("svg g path line rect circle ellipse polyline polygon text tspan".split(" "));
const label: Check = (v) => v.length <= 500;
const HTML_ATTRS = new Map<string, Check>([["aria-label", label], ["role", words("img", "group")], ["colspan", like(/^\d{1,2}$/)], ["rowspan", like(/^\d{1,2}$/)]]);
const SVG_ATTRS = new Map<string, Check>([
  ["aria-label", label],
  ["role", words("img", "group")],
  ...all("fill stroke", paint),
  ...all("x y x1 y1 x2 y2 cx cy r rx ry width height", like(new RegExp(`^${N}%?$`))),
  ...all("dx dy font-size stroke-width opacity fill-opacity stroke-opacity", number),
  ...all("points viewBox stroke-dasharray", numbers),
  ["d", like(/^[MmLlHhVvCcSsQqTtAaZz\d\s.,eE+-]{1,20000}$/)],
  ["transform", like(/^(?:(?:rotate|translate|scale)\([\d\s.,-]{1,60}\) ?){1,4}$/)],
  ["font-weight", words("400", "500", "600", "700", "bold")],
  ["text-anchor", words("start", "middle", "end")],
  ["dominant-baseline", words("middle", "central", "hanging", "auto")],
  ["stroke-linecap", words("round", "butt", "square")],
  ["stroke-linejoin", words("round", "miter", "bevel")],
  ["preserveAspectRatio", like(/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/)],
]);

const kebab = (s: string): string => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const asText = (v: unknown): string | null => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null);

function styleOf(given: unknown): [string, string][] {
  const out: [string, string][] = [];
  if (!isObject(given)) return out;
  for (const [k, v] of Object.entries(given)) {
    const name = k === "background" ? "background-color" : kebab(k);
    const text = typeof v === "number" && v !== 0 && !BARE.has(name) ? `${v}px` : asText(v);
    if (text !== null && STYLES.get(name)?.(text)) out.push([name, text]);
  }
  return out;
}

function attrsOf(given: Record<string, unknown>, known: Map<string, Check>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(given)) {
    const name = known.has(k) ? k : kebab(k);
    const text = asText(v);
    if (text !== null && known.get(name)?.(text)) out.push([name, text]);
  }
  return out;
}

class TooBig extends Error {}

/** The picture in the text a drawing answered with. "bad": it is no picture. "big": it has too many parts, or they stand too deep in each other. */
export function readPicture(text: string): Part | "bad" | "big" {
  let given: unknown;
  try {
    given = JSON.parse(text);
  } catch {
    return "bad";
  }
  if (!isObject(given) || !("t" in given)) return "bad";
  let parts = 0;
  const count = (depth: number): void => {
    if (++parts > MAX_PARTS || depth > MAX_DEPTH) throw new TooBig();
  };
  const kidsOf = (k: unknown, svg: boolean, depth: number): (Part | string)[] => {
    if (Array.isArray(k)) {
      count(depth);
      return k.flatMap((x) => kidsOf(x, svg, depth + 1));
    }
    if (typeof k === "string" || typeof k === "number") {
      count(depth);
      return [String(k)];
    }
    return isObject(k) ? [part(k, svg, depth)] : [];
  };
  const part = (p: Record<string, unknown>, inSvg: boolean, depth: number): Part => {
    count(depth);
    const t = typeof p["t"] === "string" ? p["t"] : "";
    const svg = inSvg || t === "svg";
    const a = isObject(p["a"]) ? p["a"] : {};
    return {
      tag: (svg ? SVG : HTML).has(t) ? t : svg ? "g" : "div",
      svg,
      attrs: attrsOf(a, svg ? SVG_ATTRS : HTML_ATTRS),
      // a shape is dressed by its attributes; only the drawing's own box is laid out
      style: !svg || t === "svg" ? styleOf(a["style"]) : [],
      kids: kidsOf(p["k"], svg, depth + 1),
    };
  };
  try {
    return part(given, false, 0);
  } catch (e) {
    if (e instanceof TooBig) return "big";
    throw e;
  }
}
