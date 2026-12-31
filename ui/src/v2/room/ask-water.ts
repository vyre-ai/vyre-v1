// The liquid that fills an ask bar while it is held. The level is a damped spring that follows the hold; the surface is a row of coupled springs,
// so a press sends a ripple out from the finger, and letting go makes it fall, slosh and come to rest by itself.

const STEP_MS = 16;
const LEVEL = { pull: 0.055, drag: 0.34 };
const LEAN = { pull: 0.045, drag: 0.22 };
const SURFACE = { back: 0.012, drag: 0.045, spread: 0.12 };

export interface Water {
  /** How full it should be, 0 to 1. */
  fill(to: number): void;
  /** Push the surface at `x` (0 to 1 across). */
  stir(x: number, push: number, wide?: number): void;
  /** Where the pointer is, and how strongly it draws the liquid up (0 lets go). */
  lean(x: number, y: number, near: number): void;
  stop(): void;
}

export function createWater(canvas: HTMLCanvasElement, colour: string, calm: boolean): Water {
  const count = Math.max(24, Math.round(canvas.clientWidth / 6));
  const u = new Array<number>(count).fill(0);
  const v = new Array<number>(count).fill(0);
  let level = 0, rise = 0, goal = 0;
  let pull = 0, pullRise = 0, near = 0, px = 0.5, py = 1;
  let raf = 0, last = 0, owed = 0;

  const tick = (): void => {
    if (calm) {
      level = goal;
      return;
    }
    rise += (goal - level) * LEVEL.pull - rise * LEVEL.drag;
    level += rise;
    pullRise += (near - pull) * LEAN.pull - pullRise * LEAN.drag;
    pull += pullRise;
    for (let i = 0; i < count; i++) {
      v[i]! += -SURFACE.back * u[i]! - SURFACE.drag * v[i]!;
      u[i]! += v[i]!;
    }
    const left = new Array<number>(count).fill(0);
    const right = new Array<number>(count).fill(0);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < count; i++) {
        if (i > 0) v[i - 1]! += left[i] = SURFACE.spread * (u[i]! - u[i - 1]!);
        if (i < count - 1) v[i + 1]! += right[i] = SURFACE.spread * (u[i]! - u[i + 1]!);
      }
      for (let i = 0; i < count; i++) {
        if (i > 0) u[i - 1]! += left[i]! * 0.5;
        if (i < count - 1) u[i + 1]! += right[i]! * 0.5;
      }
    }
  };

  const paint = (): void => {
    const w = canvas.clientWidth;
    const high = canvas.clientHeight;
    const dots = canvas.ownerDocument.defaultView?.devicePixelRatio || 1;
    const [cw, ch] = [Math.round(w * dots), Math.round(high * dots)];
    if (canvas.width !== cw || canvas.height !== ch) [canvas.width, canvas.height] = [cw, ch];
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dots, 0, 0, dots, 0, 0);
    g.clearRect(0, 0, w, high);
    if (level < 0.004 && Math.abs(pull) < 0.01) return;
    const full = Math.max(0, Math.min(1, level));
    const base = high + 3 - (high + 8) * full;
    // near the bottom and the top the waves are small, so the bar never looks spilled
    const swing = Math.sin(Math.PI * Math.min(0.98, full)) * 0.8 + 0.2;
    const reach = pull * Math.max(5, Math.min(high * 0.55, base - py * high)) * (1 - full * full * 0.7);
    const x = (i: number): number => (i / (count - 1)) * w;
    const y = (i: number): number => base + Math.max(-9, Math.min(9, u[i]!)) * swing - reach * Math.exp(-(((x(i) - px * w) / 46) ** 2));
    const crest = (): void => {
      g.beginPath();
      g.moveTo(0, y(0));
      for (let i = 1; i < count - 1; i++) g.quadraticCurveTo(x(i), y(i), (x(i) + x(i + 1)) / 2, (y(i) + y(i + 1)) / 2);
      g.lineTo(w, y(count - 1));
    };
    crest();
    g.lineTo(w, high);
    g.lineTo(0, high);
    g.closePath();
    g.fillStyle = colour;
    g.globalAlpha = 0.34;
    g.fill();
    crest();
    g.strokeStyle = colour;
    g.lineWidth = 1.25;
    g.globalAlpha = 0.95 * (1 - Math.max(0, full - 0.85) / 0.15);
    g.stroke();
    g.globalAlpha = 1;
  };

  const moving = (): boolean =>
    !calm && (Math.abs(near - pull) > 0.004 || Math.abs(pullRise) > 0.001 || Math.abs(goal - level) > 0.002 || Math.abs(rise) > 0.0005 || v.some((n) => Math.abs(n) > 0.02) || u.some((n) => Math.abs(n) > 0.15));

  const frame = (t: number): void => {
    raf = 0;
    if (!canvas.isConnected) return;
    owed = Math.min(STEP_MS * 4, owed + (last ? t - last : STEP_MS));
    last = t;
    for (; owed >= STEP_MS; owed -= STEP_MS) tick();
    paint();
    if (moving()) raf = requestAnimationFrame(frame);
    else last = 0;
  };
  const run = (): void => {
    if (!raf) raf = requestAnimationFrame(frame);
  };

  return {
    fill(to) {
      goal = to;
      run();
    },
    stir(x, push, wide = 5) {
      if (calm) return;
      const at = Math.round(x * (count - 1));
      for (let i = -wide; i <= wide; i++) if (v[at + i] !== undefined) v[at + i]! += push * (0.5 + 0.5 * Math.cos((Math.PI * i) / (wide + 1)));
      run();
    },
    lean(x, y, to) {
      if (calm) return;
      [px, py, near] = [x, y, to];
      run();
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
