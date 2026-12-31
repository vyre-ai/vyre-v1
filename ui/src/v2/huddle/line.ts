// One line that carries the voice (DESIGN-ONE-LINE-2026-12-26, parts 4 and 5): everybody stands on it, whoever is heard grows, and the line moves under them.
// It draws on a canvas laid over the row of faces. The page may be drawn again at any time, so every frame looks its elements up afresh and the movement is kept here.

/** Who is heard now, and how loud (0 to 1). */
export interface Heard {
  who: string | null;
  level: number;
  /** in ink, not the face's colour: it is the person's own voice moving an agent's line */
  ink?: boolean;
}

/** How far the line stands from its rest at `x`, for a voice under `at`: two waves inside a soft window. */
export function waveY(x: number, at: number, amp: number, t: number, wide: number): number {
  return (amp * Math.exp(-(((x - at) / wide) ** 2)) * (Math.sin(x * 0.05 - t * 7) + 0.55 * Math.sin(x * 0.093 + t * 9.5))) / 1.4;
}

const AMP = 16;

export interface LineOptions {
  /** The row the faces stand in; it holds a canvas and one `[data-k]` child a person, each with a `.ph` face. */
  floor: string;
  /** how much bigger whoever is heard stands */
  grow: number;
  heard(): Heard;
  still: boolean;
}

export function createLine(root: HTMLElement, o: LineOptions): { stop(): void } {
  const view = root.ownerDocument.defaultView!;
  const size = new Map<string, number>(); // id -> scale now
  let amp = 0;
  let px: number | null = null;
  let frame = 0;
  let done = false;

  const draw = (ms: number): void => {
    const floor = root.querySelector<HTMLElement>(o.floor);
    const canvas = floor?.querySelector("canvas");
    const cx = canvas?.getContext("2d");
    if (!floor || !canvas || !cx) return;
    const W = floor.clientWidth;
    const H = floor.clientHeight;
    const d = view.devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * d) || canvas.height !== Math.round(H * d)) {
      canvas.width = Math.round(W * d);
      canvas.height = Math.round(H * d);
    }
    cx.setTransform(d, 0, 0, d, 0, 0);
    cx.clearRect(0, 0, W, H);
    const heard = o.heard();
    const t = o.still ? 0 : ms / 1000;
    const want = heard.who ? AMP * Math.max(0.25, Math.min(1, heard.level)) : 0;
    amp = o.still ? want : amp + (want - amp) * 0.16;

    /* one line a row: a full room wraps, and each row stands on its own */
    const rows = new Map<number, { x: number; k: string }[]>();
    for (const el of Array.from(floor.querySelectorAll<HTMLElement>("[data-k]"))) {
      const face = el.querySelector<HTMLElement>(".ph");
      if (!face || face.parentElement !== el) continue;
      const k = el.dataset["k"] ?? "";
      const y = Math.round(el.offsetTop + face.offsetTop + face.offsetHeight);
      const x = el.offsetLeft + face.offsetLeft + face.offsetWidth / 2;
      (rows.get(y) ?? rows.set(y, []).get(y)!).push({ x, k });
      const to = k === heard.who ? o.grow : 1;
      const now = size.get(k) ?? 1;
      const s = o.still ? to : now + (to - now) * 0.14;
      size.set(k, s);
      face.style.transform = `translateY(${k === heard.who ? (-amp * 0.45).toFixed(1) : 0}px) scale(${s.toFixed(3)})`;
    }

    const style = view.getComputedStyle(floor);
    const rest = style.getPropertyValue("--ink3").trim() || style.color;
    const ink = style.getPropertyValue("--ink").trim() || style.color;
    for (const [y, faces] of rows) {
      const stroke = (colour: string, alpha: number, from: number, to: number, at: number, a: number): void => {
        cx.globalAlpha = alpha;
        cx.strokeStyle = colour;
        cx.lineWidth = 2.5;
        cx.lineCap = "round";
        cx.beginPath();
        for (let x = from; x <= to; x += 3) {
          const yy = y + 2 + waveY(x, at, a, t, 90);
          if (x === from) cx.moveTo(x, yy);
          else cx.lineTo(x, yy);
        }
        cx.stroke();
      };
      const speaker = faces.find((f) => f.k === heard.who);
      stroke(rest, 0.28, 12, W - 12, speaker ? (px ?? speaker.x) : 0, speaker ? amp : 0);
      if (!speaker) continue;
      px = px === null || o.still ? speaker.x : px + (speaker.x - px) * 0.12;
      /* an agent's line takes its face's own colour; a person's is ink */
      const svg = floor.querySelector<SVGElement>(`[data-k="${view.CSS.escape(speaker.k)}"] .ph svg`);
      const own = svg?.style.getPropertyValue("--b0").trim();
      stroke(heard.ink ? ink : own || ink, Math.min(1, amp / 6), Math.max(12, px - 135), Math.min(W - 12, px + 135), px, amp);
    }
    cx.globalAlpha = 1;
  };

  const tick = (ms: number): void => {
    if (done) return;
    draw(ms);
    // asked for less movement: draw() holds the line still, and drawing again follows a change in the room
    frame = view.requestAnimationFrame(tick);
  };
  frame = view.requestAnimationFrame(tick);

  return {
    stop() {
      done = true;
      view.cancelAnimationFrame(frame);
    },
  };
}
