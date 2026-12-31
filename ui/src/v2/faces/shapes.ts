// The faces' shapes, in one file: twelve colours, eight bodies, ten features, the cast, and how any agent id becomes a recipe.
// Ported from prototypes/next-shared/faces.js (the Buddies family; Orbs and Marks were not carried over). The same in light and dark: only the ring's line tone follows the theme.

import { CAST, COLOUR_NAMES, FEATURE_NAMES, SHAPE_NAMES, recipeOf } from "../../../../lib/faces.ts";
import type { Recipe } from "../../../../lib/faces.ts";
export { COLOUR_NAMES, FEATURE_NAMES, SHAPE_NAMES };

export const INK = "#2A201B";

export interface Colour {
  body: string;
  shade: string;
  deep: string;
  ink?: string;
}
export const COLOURS: Record<string, Colour> = {
  coral: { body: "#EE6A6E", shade: "#DA5258", deep: "#A8363D" },
  tangerine: { body: "#F98D2B", shade: "#E5761A", deep: "#AA520C" },
  honey: { body: "#F3C552", shade: "#DFAC35", deep: "#A97B16" },
  peach: { body: "#F8B993", shade: "#EC9E74", deep: "#BE6D47" },
  lime: { body: "#B3D25A", shade: "#9BBC40", deep: "#66871F" },
  moss: { body: "#86A866", shade: "#6F9150", deep: "#4B6833" },
  mint: { body: "#74D3AC", shade: "#57BD94", deep: "#2E8A66" },
  lagoon: { body: "#3EBBB5", shade: "#29A39E", deep: "#16736F" },
  rose: { body: "#F390AC", shade: "#E37494", deep: "#B4496A" },
  berry: { body: "#D9577E", shade: "#C24068", deep: "#8E2748" },
  cocoa: { body: "#AE7A5E", shade: "#966248", deep: "#66402D", ink: "#24170F" },
  stone: { body: "#9EA39D", shade: "#878C86", deep: "#5C615B" },
  sky: { body: "#78C6EC", shade: "#59B0DD", deep: "#2A7FB0" },
};

const lum = (h: string): number => {
  const v = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
};
const contrast = (a: string, b: string): number => {
  const x = lum(a),
    y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const mix = (a: string, b: string, t: number): string =>
  "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("").toUpperCase();
/** The first of the colour's tones that reads against a surface (3 to 1), else the deep tone mixed toward black or white until it does. */
function lineOn(c: Colour, surf: string, toward: string): string {
  for (const h of [c.body, c.shade, c.deep]) if (contrast(h, surf) >= 3) return h;
  for (let t = 0.1; t < 1; t += 0.1) {
    const h = mix(c.deep, toward, t);
    if (contrast(h, surf) >= 3) return h;
  }
  return toward;
}
/** The line tone of a colour on a light and on a dark surface (the working ring and the small dot). */
export const lineTones = (name: string): { light: string; dark: string } => {
  const c = COLOURS[name] ?? COLOURS["coral"]!;
  return { light: lineOn(c, "#FFFFFF", "#000000"), dark: lineOn(c, "#212121", "#FFFFFF") };
};

/** A body in a 100 box. top: y at the crown; sh: shoulder y; ey: eye line; ex: half the eye spacing; w: half width at the eye line; mk: where the state mark sits at large sizes. */
export interface Shape {
  d: string;
  top: number;
  sh: number;
  ey: number;
  ex: number;
  w: number;
  mk: [number, number];
  /** the highlight: cx, cy, rx, ry, rotation */
  tl?: [number, number, number, number, number];
}
function rpoly(pts: Array<[number, number]>, r: number): string {
  const n = pts.length,
    P = (i: number): [number, number] => pts[(i + n) % n]!;
  const toward = (a: [number, number], b: [number, number], d: number): [number, number] => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) * d) / L, a[1] + ((b[1] - a[1]) * d) / L];
  };
  let d = "";
  for (let i = 0; i < n; i++) {
    const a = toward(P(i), P(i - 1), r),
      b = toward(P(i), P(i + 1), r);
    d += (i ? "L" : "M") + a.map((v) => v.toFixed(1)).join(" ") + "Q" + P(i).join(" ") + " " + b.map((v) => v.toFixed(1)).join(" ");
  }
  return d + "Z";
}
const hex = rpoly([0, 1, 2, 3, 4, 5].map((i) => [+(50 + 37 * Math.cos((i * Math.PI) / 3)).toFixed(1), +(57 + 37 * Math.sin((i * Math.PI) / 3)).toFixed(1)] as [number, number]), 16);
export const SHAPES: Record<string, Shape> = {
  pebble: { d: "M52 27C75 27 88 41 87 60C86 78 70 88 49 88C28 88 13 79 13 61C13 42 29 27 52 27Z", top: 27, sh: 31, ey: 60, ex: 12, w: 37, mk: [78, 33] },
  drop: { d: "M50 15C57 27 84 42 84 63C84 79 69 89 50 89C31 89 16 79 16 63C16 42 43 27 50 15Z", top: 15, sh: 37, ey: 64, ex: 11.5, w: 33, mk: [70, 37] },
  square: { d: "M50 25C78 25 85 32 85 57C85 82 78 89 50 89C22 89 15 82 15 57C15 32 22 25 50 25Z", top: 25, sh: 26, ey: 59, ex: 12.5, w: 35, mk: [80, 30] },
  dome: { d: "M15 62C15 39 30 25 50 25C70 25 85 39 85 62V76C85 84 80 89 72 89H28C20 89 15 84 15 76Z", top: 25, sh: 29, ey: 61, ex: 12.5, w: 35, mk: [76, 32] },
  bean: { d: "M55 21C73 21 83 35 81 52C80 63 84 70 82 79C80 88 69 91 51 90C31 89 18 80 19 63C20 52 27 46 29 37C31 27 40 21 55 21Z", top: 21, sh: 24, ey: 60, ex: 11.5, w: 31, mk: [75, 27] },
  cloud: { d: "M27 89C16 89 11 81 13 73C8 68 9 57 17 54C15 43 25 35 35 37C39 28 49 24 58 28C68 24 80 32 80 43C89 45 92 56 87 63C93 71 88 88 76 89Z", top: 27, sh: 33, ey: 65, ex: 12.5, w: 37, mk: [77, 38] },
  wavy: { d: "M16 58C16 38 31 25 50 25C69 25 84 38 84 58V84Q72.7 93 61.3 85Q50 93 38.7 85Q27.3 93 16 84Z", top: 25, sh: 29, ey: 58, ex: 12, w: 34, mk: [77, 32] },
  hex: { d: hex, top: 25, sh: 25, ey: 60, ex: 12, w: 36, mk: [71, 30], tl: [43, 33, 13, 4.5, 0] },
};

