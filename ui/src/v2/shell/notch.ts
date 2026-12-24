// The notch at the top left of the first window, and Vyre's mark that sits in it (kernel L50, L56). Ported as it is from the prototype
// (next-b/b8zz7-notch.js, lane r22-notch); the maths, the dots and the motion are unchanged. Styles come from bz-u-notch.css through build-css.mjs.
//
// The notch. The window's outline is ONE path: it clips the window, casts the shadow and carries the hairline, so the edge has no seam.
// The mark sits in a circular pocket: the concave arc is concentric with the mark's 44 px circle, 8 px out all the way round.
// Each shoulder leaves the pocket by easing its curvature from concave, through zero, to convex at the window's own corner radius (18),
// then eases to zero exactly where it meets the straight edge. Curvature never jumps, so there is no kink to see.
//
// The mark. Vyre's V, drawn in halftone dots with the violet cluster at the tip of its right arm. Each dot is its own element.
// It breathes while work is running, leans toward the pointer, compresses on a press, and while the wall is open its dots travel into a
// caret with the violet cluster at the apex. One requestAnimationFrame loop drives it and sleeps when nothing moves. Motion is off when
// `still` and under prefers-reduced-motion. Only transforms and opacity are animated.

import { R, RW, f2, outline } from "./notch-curve.ts";
import type { Pt } from "./notch-curve.ts";
import { MH, MW, NSV, buildMark, oneX } from "./notch-mark.ts";
import type { Dot } from "./notch-mark.ts";

export interface NotchHost {
  /** The shell's root element. Everything the notch touches is inside it. */
  root: HTMLElement;
  /** True when motion must stay off (a frozen picture). */
  still(): boolean;
  /** How many things need the person now; a rise gives the mark one soft pulse. */
  needs(): number;
  /** A right click on the mark is a right click on the ground. */
  onContext?(x: number, y: number): void;
}
export interface Notch {
  fit(): void;
  /** For checks: frame cost in ms and what the mark is doing. */
  stat(): { error: string; frames: number; asleep: boolean; dots: number; running: boolean; wall: boolean; tip: boolean };
  destroy(): void;
}


