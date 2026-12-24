// The mark: Vyre's V in halftone dots, and the caret the same dots travel into while the wall is open. Ported from next-b/b8zz7-notch.js (the dot drawing,
// snapped to the device-pixel grid at 1x and 2x so no dot is thinner than one device pixel). Pure drawing: it fills the svg and returns the dots.
import { f2 } from "./notch-curve.ts";
import type { Pt } from "./notch-curve.ts";

export const NSV = "http://www.w3.org/2000/svg";
export const MW = 24, MH = 22;
export interface Dot {
  el: SVGCircleElement; x: number; y: number; r: number; v: boolean; t: number; cx: number; cy: number; cs: number;
  bx: number; by: number; delay: number; p: number; ox: number; oy: number; vx: number; vy: number; last: string; lastO: number;
}
interface Src { x: number; y: number; r: number; v: boolean; t: number; side: number; gx: number; gy: number; pv: Pt; c?: { x: number; y: number; r: number; far: number } }
interface CaretDot { x: number; y: number; r: number; v: boolean; far: number; free: boolean }
export interface Built { dots: Dot[]; crisp: boolean; pt: Pt; apex: Pt }
export const oneX = (): boolean => (window.devicePixelRatio || 1) < 1.5;

export function buildMark(mark: SVGElement, over: boolean): Built {
  const CRISP = oneX();
    const g = CRISP ? 2 : 1.85, rk = CRISP ? 0.34 : 0.47, hw = 1.75, soft = 0.95;
    const seg = (p: Pt, a: Pt, b: Pt): Pt => { const vx = b[0] - a[0], vy = b[1] - a[1]; let t = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy); t = Math.max(0, Math.min(1, t)); return [Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy), t]; };
    const ss = (x: number) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
    const cover = (dArm: number, dBlob: number, rBlob: number) => { const ca = ss((hw + soft - dArm) / (2 * soft)), cb = ss((rBlob + soft * 0.8 - dBlob) / (1.6 * soft)); return { c: Math.max(ca, cb), v: cb > 0.2 && cb >= ca * 0.85 }; };
    /* the V, measured from its point */
    const A: Pt = [-8.7, -15.9], B: Pt = [8.7, -15.9], O: Pt = [0, 0], blob: Pt = [9, -16.2];
    /* the caret, measured from the same point: its apex is on the grid, its middle at the V's middle */
    const CW = 9, CH = 8.4, ay = Math.round((-9.3 - CH / 2) / g) * g, P: Pt = [0, ay], L: Pt = [-CW, ay + CH], Rr: Pt = [CW, ay + CH];
    const V: Src[] = [], C: CaretDot[] = [];
    for (let j = -12; j <= 1; j++) for (let i = -8; i <= 8; i++) {
      const p: Pt = [i * g, j * g], l = seg(p, A, O), r = seg(p, B, O), k = cover(Math.min(l[0], r[0]), Math.hypot(p[0] - blob[0], p[1] - blob[1]), 3);
      if (k.c >= 0.07) V.push({ x: p[0], y: p[1], r: g * rk * Math.sqrt(k.c), v: k.v && p[0] > 0, t: l[0] < r[0] ? 1 - l[1] : 1 - r[1], side: l[0] < r[0] ? -1 : 1, gx: 0, gy: 0, pv: [0, 0] });
      const cl = seg(p, P, L), cr = seg(p, P, Rr), q = cover(Math.min(cl[0], cr[0]), Math.hypot(p[0] - P[0], p[1] - P[1]), 2.5);
      if (q.c >= 0.12) C.push({ x: p[0], y: p[1], r: g * rk * Math.sqrt(q.c), v: q.v, far: Math.hypot(p[0] - P[0], p[1] - P[1]), free: true });
    }
    /* where each dot of the V would land if its arm simply turned about its middle */
    const arm = (tip: Pt, foot: Pt) => { const len = Math.hypot(foot[0] - tip[0], foot[1] - tip[1]), u: Pt = [(foot[0] - tip[0]) / len, (foot[1] - tip[1]) / len]; return { mid: [(tip[0] + foot[0]) / 2, (tip[1] + foot[1]) / 2] as Pt, u, n: [-u[1], u[0]] as Pt, len }; };
    const turnOf: Record<string, ReturnType<typeof arm>[]> = { "-1": [arm(A, O), arm(P, L)], "1": [arm(B, O), arm(P, Rr)] };
    V.forEach((d) => {
      const s = d.v ? 1 : d.side, pair = turnOf[String(s)] as ReturnType<typeof arm>[], a = pair[0] as ReturnType<typeof arm>, b = pair[1] as ReturnType<typeof arm>;
      const rx = d.x - a.mid[0], ry = d.y - a.mid[1], al = (rx * a.u[0] + ry * a.u[1]) * (b.len / a.len), ac = rx * a.n[0] + ry * a.n[1];
      d.gx = b.mid[0] + al * b.u[0] + ac * b.n[0];
      d.gy = b.mid[1] + al * b.u[1] + ac * b.n[1];
      d.pv = [(a.mid[0] + b.mid[0]) / 2, (a.mid[1] + b.mid[1]) / 2];
    });
    const nearest = (d: Src, ok: (c: CaretDot) => boolean, reach: number): CaretDot | null => { let best: CaretDot | null = null, bd = reach; C.forEach((c) => { if (!ok(c)) return; const dd = Math.hypot(c.x - d.gx, c.y - d.gy); if (dd < bd) { bd = dd; best = c; } }); return best; };
    const big = V.slice().sort((a, b) => b.r - a.r);
    big.forEach((d) => { const c = nearest(d, (q) => q.free && q.v === d.v, d.v ? 99 : 3.6); if (c) { c.free = false; d.c = c; } });
    /* a place in the caret nobody reached takes the nearest dot that had none; the rest fold into the nearest place of their colour */
    C.filter((c) => c.free && !c.v).forEach((c) => { let best: Src | null = null, bd = 99; V.forEach((d) => { if (d.c || d.v) return; const dd = Math.hypot(c.x - d.gx, c.y - d.gy); if (dd < bd) { bd = dd; best = d; } }); if (best) { (best as Src).c = c; c.free = false; } });
    V.forEach((d) => { if (!d.c) { const c = nearest(d, (q) => q.v === d.v, 99) ?? nearest(d, () => true, 99); if (c) d.c = { x: c.x, y: c.y, r: 0, far: c.far }; } });
    /* into the mark's box: the V's axis a touch left of centre (the violet tip hangs outside it), its ink centred top to bottom */
    const top = Math.min(...V.map((d) => d.y - d.r)), bot = Math.max(...V.map((d) => d.y + d.r));
    let ox = MW / 2 - 0.4, oy = MH / 2 - (top + bot) / 2;
    if (CRISP) { ox = 11.5; oy = Math.round(oy - 0.5) + 0.5; }
    /* the mark's own origin is placed by the button on an even CSS pixel, so snapping each dot's centre to the device-pixel grid lands it on real pixels;
       the radius is snapped too, so a dot is a round number of device pixels across and nothing is thinner than one */
    const dpr = Math.max(1, Math.round(window.devicePixelRatio || 1)), q1 = 1 / dpr, snap = (v: number): number => Math.round(v / q1) * q1;
    const snapR = (r: number): number => Math.max(q1, (Math.round((r * 2) / q1) * q1) / 2);
    const farMax = Math.max(1, ...V.map((d) => (d.c ? d.c.far : 0)));
    mark.textContent = "";
    const dots = V.map((d): Dot => {
      const c = d.c as { x: number; y: number; r: number; far: number };
      const el = document.createElementNS(NSV, "circle"), x = snap(d.x + ox), y = snap(d.y + oy), cx = snap(c.x + ox), cy = snap(c.y + oy), ch = Math.hypot(cx - x, cy - y) || 1, r = snapR(d.r);
      /* the way there bows out, away from the middle the arm turns about, as a turn would */
      let nx = -(cy - y) / ch, ny = (cx - x) / ch;
      const mx = (x + cx) / 2 - (d.pv[0] + ox), my = (y + cy) / 2 - (d.pv[1] + oy);
      if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; }
      const bow = Math.min(2.2, 0.15 * ch);
      el.setAttribute("cx", f2(x)); el.setAttribute("cy", f2(y)); el.setAttribute("r", f2(r)); el.setAttribute("class", d.v ? "v" : "k");
      mark.appendChild(el);
      return { el, x, y, r, v: d.v, t: d.t, cx, cy, cs: (c.r ? snapR(c.r) : 0) / r, bx: nx * bow, by: ny * bow, delay: (c.far / farMax) * 90, p: over ? 1 : 0, ox: 0, oy: 0, vx: 0, vy: 0, last: "", lastO: -1 };
    });
    return { dots, crisp: CRISP, pt: [ox, oy], apex: [ox, ay + oy] };
}