/** A feature is drawn behind the body (back), over it (over), on the face (face) or in front of the eyes (front). `still` fronts do not move with the gaze. `min` is the smallest size that shows it. */
export interface Feature {
  min?: number;
  still?: boolean;
  back?: (s: Shape) => string;
  over?: (s: Shape) => string;
  face?: (s: Shape) => string;
  front?: (s: Shape) => string;
}
export const FEATURES: Record<string, Feature> = {
  antenna: { back: (s) => `<path class="ds" d="M50 ${s.top + 2}Q50 ${s.top - 7} 54 ${s.top - 12}" stroke-width="3.4"/><circle class="d" cx="55" cy="${s.top - 14}" r="4.8"/>` },
  ears: { back: (s) => [-1, 1].map((k) => `<circle class="s" cx="${50 + k * 21}" cy="${s.sh}" r="9.5"/><circle class="d" cx="${50 + k * 21}" cy="${s.sh}" r="4.6" opacity=".55"/>`).join("") },
  horns: {
    back: (s) =>
      [-1, 1]
        .map((k) => {
          const x = 50 + k * 15,
            b = s.sh + 4;
          return `<path class="d" d="M${x - k * 5.5} ${b}C${x - k * 5} ${b - 8} ${x + k * 1} ${b - 13} ${x + k * 4} ${b - 15}C${x + k * 3.5} ${b - 9} ${x + k * 6} ${b - 4} ${x + k * 6} ${b}Z"/>`;
        })
        .join(""),
  },
  sprout: {
    back: (s) =>
      `<path class="ds" d="M50 ${s.top + 3}V${s.top - 7}" stroke-width="3"/><path class="d" d="M50 ${s.top - 6}C44 ${s.top - 6} 38 ${s.top - 10} 37 ${s.top - 17}C44 ${s.top - 17} 49 ${s.top - 13} 50 ${s.top - 6}Z"/><path class="s" d="M50 ${s.top - 6}C56 ${s.top - 8} 61 ${s.top - 13} 62 ${s.top - 20}C55 ${s.top - 20} 50 ${s.top - 15} 50 ${s.top - 6}Z"/>`,
  },
  glasses: {
    front: (s) =>
      `<g class="ks" stroke-width="2.8"><circle cx="${50 - s.ex}" cy="${s.ey}" r="8.6" fill="#fff" fill-opacity=".18"/><circle cx="${50 + s.ex}" cy="${s.ey}" r="8.6" fill="#fff" fill-opacity=".18"/><path d="M${50 - s.ex + 8.6} ${s.ey - 1}Q50 ${s.ey - 4} ${50 + s.ex - 8.6} ${s.ey - 1}"/></g>`,
  },
  monocle: {
    front: (s) =>
      `<g class="ks"><circle cx="${50 + s.ex}" cy="${s.ey}" r="9" stroke-width="2.8"/><path d="M${50 + s.ex + 6} ${s.ey + 7}Q${50 + s.ex + 10} ${s.ey + 16} ${50 + s.ex + 4} ${s.ey + 22}" stroke-width="1.6" stroke-opacity=".55"/></g>`,
  },
  headphones: {
    back: (s) => `<path class="ds" d="M${50 - s.w + 1} ${s.ey - 4}C${50 - s.w + 1} ${s.top - 17} ${50 + s.w - 1} ${s.top - 17} ${50 + s.w - 1} ${s.ey - 4}" stroke-width="4.4"/>`,
    front: (s) => [-1, 1].map((k) => `<rect class="d" x="${50 + k * (s.w + 1) - 5}" y="${s.ey - 13}" width="10" height="19" rx="5"/>`).join(""),
    still: true,
  },
  cap: {
    over: (s) =>
      `<path class="d" d="M${50 - 25} ${s.sh + 6}C${50 - 24} ${s.top - 8} ${50 + 24} ${s.top - 8} ${50 + 25} ${s.sh + 6}Z"/><rect class="d" x="56" y="${s.sh + 3}" width="30" height="5.5" rx="2.75"/><circle class="s" cx="50" cy="${s.top - 3.5}" r="2.6"/>`,
  },
  cheeks: { min: 40, face: (s) => [-1, 1].map((k) => `<ellipse cx="${50 + k * (s.ex + 7.5)}" cy="${s.ey + 8.5}" rx="5.6" ry="3.6" fill="#FF6F61" opacity=".42"/>`).join("") },
  freckles: {
    min: 40,
    face: (s) =>
      [-1, 1]
        .map((k) => {
          const x = 50 + k * (s.ex + 6),
            y = s.ey + 8;
          return `<g class="d" opacity=".7"><circle cx="${x - 3}" cy="${y}" r="1.4"/><circle cx="${x + 1.5}" cy="${y - 1.5}" r="1.4"/><circle cx="${x + 1}" cy="${y + 2.5}" r="1.4"/></g>`;
        })
        .join(""),
  },
};

