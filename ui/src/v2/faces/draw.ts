// Draws one face as static SVG markup: the body from a recipe, the eyes, brows and mouth that say the state, the small state mark, and the working ring.
// Everything here is built from constants and numbers, never from text a person or an agent wrote, so the result is safe to set as markup.
import { COLOURS, FEATURES, INK, SHAPES, lineTones, recipe } from "./shapes.ts";
import type { Shape } from "./shapes.ts";

export type FaceState = "resting" | "awake" | "idle" | "listening" | "thinking" | "working" | "writing" | "needs" | "done" | "error";
export const STATES: readonly FaceState[] = ["resting", "awake", "idle", "listening", "thinking", "working", "writing", "needs", "done", "error"];
export const SIZES = [16, 20, 24, 28, 32, 44] as const;

export const normState = (s: string | undefined): FaceState => (!s ? "idle" : (STATES as readonly string[]).includes(s) ? (s as FaceState) : "awake");
/** How much detail a size carries: below 19 px a face is two big eyes; at 44 it has brows and a mouth; the bigger the more. */
const tierOf = (size: number): number => (size < 19 ? -1 : size < 28 ? 0 : size < 40 ? 1 : size < 64 ? 2 : 3);

function eyes(st: FaceState, s: Shape, t: number): string {
  const sc = t < 0 ? 1.6 : t === 0 ? 1.32 : t === 1 ? 1.12 : 1,
    xl = 50 - s.ex,
    xr = 50 + s.ex,
    y = s.ey;
  const pair = (fn: (x: number) => string): string => `<g class="vf-eye">${fn(xl)}</g><g class="vf-eye">${fn(xr)}</g>`;
  const glint = (x: number, yy: number, rx: number, ry: number, r: number): string => (t >= 1 ? `<circle cx="${(x + rx * 0.34).toFixed(1)}" cy="${(yy - ry * 0.4).toFixed(1)}" r="${r}" fill="#fff"/>` : "");
  const open = (rx: number, ry: number, gr: number): string => pair((x) => `<ellipse class="k" cx="${x}" cy="${y}" rx="${(rx * sc).toFixed(1)}" ry="${(ry * sc).toFixed(1)}"/>${glint(x, y, rx * sc, ry * sc, gr)}`);
  const arc = (dy: number, w: number): string => pair((x) => `<path class="ks" d="M${x - 5.8 * sc} ${y + (dy > 0 ? -1 : 2)}q${5.8 * sc} ${dy * sc} ${11.6 * sc} 0" stroke-width="${(w * sc).toFixed(1)}"/>`);
  if (st === "resting") return arc(4.6, 3.2);
  if (st === "done") return arc(-7.5, 3.6);
  if (st === "working") return open(5.1, 5.9, 1.6);
  if (st === "writing") return open(4.9, 5.6, 1.5);
  if (st === "needs") return open(5.5, 6.9, 2.1);
  if (st === "error") return open(4.5, 5.4, 1.5);
  if (st === "thinking") return open(4.9, 6.1, 1.7);
  return open(5.2, 6.4, 1.9);
}
function brows(st: FaceState, s: Shape): string {
  const xl = 50 - s.ex,
    xr = 50 + s.ex,
    y = s.ey;
  if (st === "needs") return `<path class="ks" stroke-width="2.8" d="M${xl - 4.5} ${y - 11.5}q4.5 -2.6 9 0M${xr - 4.5} ${y - 11.5}q4.5 -2.6 9 0"/>`;
  if (st === "error") return `<path class="ks" stroke-width="3" d="M${xl - 6} ${y - 9}L${xl + 4} ${y - 13}M${xr + 6} ${y - 9}L${xr - 4} ${y - 13}"/>`;
  if (st === "thinking") return `<path class="ks" stroke-width="2.8" d="M${xl - 4.5} ${y - 12}q4.5 -2.4 9 0M${xr - 4.5} ${y - 12}q4.5 -2.4 9 0"/>`;
  return "";
}
function mouth(st: FaceState, s: Shape): string {
  const y = s.ey + 11;
  if (st === "needs") return `<path class="ks" stroke-width="2.8" d="M46 ${y - 0.5}q4 3.8 8 0"/>`;
  if (st === "working") return `<path class="ks" stroke-width="2.6" d="M47.5 ${y + 0.5}q2.5 1.2 5 0"/>`;
  if (st === "done") return `<path class="ks" stroke-width="3" d="M45 ${y - 1}q5 5.5 10 0"/>`;
  if (st === "error") return `<path class="ks" stroke-width="2.6" d="M44.5 ${y + 1.5}q2.75 -3 5.5 0t5.5 0"/>`;
  return "";
}

