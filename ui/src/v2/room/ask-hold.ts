// Holding an ask bar until it fills is the yes. It counts only from a fresh press, on words that stood still for a moment, held the whole time:
// letting go, leaving the window, or the words changing under the finger starts it over.
import { createWater } from "./ask-water.ts";
import type { Water } from "./ask-water.ts";

/** A bar that just came, or just changed, takes no press for this long. */
const ARM_MS = 600;
/** A frame that comes late (a sleeping tab) never counts for more than this. */
const MOST_FRAME_MS = 100;
/** After the yes went, a second one for the same ask waits. */
const SENT_MS = 3000;
const RIPPLE_MS = 170;

/** Who holds: a finger or mouse, the keyboard, or one press from a screen reader that cannot hold. */
type By = "pointer" | "key" | "press";

export interface HoldDeps {
  now(): number;
  /** Something stands in front of the chat (a menu, a list): Space is not for the bar. */
  busy(): boolean;
  /** Held to the end. */
  yes(id: string): void;
}

/** A place where Space means something of its own: words being written, or another thing that can be pressed. */
const takesSpace = (el: Element): boolean => {
  const box = el.closest<HTMLElement>('textarea, input, [contenteditable="true"]');
  if (box) return box instanceof HTMLTextAreaElement || (box instanceof HTMLInputElement && box.type === "text") ? box.value.length > 0 : box instanceof HTMLInputElement || !!box.textContent;
  return !!el.closest("button, a[href], select, summary, video, audio, [role=button], [role=menuitem], [role=option], [role=switch], [role=checkbox], [role=tab]");
};