export function createNotch(host: NotchHost): Notch {
  const root = host.root;
  const mark = document.createElementNS(NSV, "svg");
  mark.setAttribute("class", "vn-mark");
  mark.setAttribute("viewBox", `0 0 ${MW} ${MH}`);
  mark.setAttribute("width", String(MW));
  mark.setAttribute("height", String(MH));
  mark.setAttribute("aria-hidden", "true");
  const style = mark as unknown as SVGElement & ElementCSSInlineStyle;
  let DOTS: Dot[] = [], CRISP = false, PT: Pt = [12, 19], APEX: Pt = [12, 6];
  /** The notch may never throw. On trouble the pocket comes off every window and the next draw starts clean. */
  let lastError = "";
  const build = (): void => {
    const b = buildMark(mark, M.over);
    DOTS = b.dots;
    CRISP = b.crisp;
    PT = b.pt;
    APEX = b.apex;
  };
  const M = { cx: 0, cy: 0, px: null as number | null, py: null as number | null, hover: false, down: false, over: false, flipAt: 0, flipPending: false, running: false, born: -1, T: 0, pressUntil: 0, pulse: 0, vpulse: 0, gx: 0, gy: 0, gvx: 0, gvy: 0, gs: 1, gvs: 0, hb: 0, idle: false, tip: false, kb: false, refocus: false, self: false, keyAt: -1e4, lastG: "", raf: 0, t0: 0, cost: 0, frames: 0 };

  /* ---------------- the engine: one loop, asleep unless something moves ---------------- */
  const RM = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const still = () => host.still() || document.documentElement.dataset.vfStill != null || !!(RM && RM.matches);
  const NEAR = 80, TRAVEL = 0.26;
  build();
  function wake(): void {
    M.idle = false;
    if (!M.raf && mark.isConnected) { M.t0 = M.T; M.raf = requestAnimationFrame(frame); }
  }
  function frame(now: number): void {
    try {
      frameBody(now);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      M.raf = 0; // the loop never throws out of requestAnimationFrame
    }
  }
  function frameBody(now: number): void {
    M.raf = 0;
    if (!mark.isConnected) return;
    /* when the only motion is the slow breath, thirty frames a second is plenty */
    if (M.idle && now - M.t0 < 30) { M.raf = requestAnimationFrame(frame); return; }
    const t = now, dt = Math.min(0.034, Math.max(0.001, (now - M.t0) / 1000));
    M.t0 = now; M.T = now;
    if (M.born < 0) M.born = now;
    if (M.flipPending) { M.flipAt = now; M.flipPending = false; }
    if (M.pressUntil && now > M.pressUntil) { M.pressUntil = 0; M.down = false; }
    const quiet = still();
    let moving = M.pressUntil > 0;
    /* where the pointer is, measured from the mark's centre */
    let dx = 0, dy = 0, pull = 0;
    if (!quiet && M.px != null && M.py != null) { dx = M.px - M.cx; dy = M.py - M.cy; const Dd = Math.hypot(dx, dy); pull = Dd < NEAR ? Math.pow(1 - Dd / NEAR, 1.4) : 0; }
    /* the whole mark: drifts toward the pointer, compresses on a press, pulses once when something starts needing you */
    const D0 = Math.hypot(dx, dy) || 1, soft0 = Math.min(1, D0 / 14), gtx = (dx / D0) * 2 * pull * soft0, gty = (dy / D0) * 2 * pull * soft0;
    M.gvx += (-190 * (M.gx - gtx) - 15 * M.gvx) * dt; M.gvy += (-190 * (M.gy - gty) - 15 * M.gvy) * dt; M.gx += M.gvx * dt; M.gy += M.gvy * dt;
    const gst = quiet ? 1 : M.down ? 0.92 : 1;
    M.gvs += (-520 * (M.gs - gst) - 24 * M.gvs) * dt; M.gs += M.gvs * dt;
    M.vpulse += (-120 * M.pulse - 16 * M.vpulse) * dt; M.pulse += M.vpulse * dt;
    if (Math.abs(M.gx - gtx) + Math.abs(M.gy - gty) + Math.abs(M.gvx) + Math.abs(M.gvy) > 0.02 || Math.abs(M.gs - gst) + Math.abs(M.gvs) > 0.002 || Math.abs(M.pulse) + Math.abs(M.vpulse) > 0.002) moving = true;
    const g = `translate(${f2(M.gx)}px,${f2(M.gy)}px) scale(${(M.gs * (1 + M.pulse)).toFixed(3)})`;
    if (g !== M.lastG) { style.style.transform = g; M.lastG = g; }
    /* under the pointer the ink dots come up to full strength */
    const hbt = M.hover ? 1 : 0;
    M.hb = quiet ? hbt : M.hb + (hbt - M.hb) * Math.min(1, dt * 14);
    if (Math.abs(M.hb - hbt) > 0.01) moving = true; else M.hb = hbt;
    const base = 0.72 + 0.28 * M.hb;
    /* the dots */
    const breathing = M.running && !quiet, born = quiet ? 1e9 : now - M.born, ft = M.over ? 1 : 0;
    if (born < 450) moving = true;
    const seed = M.over ? APEX : PT; // where the first paint grows from: the point of the V, or the caret's apex
    for (let i = 0; i < DOTS.length; i++) {
      const d = DOTS[i] as Dot;
      /* between the V and the caret: each dot travels its own short arc in 260 ms, the ones nearest the tip first */
      const want = quiet || now - M.flipAt >= d.delay ? ft : 1 - ft;
      if (quiet) d.p = want; else if (d.p !== want) d.p = want > d.p ? Math.min(1, d.p + dt / TRAVEL) : Math.max(0, d.p - dt / TRAVEL);
      if (d.p !== ft) moving = true;
      const go = d.p < 0.5 ? 4 * d.p * d.p * d.p : 1 - Math.pow(2 - 2 * d.p, 3) / 2, bow = Math.sin(Math.PI * go);
      const mx = (d.cx - d.x) * go + d.bx * bow, my = (d.cy - d.y) * go + d.by * bow, fs = 1 + (d.cs - 1) * go;
      /* leaning toward the pointer, like filings toward a magnet */
      let tx = 0, ty = 0;
      if (pull > 0 && M.px != null && M.py != null) {
        const ex = M.px - (M.cx - MW / 2 + d.x + mx), ey = M.py - (M.cy - MH / 2 + d.y + my), e = Math.hypot(ex, ey) || 1;
        const w = Math.min(1.5, 2.4 * Math.pow(Math.max(0, 1 - e / NEAR), 1.6)) * Math.min(1, (e * e) / 676); // fades to nothing under the pointer itself, so the dots keep their grid
        tx = (ex / e) * w; ty = (ey / e) * w;
      }
      d.vx += (-170 * (d.ox - tx) - 13.5 * d.vx) * dt; d.vy += (-170 * (d.oy - ty) - 13.5 * d.vy) * dt; d.ox += d.vx * dt; d.oy += d.vy * dt;
      if (Math.abs(d.ox - tx) + Math.abs(d.oy - ty) + Math.abs(d.vx) + Math.abs(d.vy) > 0.02) moving = true;
      /* breathing: a slow wave from the point of the V up both arms */
      let sc = fs, op = d.v ? 1 : base;
      if (breathing) { const wv = Math.sin(2 * Math.PI * (t / 4000 - d.t * 0.8)), up = Math.max(0, wv); sc *= 0.99 + 0.09 * wv; if (!d.v) op = base + (0.94 - base) * up * up * (base < 0.94 ? 1 : 0); }
      /* first paint: the dots assemble from the point outward */
      let ax = 0, ay = 0;
      if (born < 450) {
        const u = Math.max(0, Math.min(1, (born - d.t * 180) / 220)), e3 = 1 - Math.pow(1 - u, 3), back = 1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2);
        sc *= Math.max(0, back); ax = (seed[0] - d.x - mx) * (1 - e3) * 0.55; ay = (seed[1] - d.y - my) * (1 - e3) * 0.55; op *= Math.min(1, u * 3);
      }
      const s = `translate(${f2(d.ox + ax + mx)}px,${f2(d.oy + ay + my)}px) scale(${Math.max(0, sc).toFixed(3)})`;
      if (s !== d.last) { (d.el as unknown as ElementCSSInlineStyle).style.transform = s; d.last = s; }
      const o = Math.round(op * 100) / 100;
      if (o !== d.lastO) { (d.el as unknown as ElementCSSInlineStyle).style.opacity = String(o); d.lastO = o; }
    }
    M.frames++;
    M.idle = !moving; // nothing but the breath is moving, if that
    if (moving || breathing) M.raf = requestAnimationFrame(frame);
  }

  /* ---------------- fitting it to the page after every draw ---------------- */
  let ro: ResizeObserver | null = null, roEl: (HTMLElement & { __w?: number; __h?: number }) | null = null, lastNeed: number | null = null, wasOver = false, booted = false, busy = false;
  const FOOT = ["--notch-x", "--notch-w", "--notch-h", "--notch-pocket"];
  type Cut = HTMLElement & { __vn?: string };
  function lineFor(el: HTMLElement, o: { d: string; open: string }, cx: number, cy: number): void {
    let sv = el.querySelector(":scope > .vn-line") as (SVGElement & { __d?: string }) | null;
    if (!sv) {
      el.insertAdjacentHTML("beforeend", '<svg class="vn-line" aria-hidden="true"><defs><radialGradient id="vn-hl" gradientUnits="userSpaceOnUse" r="60"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset=".5" stop-color="#fff" stop-opacity="1"/><stop offset=".8" stop-color="#fff" stop-opacity=".3"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><path class="e"/><path class="hl"/><path class="gl" pathLength="100"/><path class="gl g2" pathLength="100"/></svg>');
      sv = el.lastElementChild as SVGElement & { __d?: string };
    }
    if (sv.__d !== o.d) {
      const gr = sv.querySelector("radialGradient") as SVGElement;
      gr.setAttribute("cx", String(cx)); gr.setAttribute("cy", String(cy));
      (sv.querySelector(".e") as SVGElement).setAttribute("d", o.d);
      sv.querySelectorAll(".hl, .gl").forEach((p) => p.setAttribute("d", o.open));
      sv.__d = o.d;
    }
  }
  function shape(el: Cut, cx: number, cy: number, w: number, h: number): ReturnType<typeof outline> {
    const o = w && h ? outline(w, h, cx, cy) : null;
    if (!o) { el.style.clipPath = ""; el.__vn = ""; el.classList.remove("vn-cut"); FOOT.forEach((k) => el.style.removeProperty(k)); return null; }
    if (el.__vn !== o.d) {
      el.style.clipPath = `path("${o.d}")`; el.__vn = o.d;
      /* the notch's footprint, for the window's own head: --notch-x is where the top edge becomes straight (a head or a tab strip can
         start there), --notch-w and --notch-h are the box the curve stays inside, --notch-pocket is how far the pocket itself reaches */
      const px = (v: number) => Math.ceil(v) + "px";
      el.style.setProperty("--notch-x", px(o.xT)); el.style.setProperty("--notch-w", px(o.xT)); el.style.setProperty("--notch-h", px(o.yL)); el.style.setProperty("--notch-pocket", px(Math.max(cx, cy) + R));
    }
    el.classList.add("vn-cut");
    lineFor(el, o, cx, cy);
    return o;
  }
  /* The windows behind the open wall. The wall's own veil blurs whatever is under it, so their outlines are drawn inside the wall,
     over the veil and under its contents: the same outline as each window, its hairline at 60 percent. */
  function stack(sg: HTMLElement, floor: HTMLElement, focus: number): void {
    const gs = sg.querySelectorAll<Cut>(".x7-under > .x7-ghost7");
    if (!gs.length) return;
    let sv = floor.querySelector(":scope > .vn-stack") as (SVGElement & { __h?: string }) | null;
    if (!sv) {
      floor.insertAdjacentHTML("beforeend", '<svg class="vn-stack" aria-hidden="true"></svg>');
      sv = floor.lastElementChild as SVGElement & { __h?: string };
      const svg = sv;
      floor.addEventListener("scroll", () => { (svg as unknown as ElementCSSInlineStyle).style.transform = `translateY(${floor.scrollTop}px)`; }, { passive: true });
    }
    const sr = sg.getBoundingClientRect(), fx = sr.left + floor.offsetLeft + floor.clientLeft, fy = sr.top + floor.offsetTop + floor.clientTop, r = RW;
    let h = "";
    gs.forEach((g, i) => {
      const e = g.getBoundingClientRect(), w = Math.round(e.width * 100) / 100, ht = Math.round(e.height * 100) / 100;
      const d = g.__vn || `M${r},0H${f2(w - r)}A${r},${r} 0 0 1 ${f2(w)},${r}V${f2(ht - r)}A${r},${r} 0 0 1 ${f2(w - r)},${f2(ht)}H${r}A${r},${r} 0 0 1 0,${f2(ht - r)}V${r}A${r},${r} 0 0 1 ${r},0Z`;
      h += `<g transform="translate(${f2(e.left - fx)},${f2(e.top - fy)})"><clipPath id="vn-sc${i}"><path d="${d}"/></clipPath><path class="${i === focus ? "on" : ""}" d="${d}" clip-path="url(#vn-sc${i})"/></g>`;
    });
    if (sv.__h !== h) { sv.innerHTML = h; sv.__h = h; } // standard-ok: h is svg paths and numbers from window geometry, no outside text
    (sv as unknown as ElementCSSInlineStyle).style.transform = `translateY(${floor.scrollTop}px)`;
  }
  function fit(): void {
    if (busy) return;
    busy = true;
    try {
      const sg = root.querySelector(".sg") as HTMLElement | null;
      if (!sg) return;
      const over = sg.classList.contains("x7-over");
      const btn = sg.querySelector(".x7-home") as HTMLElement | null;
      if (!btn) return;
      btn.setAttribute("data-vn", "1"); btn.removeAttribute("title"); btn.setAttribute("aria-label", over ? "Back to your windows" : "All projects");
      if (mark.parentNode !== btn) { btn.textContent = ""; btn.appendChild(mark); }
      const b = btn.getBoundingClientRect();
      M.cx = b.left + b.width / 2; M.cy = b.top + b.height / 2;
      /* the first window, its shadow, and the ghosts under the wall all take the one outline */
      const ps = sg.querySelector(".sg-panes") as HTMLElement | null, gh = sg.querySelector(".x7-under > .x7-ghost7") as Cut | null;
      const p0 = pickWindow(sg) as (Cut & { __w?: number; __h?: number }) | null;
      /* the window's true size, to a hundredth: two windows side by side are rarely a whole number of pixels wide */
      const cut = (el: Cut) => {
        const e = el.getBoundingClientRect(), ow = el.offsetWidth || 1, k = Math.abs(e.width / ow - 1) < 0.02 ? 1 : e.width / ow, r2 = (v: number) => Math.round(v * 100) / 100;
        return shape(el, Math.round(((M.cx - e.left) / k) * 2) / 2, Math.round(((M.cy - e.top) / k) * 2) / 2, r2(e.width / k), r2(e.height / k));
      };
      if (p0) {
        p0.classList.add("x7-notched");
        const o = cut(p0), back = ps && ps.querySelector(":scope > .x7-nback .f");
        if (ps) ps.style.setProperty("--p0w", f2(p0.getBoundingClientRect().width) + "px");
        if (back && o) back.setAttribute("d", o.d);
        if (window.ResizeObserver && roEl !== p0) {
          if (!ro) ro = new ResizeObserver(() => { if (roEl && roEl.isConnected && (roEl.offsetWidth !== roEl.__w || roEl.offsetHeight !== roEl.__h)) fit(); });
          ro.disconnect(); ro.observe(p0); roEl = p0;
        }
        p0.__w = p0.offsetWidth; p0.__h = p0.offsetHeight;
      }
      if (gh) { gh.classList.add("x7-notched"); cut(gh); }
      /* the wall grows from the mark, once, when it opens */
      const floor = over ? (sg.querySelector(".sg-floor") as HTMLElement | null) : null;
      if (floor) {
        const sr = sg.getBoundingClientRect();
        floor.style.transformOrigin = `${f2(M.cx - sr.left - floor.offsetLeft)}px ${f2(M.cy - sr.top - floor.offsetTop)}px`;
        floor.classList.toggle("vn-noanim", wasOver || still());
        stack(sg, floor, Number(sg.dataset.focus ?? -1));
      }
      /* the keyboard opened or closed the wall: the new mark keeps the focus, and what the pointer or the focus had shown is put back */
      if (M.refocus) { M.refocus = false; btn.focus({ preventScroll: true }); }
      if (M.kb && document.activeElement === btn) btn.setAttribute("data-kb", "1");
      if (M.tip) btn.setAttribute("data-tip", "1");
      /* state the mark follows */
      const now = M.T;
      if (oneX() !== CRISP) build(); // moved to a screen of another density
      if (over !== M.over) { M.over = over; if (booted) M.flipPending = true; else M.flipAt = -1e4; if (!booted) DOTS.forEach((d) => { d.p = over ? 1 : 0; }); }
      wasOver = over;
      /* work is running when the top line says so: its running count, as an icon with a number */
      const rw = root.querySelector(".x7-state .x7-runw");
      const run = rw ? parseInt(rw.textContent ?? "", 10) || Number(/\d+/.exec(rw.getAttribute("aria-label") ?? "0")) || 0 : 0;
      M.running = run > 0;
      const need = host.needs();
      if (booted && lastNeed != null && need > lastNeed && !still()) M.vpulse += 4.8; // one soft pulse to about 1.15 and back, never repeated
      lastNeed = need;
      if (!booted) { booted = true; M.born = -1; }
      M.lastG = ""; DOTS.forEach((d) => { d.last = ""; });
      wake();
    } catch (err) {
      /* nothing in the notch may throw: take the pocket off every window it was cut into, so none keeps a half-applied clip, and try again at the next draw */
      lastError = err instanceof Error ? err.message : String(err);
      root.querySelectorAll<Cut>(".vn-cut").forEach((el) => {
        el.style.clipPath = "";
        el.__vn = "";
        el.classList.remove("vn-cut", "vn-glint");
        FOOT.forEach((k) => el.style.removeProperty(k));
      });
    } finally { busy = false; }
  }
  /** Which element is the window under the mark: one the host named (data-notch-win), the first pane, or the real window whose own top-left corner lands under the mark
      (so a project that fills the stage gets the scoop whatever its wrapper). Null when there is none: the pocket then comes off. */
  function pickWindow(sg: HTMLElement): HTMLElement | null {
    const named = sg.querySelector<HTMLElement>("[data-notch-win]");
    if (named) return named;
    const first = sg.querySelector<HTMLElement>(".sg-panes > .sg-pane");
    if (first) return first;
    let best: HTMLElement | null = null, bd = 48 * 48;
    sg.querySelectorAll<HTMLElement>(".sg-pane, .x7-roomv, .sg-win, [data-pane]").forEach((el) => {
      if (el.closest(".x7-under, .sg-tray, .sg-pop")) return;
      const e = el.getBoundingClientRect();
      if (e.width < 200 || e.height < 160) return; // a real window, not a chip
      const dx = e.left + RW - M.cx, dy = e.top + RW - M.cy, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = el; }
    });
    return best;
  }
  /* anything that redraws the frame without a full render */
  const mo = new MutationObserver(() => {
    const b = root.querySelector(".sg .x7-home"), p = root.querySelector(".sg-panes > .sg-pane");
    if ((b && mark.parentNode !== b) || (p && !p.classList.contains("vn-cut")) || root.querySelector(".sg.x7-over .sg-floor:not(:has(> .vn-stack))")) fit();
  });
  mo.observe(root, { childList: true, subtree: true });

  /* ---------------- the pointer, a press, a right click ---------------- */
  const home = (t: EventTarget | null): HTMLElement | null => ((t as HTMLElement | null)?.closest ? (t as HTMLElement).closest<HTMLElement>(".x7-home[data-vn]") : null);
  const off: Array<() => void> = [];
  const on = <T extends EventTarget>(t: T, type: string, f: (e: never) => void, opts?: boolean | AddEventListenerOptions) => {
    t.addEventListener(type, f as EventListener, opts);
    off.push(() => t.removeEventListener(type, f as EventListener, opts));
  };
  /* what it does, said under the mark: shown only once the pointer has rested on it for 600 ms, never on the way past.
     The wait is a CSS transition delay (footer.css), so leaving before it ends cancels it and the shell keeps no timer. */
  function tip(show: boolean): void {
    if (!show) { if (M.tip) { M.tip = false; const b = root.querySelector(".x7-home[data-tip]"); if (b) b.removeAttribute("data-tip"); } return; }
    const b = root.querySelector(".x7-home[data-vn]");
    if (b && (M.hover || (M.kb && document.activeElement === b))) { M.tip = true; b.setAttribute("data-tip", "1"); }
  }
  on(window, "resize", () => fit());
  on(document, "pointermove", (e: PointerEvent) => {
    if (!mark.isConnected) return;
    const Dd = Math.hypot(e.clientX - M.cx, e.clientY - M.cy);
    if (Dd > NEAR + 12 && M.px == null) return;
    if (Dd > NEAR + 12) { M.px = M.py = null; } else { M.px = e.clientX; M.py = e.clientY; }
    wake();
  }, { passive: true });
  on(document.documentElement, "pointerleave", () => { M.px = M.py = null; M.hover = false; tip(false); wake(); });
  on(document, "pointerover", (e: PointerEvent) => {
    const b = home(e.target); if (!b || M.hover) return;
    M.hover = true; tip(true); wake();
    const cutEl = root.querySelector(".sg-pane.vn-cut, .x7-ghost7.vn-cut");
    if (cutEl && !still()) { cutEl.classList.remove("vn-glint"); void (cutEl as HTMLElement).offsetWidth; cutEl.classList.add("vn-glint"); } // one soft light along the pocket's edge
  });
  on(document, "pointerout", (e: PointerEvent) => { if (home(e.target) && !home(e.relatedTarget)) { M.hover = false; tip(false); wake(); } });
  on(document, "pointerdown", (e: PointerEvent) => { if (!home(e.target)) return; tip(false); if (e.button === 0) { M.down = true; wake(); } }, true);
  on(window, "pointerup", () => { if (M.down) { M.down = false; wake(); } }, true);
  on(window, "blur", () => { M.down = false; M.hover = false; M.px = M.py = null; tip(false); wake(); });
  on(document, "pointermove", (e: PointerEvent) => { if (M.hover && !M.tip && home(e.target)) tip(true); }, { passive: true });
  /* the keyboard: a ring on the mark only when the focus came by key, and Return or Space press it */
  on(document, "keydown", (e: KeyboardEvent) => {
    M.kb = true;
    const b = home(e.target); if (!b) return;
    tip(false);
    if ((e.key !== "Enter" && e.key !== " ") || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    M.down = true; M.T = e.timeStamp; M.pressUntil = e.timeStamp + 110; wake();
    M.refocus = true; M.keyAt = e.timeStamp; M.self = true;
    try { b.click(); } finally { M.self = false; }
  }, true);
  on(document, "pointerdown", () => { M.kb = false; const b = root.querySelector(".x7-home[data-kb]"); if (b) b.removeAttribute("data-kb"); }, true);
  /* a browser that also presses the button itself on Return or Space must not press it twice */
  on(document, "click", (e: MouseEvent) => { if (!M.self && e.detail === 0 && home(e.target) && e.timeStamp - (M.keyAt || -1e4) < 400) { e.preventDefault(); e.stopPropagation(); } }, true);
  on(document, "focusin", (e: FocusEvent) => { const b = home(e.target); if (b && M.kb) { b.setAttribute("data-kb", "1"); tip(true); } });
  on(document, "keyup", (e: KeyboardEvent) => { const b = home(e.target); if (b && M.kb && document.activeElement === b && !b.hasAttribute("data-kb")) { b.setAttribute("data-kb", "1"); tip(true); } }, true); // Tab landed here and no focus event said so
  on(document, "focusout", (e: FocusEvent) => { const b = home(e.target); if (b) { b.removeAttribute("data-kb"); if (!M.hover) tip(false); } });
  on(document, "contextmenu", (e: MouseEvent) => {
    if (!home(e.target)) return;
    e.preventDefault(); e.stopPropagation(); tip(false);
    host.onContext?.(Math.max(8, e.clientX), Math.max(8, e.clientY));
  }, true);

  return {
    fit,
    stat: () => ({ error: lastError, frames: M.frames, asleep: !M.raf, dots: DOTS.length, running: M.running, wall: M.over, tip: M.tip }),
    destroy() {
      mo.disconnect();
      if (ro) ro.disconnect();
      cancelAnimationFrame(M.raf);
      for (const o of off) o();
      mark.remove();
    },
  };
}
