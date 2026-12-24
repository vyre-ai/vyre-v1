// The notch's curve (ported as it is from next-b/b8zz7-notch.js): one outline for the window, a circular pocket for the mark, each shoulder easing its curvature
// from concave through zero to convex at the window's own corner radius, so there is no kink. Pure maths, no DOM.
const HIT = 22, MOAT = 8, L1 = 10, L2 = 12;
export const R = HIT + MOAT;
export const RW = 18;
const ease5 = (u: number): number => u * u * u * (u * (6 * u - 15) + 10); // curvature and its slope both stay continuous
export const f2 = (n: number): string => String(Math.round(n * 100) / 100);
export type Pt = [number, number];

/** One shoulder, in coordinates measured from the mark's centre, walked from the pocket's diagonal point to the edge at y = -d. */
function walk(d: number, wrap: number, kc: number, ds: number): { pts: Pt[]; miss: number } | null {
  const turn = Math.PI / 2 - wrap + L1 / (2 * R), Lh = turn / kc - L1 / 2 - L2 / 2;
  if (Lh < 0) return null;
  let x = R * Math.SQRT1_2, y = R * Math.SQRT1_2, phi = -Math.PI / 4;
  const pts: Pt[] = [[x, y]], s1 = R * (Math.PI / 4 - wrap), total = s1 + L1 + Lh + L2, n = Math.ceil(total / ds), h = total / n;
  for (let i = 0; i < n; i++) {
    const sm = (i + 0.5) * h;
    const k = sm < s1 ? -1 / R : sm < s1 + L1 ? -1 / R + (kc + 1 / R) * ease5((sm - s1) / L1) : sm < s1 + L1 + Lh ? kc : kc * (1 - ease5((sm - s1 - L1 - Lh) / L2));
    const p2 = phi + k * h;
    x += Math.cos((phi + p2) / 2) * h;
    y += Math.sin((phi + p2) / 2) * h;
    phi = p2;
    pts.push([x, y]);
  }
  return { pts, miss: y + d };
}
/** For a given wrap, the peak curvature that lands the shoulder on the edge. */
function land(d: number, wrap: number, ds: number): { kc: number; pts: Pt[] } | null {
  let lo = 1 / 90, hi = 1 / 2, best: { kc: number; pts: Pt[] } | null = null;
  for (let i = 0; i < 44; i++) {
    const mid = (lo + hi) / 2, w = walk(d, wrap, mid, ds);
    if (!w) { hi = mid; continue; }
    best = { kc: mid, pts: w.pts };
    if (w.miss > 0) hi = mid; else lo = mid;
  }
  return best;
}
const SH: Record<string, Pt[]> = {};
function shoulder(d: number): Pt[] {
  const key = Math.round(d * 4) / 4, id = String(key);
  const have = SH[id];
  if (have) return have;
  const usual = (): { pts: Pt[]; miss: number } => walk(22, 4.943652687364435 * Math.PI / 180, 1 / 18, 0.05) as { pts: Pt[]; miss: number };
  let s: { pts: Pt[]; miss: number };
  if (Math.abs(key - 22) < 0.01) s = usual(); // solved once for the usual place
  else {
    // any other place: find the wrap whose tightest radius is the window's corner radius
    let lo = -25 * Math.PI / 180, hi = 40 * Math.PI / 180, best: { wrap: number; kc: number } | null = null;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2, b = land(key, mid, 0.25);
      if (!b) { lo = mid; continue; }
      best = { wrap: mid, kc: b.kc };
      if (1 / b.kc < RW) lo = mid; else hi = mid;
    }
    const fine = best ? land(key, best.wrap, 0.05) : null;
    s = best && fine ? ((walk(key, best.wrap, fine.kc, 0.05) as { pts: Pt[]; miss: number } | null) ?? usual()) : usual();
  }
  const miss = s.miss; // a hair of numeric residue: remove it so the join with the edge is exact
  return (SH[id] = s.pts.map((p): Pt => [p[0], p[1] - miss]));
}
/** A smooth path through points: resampled, then Catmull-Rom as cubic Beziers. `pre` and `post` set the end tangents. */
function through(pts: Pt[], pre: Pt, post: Pt, step: number): string {
  const q: Pt[] = [pts[0] as Pt];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i] as Pt, b = pts[i - 1] as Pt;
    acc += Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (acc >= step || i === pts.length - 1) { q.push(a); acc = 0; }
  }
  if (q.length > 2) {
    const a = q[q.length - 1] as Pt, b = q[q.length - 2] as Pt;
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < step * 0.4) q.splice(q.length - 2, 1);
  }
  let d = "";
  for (let i = 0; i < q.length - 1; i++) {
    const p0 = i ? (q[i - 1] as Pt) : pre, p1 = q[i] as Pt, p2 = q[i + 1] as Pt, p3 = i + 2 < q.length ? (q[i + 2] as Pt) : post;
    d += `C${f2(p1[0] + (p2[0] - p0[0]) / 6)},${f2(p1[1] + (p2[1] - p0[1]) / 6)} ${f2(p2[0] - (p3[0] - p1[0]) / 6)},${f2(p2[1] - (p3[1] - p1[1]) / 6)} ${f2(p2[0])},${f2(p2[1])}`;
  }
  return d;
}
interface NotchPath { yL: number; xT: number; curve: string; open: string }
const NC: Record<string, NotchPath> = {};
/** The notch for a mark centred at (cx, cy) inside the window: from the left edge, round the pocket, to the top edge. */
function notchOf(cx: number, cy: number): NotchPath {
  const key = cx + "," + cy;
  const have = NC[key];
  if (have) return have;
  const top = shoulder(cy).map((p): Pt => [cx + p[0], cy + p[1]]), left = shoulder(cx).map((p): Pt => [cx + p[1], cy + p[0]]);
  const pts = left.slice().reverse().concat(top.slice(1)), a = pts[0] as Pt, b = pts[pts.length - 1] as Pt, step = 1.25;
  const curve = through(pts, [a[0], a[1] + step], [b[0] + step, b[1]], step);
  return (NC[key] = { yL: a[1], xT: b[0], curve, open: `M${f2(a[0])},${f2(a[1])}${curve}` });
}
/** The whole window as one outline, clockwise from the notch's top shoulder. */
export function outline(w: number, h: number, cx: number, cy: number): { d: string; open: string; xT: number; yL: number } | null {
  const n = notchOf(cx, cy), r = RW;
  if (w < n.xT + r + 2 || h < n.yL + r + 2) return null;
  return { d: `M${f2(n.xT)},0H${f2(w - r)}A${r},${r} 0 0 1 ${f2(w)},${r}V${f2(h - r)}A${r},${r} 0 0 1 ${f2(w - r)},${f2(h)}H${r}A${r},${r} 0 0 1 0,${f2(h - r)}V${f2(n.yL)}${n.curve}Z`, open: n.open, xT: n.xT, yL: n.yL };
}

/* ---------------- the mark ---------------- */
interface Dot {
  el: SVGCircleElement; x: number; y: number; r: number; v: boolean; t: number; cx: number; cy: number; cs: number;
  bx: number; by: number; delay: number; p: number; ox: number; oy: number; vx: number; vy: number; last: string; lastO: number;
}