export function askHold(root: HTMLElement, d: HoldDeps): { check(): void; stop(): void } {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const off = new AbortController();
  /** The bar in view, what it said, and since when. */
  let seen: { id: string; words: string; since: number } | null = null;
  let held: { by: By; ms: number; need: number; last: number; beat: number; x: number; raf: number } | null = null;
  let sent: { id: string; at: number } | null = null;
  let water: { canvas: HTMLCanvasElement; it: Water } | null = null;
  /** A press of a finger or mouse came before this click: it was not a screen reader's. */
  let pointed = false;

  const bar = (): HTMLElement | null => Array.from(root.querySelectorAll<HTMLElement>(".askbar[data-ms]")).find((b) => b.getClientRects().length > 0) ?? null;
  /** Nothing covers it: a window or a full screen over the chat keeps the bar from being answered blind. */
  const inFront = (el: HTMLElement): boolean => {
    const r = el.getBoundingClientRect();
    return el.contains(doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  };
  const justSent = (id: string): boolean => sent?.id === id && d.now() - sent.at < SENT_MS;

  const waterOf = (el: HTMLElement): Water => {
    if (water?.canvas.parentElement === el) return water.it;
    water?.it.stop();
    const canvas = doc.createElement("canvas");
    canvas.className = "fill";
    canvas.dataset["kept"] = "";
    canvas.setAttribute("aria-hidden", "true");
    el.prepend(canvas);
    const colour = view?.getComputedStyle(el).getPropertyValue("--vk").trim() || "gray";
    water = { canvas, it: createWater(canvas, colour, !!view?.matchMedia("(prefers-reduced-motion: reduce)").matches) };
    return water.it;
  };

  const drop = (): void => {
    if (!held) return;
    const { x, raf } = held;
    cancelAnimationFrame(raf);
    held = null;
    bar()?.classList.remove("holding");
    water?.it.fill(0);
    water?.it.lean(x, 1, 0);
    water?.it.stir(x, -3.2, 7);
  };

  const check = (): void => {
    const el = bar();
    const id = el?.dataset["bar"] ?? "";
    const words = el ? `${el.getAttribute("aria-label")}\n${el.dataset["ms"]}\n${el.dataset["ver"]}` : "";
    if (!el || seen?.id !== id || seen.words !== words) {
      drop();
      seen = el ? { id, words, since: d.now() } : null;
    }
    // a redraw takes off what the drawing does not know
    el?.classList.toggle("holding", !!held);
    el?.classList.toggle("sent", justSent(id));
  };

  const frame = (t: number): void => {
    const el = bar();
    const id = seen?.id;
    if (!held || !el || !id || el.dataset["bar"] !== id || !inFront(el)) return drop();
    held.ms += held.last ? Math.min(MOST_FRAME_MS, t - held.last) : 0;
    held.last = t;
    const p = Math.min(1, held.ms / held.need);
    const w = waterOf(el);
    w.fill(0.08 + 0.92 * p * p * (3 - 2 * p));
    if (t - held.beat > RIPPLE_MS) {
      held.beat = t;
      w.stir(held.x, 1.4 * (1 - p * 0.6), 4);
    }
    if (p < 1) {
      held.raf = requestAnimationFrame(frame);
      return;
    }
    held = null;
    sent = { id, at: d.now() };
    el.classList.remove("holding");
    el.classList.add("sent");
    w.stir(0.5, -2.2, 14);
    d.yes(id);
  };

  const start = (by: By, x: number): void => {
    // the words are looked at again: a bar can change between two drawings
    check();
    const el = bar();
    if (held || !el || !seen || !inFront(el) || justSent(seen.id) || d.now() - seen.since < ARM_MS) return;
    held = { by, ms: 0, need: Number(el.dataset["ms"]), last: 0, beat: 0, x, raf: requestAnimationFrame(frame) };
    el.classList.add("holding");
    waterOf(el).stir(x, 2.6);
  };
  const end = (by: By): void => {
    if (held?.by === by) drop();
  };

  const at = (el: HTMLElement, e: PointerEvent): { x: number; y: number } => {
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: (e.clientY - r.top) / r.height };
  };
  const barOf = (e: Event): HTMLElement | null => {
    const el = (e.target as Element).closest<HTMLElement>(".askbar[data-ms]");
    return el && !(e.target as Element).closest("[data-act]") ? el : null;
  };

  const on = <K extends keyof DocumentEventMap>(to: Document | HTMLElement, name: K, fn: (e: DocumentEventMap[K]) => void, capture = false): void =>
    to.addEventListener(name, fn as EventListener, { signal: off.signal, capture });

  on(root, "pointerdown", (e) => {
    pointed = true;
    const el = barOf(e);
    if (!el || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault(); // the cursor stays in the message box
    const { x, y } = at(el, e);
    start("pointer", x);
    if (held) waterOf(el).lean(x, y, 1);
  });
  on(root, "pointermove", (e) => {
    const el = barOf(e);
    if (!el) return held?.by === "pointer" ? drop() : undefined;
    if (e.pointerType !== "mouse" && !held) return;
    const { x, y } = at(el, e);
    const w = waterOf(el);
    if (held) {
      w.stir(x, Math.min(0.55, Math.abs(x - held.x) * 9), 4);
      held.x = x;
    }
    w.lean(x, y, held ? 1 : 0.34);
  });
  on(root, "pointerout", (e) => {
    const el = barOf(e);
    if (!el || el.contains(e.relatedTarget as Node | null)) return;
    end("pointer");
    if (water?.canvas.parentElement === el) water.it.lean(at(el, e).x, 1, 0);
  });
  on(doc, "pointerup", () => end("pointer"));
  on(doc, "pointercancel", () => end("pointer"));
  on(root, "contextmenu", (e) => {
    if (held) e.preventDefault();
  });

  on(root, "click", (e) => {
    const byPointer = pointed;
    pointed = false;
    if (byPointer || !(e.target as Element).closest("[data-holdkey]")) return;
    if (held) drop();
    else start("press", 0.8);
  });

  // before the message box hears it: an empty box must not take the space
  on(
    doc,
    "keydown",
    (e) => {
      if (e.key === "Escape" && held) {
        drop();
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      const t = e.target instanceof Element ? e.target : null;
      const button = !!t?.closest("[data-holdkey]");
      if (!(e.code === "Space" || (button && e.key === "Enter")) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || e.defaultPrevented) return;
      // only from this chat or from nowhere: another window's box, or a dialog, keeps its own Space
      if (!t || (!root.contains(t) && t !== doc.body) || (!button && (d.busy() || takesSpace(t))) || !bar()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) start("key", 0.8);
    },
    true,
  );
  on(
    doc,
    "keyup",
    (e) => {
      if ((e.code !== "Space" && e.key !== "Enter") || held?.by !== "key") return;
      e.preventDefault(); // a Space let go on a button would press it
      drop();
    },
    true,
  );
  view?.addEventListener("blur", drop, { signal: off.signal });
  on(doc, "visibilitychange", () => {
    if (doc.hidden) drop();
  });

  return {
    check,
    stop() {
      drop();
      off.abort();
      water?.it.stop();
    },
  };
}