/** The small mark on the face: amber for needs you, green for done, red for error, and for a face under 19 px the working dot (a ring would be too thin). */
function mark(st: FaceState, size: number, s: Shape): string {
  const c = st === "needs" ? "var(--amber)" : st === "done" ? "var(--green)" : st === "error" ? "var(--red)" : st === "working" && size < 19 ? "var(--vf-line)" : "";
  if (!c) return "";
  const dpx = size < 19 ? 4.5 : size < 28 ? 5 : size < 48 ? 6.5 : Math.min(12, size * 0.095),
    rw = size < 28 ? 1 : 1.5,
    u = 100 / size,
    r = (dpx / 2) * u,
    sw = rw * u,
    inset = size >= 40 ? 3 : 0;
  const cx = (100 - r - sw / 2 - inset).toFixed(1),
    cy = (r + sw / 2 + inset).toFixed(1);
  return `${size >= 40 ? `<circle cx="${cx}" cy="${cy}" r="${(r + sw / 2).toFixed(1)}" fill="var(--vf-ring)"/>` : ""}<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="${c}"/>`;
}

/** Working: a thin arc travelling on a faint ring around the face (from 19 px up). The lengths are in the drawing's own units and it turns about its own 0,0: `pathLength`, a non-scaling stroke and a px turn
 * origin are each worked out differently by browser engines inside a resized or zoomed box, which drew the arc off the face, twice, or almost all the way round. */
const RING_R = 49;
const ARC = 0.18;
function ring(st: FaceState, size: number): string {
  if (st !== "working" || size < 19) return "";
  const px = (n: number): string => ((n * 100) / size).toFixed(2),
    round = 2 * Math.PI * RING_R,
    dash = `${(round * ARC).toFixed(2)} ${(round * (1 - ARC)).toFixed(2)}`;
  return `<circle class="vf-tr" cx="50" cy="50" r="${RING_R}" stroke-width="${px(1.5)}"/><g transform="translate(50 50)"><g class="vf-sp"><circle class="vf-arc" r="${RING_R}" stroke-dasharray="${dash}" transform="rotate(-90)" stroke-width="${px(1.6)}"/></g></g>`;
}

/** One face as an SVG string, `size` px square. */
export function faceSvg(id: string, size: number, state: FaceState = "idle"): string {
  const r = recipe(id),
    s = SHAPES[r.shape] ?? SHAPES["pebble"]!,
    c = COLOURS[r.colour] ?? COLOURS["coral"]!,
    f = FEATURES[r.feature] ?? {},
    t = tierOf(size);
  const feat = t >= 1 && size >= (f.min ?? 28);
  const cheeks = t >= 3 && r.feature !== "cheeks" && r.feature !== "freckles" ? FEATURES["cheeks"]!.face!(s).replace(/opacity="\.42"/g, `opacity="${state === "done" ? ".42" : ".24"}"`) : "";
  const tones = lineTones(r.colour);
  const k = size < 19 ? "#140E0B" : (c.ink ?? INK);
  const vars = `--b0:${c.body};--s0:${c.shade};--d0:${c.deep};--k0:${k};--vf-l:${tones.light};--vf-d:${tones.dark}`;
  const tl = s.tl ?? [40, s.top + 9, 20, 7.5, -12];
  // The shading is trimmed to the body with the body's own path, never through an id: two faces of one shape would share the id, and Chromium does not trim at all when the first of them is hidden.
  const clip = `clip-path:path('${s.d}') view-box`;
  const body =
    `${feat && f.back ? f.back(s) : ""}<path class="b" d="${s.d}"/>` +
    (t < 0 ? "" : `<g style="${clip}"><ellipse class="s" cx="50" cy="${s.ey + 44}" rx="52" ry="25"/>${t >= 3 ? `<ellipse class="tl" cx="${tl[0]}" cy="${tl[1]}" rx="${tl[2]}" ry="${tl[3]}" transform="rotate(${tl[4]} ${tl[0]} ${tl[1]})"/>` : ""}</g>`) +
    (feat && f.over ? f.over(s) : "");
  const parts = `${cheeks}${feat && f.face ? f.face(s) : ""}${t >= 2 ? brows(state, s) + mouth(state, s) : ""}<g class="vf-e">${eyes(state, s, t)}</g>${feat && f.front && !f.still ? f.front(s) : ""}`;
  const fixed = feat && f.front && f.still ? f.front(s) : "";
  return (
    `<svg class="vf-svg" width="${size}" height="${size}" viewBox="0 0 100 100" style="${vars}" aria-hidden="true" focusable="false">` +
    `${t >= 3 ? `<ellipse class="sh" cx="50" cy="91.5" rx="27" ry="3.4"/>` : ""}` +
    `<g class="vf-b">${body}<g class="vf-f">${parts}</g>${fixed}</g>${mark(state, size, s)}${ring(state, size)}</svg>`
  );
}
