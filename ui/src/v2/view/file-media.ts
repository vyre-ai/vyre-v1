// What happens after the markup is drawn: the sandboxed frame of an HTML file, image zoom, and playback of a recording (split from file.ts).
import { mmss } from "./dom.ts";
import { IMG_FALLBACK } from "./file-types.ts";
import type { FileScope } from "./file-types.ts";

/** What files.read gives for a file, as bytes. */
export type Bytes = () => Promise<{ base64?: string; mime?: string } | null>;

// an img never runs script, so an SVG may be drawn too
const DRAWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

export const stopTimer = (k: FileScope): void => {
  if (k.timer !== null) cancelAnimationFrame(k.timer);
  k.timer = null;
};

/* image zoom: wheel, pinch, drag. Direct style updates, no redraw. */
export function bindImage(k: FileScope, bytes: Bytes, failed: () => void): void {
  const R = k.root;
  const S = k.s;
  const F = k.f;
  if (!R || !S || !F) return;
  const im = R.querySelector<HTMLElement>("[data-im]");
  const wrap = R.querySelector<HTMLElement>("[data-imw]");
  const pic = R.querySelector<HTMLElement>("[data-pic]");
  if (!im || !wrap || !pic) return;
  const IMG = F.image ?? { ...IMG_FALLBACK, src: "", crop: undefined };
  const img = document.createElement("img");
  img.alt = F.name;
  img.draggable = false;
  img.style.cssText = "display:block;position:absolute;left:0;top:0;max-width:none";
  // Only a picture that carries its own bytes is drawn: a Space address on an img would answer 401. So one that is only an address is read through files.read first.
  const own = /^(data:image\/(png|jpeg|webp|gif);base64,|data:image\/svg\+xml[;,]|blob:)/.test(IMG.src);
  const wide = (): number => IMG.w || IMG_FALLBACK.w;
  const high = (): number => IMG.h || IMG_FALLBACK.h;
  pic.style.cssText += ";position:relative;overflow:hidden";
  pic.replaceChildren(img);
  const nat = (): number => (S.cropped && IMG.crop ? IMG.crop.h : high());
  const base = (): number => {
    const r = im.getBoundingClientRect();
    return Math.min(r.width / wide(), r.height / nat());
  };
  const paint = (): void => {
    const fit = base();
    wrap.style.width = wide() * fit + "px";
    wrap.style.height = nat() * fit + "px";
    wrap.style.transform = `translate(${S.px}px,${S.py}px) scale(${S.zoom})`;
    img.style.width = wide() * fit + "px";
    img.style.height = high() * fit + "px";
    img.style.top = S.cropped && IMG.crop ? -IMG.crop.y * fit + "px" : "0";
    const zp = R.querySelector("[data-zp]");
    if (zp) zp.textContent = String(Math.round(fit * S.zoom * 100));
  };
  paint();
  k.paintImg = paint;
  // the size is the picture's own, so it is said only once the picture is here
  img.addEventListener("load", () => {
    if (IMG.w || !img.naturalWidth) return;
    IMG.w = img.naturalWidth;
    IMG.h = img.naturalHeight;
    const full = R.querySelector("[data-full]");
    if (full) full.textContent = `Full size is ${IMG.w} by ${IMG.h}.`;
    R.querySelector<HTMLElement>("[data-zl]")?.removeAttribute("hidden");
    paint();
  });
  img.addEventListener("error", () => {
    if (pic.contains(img)) failed();
  });
  if (own) img.src = IMG.src;
  else
    void bytes()
      .catch(() => null) // standard-ok: said on the page by failed()
      .then((got) => {
        if (!pic.contains(img)) return;
        if (typeof got?.base64 !== "string" || !DRAWN.has(got.mime ?? "")) return failed();
        IMG.src = `data:${got.mime};base64,${got.base64}`;
        img.src = IMG.src;
      });
  const zoomAt = (nz0: number, cx: number, cy: number): void => {
    const nz = Math.max(0.25, Math.min(8, nz0));
    const k = nz / S.zoom;
    S.px = cx - (cx - S.px) * k;
    S.py = cy - (cy - S.py) * k;
    S.zoom = nz;
    S.fitMode = Math.abs(nz - 1) < 0.001;
    if (S.fitMode) {
      S.px = 0;
      S.py = 0;
    }
    paint();
  };
  const rel = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = im.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
  };
  im.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const [x, y] = rel(e);
      zoomAt(S.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), x, y);
    },
    { passive: false, signal: k.ac.signal },
  );
  const pts = new Map<number, [number, number]>();
  let last = 0;
  im.addEventListener("pointerdown", (e) => {
    if (e.isTrusted) im.setPointerCapture(e.pointerId); // a synthetic pointer has nothing to capture
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    last = 0;
  }, { signal: k.ac.signal });
  im.addEventListener(
    "pointermove",
    (e) => {
      const o = pts.get(e.pointerId);
      if (!o) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()] as [[number, number], [number, number]];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (last) {
          const r = im.getBoundingClientRect();
          zoomAt((S.zoom * d) / last, (a[0] + b[0]) / 2 - r.left - r.width / 2, (a[1] + b[1]) / 2 - r.top - r.height / 2);
        }
        last = d;
      } else if (pts.size === 1) {
        S.px += e.clientX - o[0];
        S.py += e.clientY - o[1];
        S.fitMode = false;
        paint();
      }
    },
    { signal: k.ac.signal },
  );
  const up = (e: PointerEvent): void => {
    pts.delete(e.pointerId);
    last = 0;
  };
  im.addEventListener("pointerup", up, { signal: k.ac.signal });
  im.addEventListener("pointercancel", up, { signal: k.ac.signal });
  im.addEventListener(
    "dblclick",
    (e) => {
      const [x, y] = rel(e);
      if (S.zoom > 1.2) zoomAt(1, 0, 0);
      else zoomAt(2, x, y);
    },
    { signal: k.ac.signal },
  );
  k.ro?.disconnect();
  if (typeof ResizeObserver === "function") {
    k.ro = new ResizeObserver(paint);
    k.ro.observe(im);
  }
}