export type { Recipe };
export { CAST };
// Kept on this device, so a chat is drawn in the right colour from its first paint and not only once the list of agents is read. The host says where (apps/app V2Host).
type Disk = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const KEPT = "vyre.faces";
let disk: Disk | null = null;
const saved = new Map<string, string>();

const readKept = (d: Disk): [string, string][] => {
  try {
    return Object.entries(JSON.parse(d.getItem(KEPT) || "{}") as Record<string, string>);
  } catch {
    return []; // unreadable: nothing was kept
  }
};

/** Where faces are kept from now on. Null on sign-out: nothing is left over for the next person. */
export function keepFacesIn(d: Disk | null): void {
  disk = d;
  saved.clear();
  for (const [id, face] of d ? readKept(d) : []) saved.set(id, face);
}

/** Remember the face saved for each agent, so a chat, a stack and the working dot draw the one Team shows. */
const named = new Map<string, string>();

export function knowFaces(rows: readonly { agentId: string; face?: string; name?: string }[]): void {
  let news = false;
  for (const r of rows) {
    // an agent with no chosen face is known too: its face is the one its id gives
    const face = r.face || saved.get(r.agentId) || r.agentId;
    if (saved.get(r.agentId) !== face) {
      saved.set(r.agentId, face);
      news = true;
    }
    if (r.name) named.set(r.agentId, r.name);
  }
  if (news) keepNow();
}

/** False when this browser keeps nothing: the faces are learned again each time. */
function keepNow(): boolean {
  try {
    disk?.setItem(KEPT, JSON.stringify(Object.fromEntries(saved)));
    return disk !== null;
  } catch {
    return false;
  }
}

/** Whether this agent's own face is known yet. Before that a guess from its id could be any colour. */
export const faceKnown = (id: string): boolean => saved.has(id) || !id.startsWith("agt_"); // a plain name is its own face, only an internal id has to be looked up

/** The agent's own name, once the list of agents has been read. */
export const knownName = (id: string): string | undefined => named.get(id);

/** A seed alone always gives the same face (lib/faces.ts). An agent's id gives its saved face once it is known. */
export const recipe = (id: string): Recipe => recipeOf(saved.get(id) ?? id);