/* playback: targeted updates, no redraw */
export const total = (k: FileScope): number => k.f?.media?.len ?? 0;
export const lineAtT = (k: FileScope): number => {
  let at = 0;
  (k.f?.media?.lines ?? []).forEach((l, i) => {
    if (k.s && k.s.t >= l[0]) at = i;
  });
  return at;
};
export const paintPlay = (k: FileScope): void => {
  if (!k.root || !k.s) return;
  const tm = k.root.querySelector("[data-tm]");
  if (tm) tm.textContent = mmss(k.s.t);
  const trf = k.root.querySelector<HTMLElement>("[data-trf]");
  if (trf) trf.style.width = ((k.s.t / total(k)) * 100).toFixed(2) + "%";
  const bs = k.root.querySelectorAll(".bar");
  bs.forEach((b, i) => b.classList.toggle("pl", i / bs.length <= (k.s?.t ?? 0) / total(k)));
  const at = lineAtT(k);
  k.root.querySelectorAll<HTMLElement>(".tl").forEach((l) => {
    const now = Number(l.dataset["i"]) === at;
    l.classList.toggle("act", now);
    if (now) l.setAttribute("aria-current", "true");
    else l.removeAttribute("aria-current");
  });
  const pl = k.root.querySelector('[data-a="play"]');
  if (pl) pl.textContent = k.s.playing ? "Pause" : "Play";
};
export const startTimer = (k: FileScope): void => {
  stopTimer(k);
  // One second of playback per second of frame time. The frame callback gives its own time, so the surface reads no clock.
  let last = -1;
  let acc = 0;
  const frame = (ts: number): void => {
    if (!k.s || !k.root || !k.root.isConnected) {
      stopTimer(k);
      return;
    }
    if (last >= 0) acc += ts - last;
    last = ts;
    let moved = false;
    while (acc >= 1000) {
      acc -= 1000;
      k.s.t += 1;
      moved = true;
      if (k.s.t >= total(k)) {
        k.s.t = total(k);
        k.s.playing = false;
        stopTimer(k);
        paintPlay(k);
        return;
      }
    }
    if (moved) paintPlay(k);
    k.timer = requestAnimationFrame(frame);
  };
  k.timer = requestAnimationFrame(frame);
};

