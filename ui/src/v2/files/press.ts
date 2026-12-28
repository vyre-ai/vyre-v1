// A finger held on a thing does what a right click does. A phone has no right button, and iOS sends no contextmenu for a held finger.
const HELD_MS = 500;
/** How far a finger may drift and still count as holding still. */
const SLACK = 10;

export function heldPress(o: {
  el: HTMLElement;
  selector: string;
  /** The surface clock (ctx.later). */
  later(ms: number, fn: () => void): () => void;
  fire(tile: HTMLElement, at: { x: number; y: number }): void;
  signal: AbortSignal;
  /** When given, only a press this accepts opens the thing. */
  allow?(target: Element, tile: HTMLElement): boolean;
}): void {
  const { el, signal } = o;
  let stop: (() => void) | undefined;
  let from = { x: 0, y: 0 };
  /** The hold has fired: the click that lifting the finger makes is not a press. */
  let held = false;
  const cancel = (): void => {
    stop?.();
    stop = undefined;
  };
  el.addEventListener(
    "pointerdown",
    (e) => {
      cancel();
      held = false;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const tile = target.closest<HTMLElement>(o.selector);
      if (!tile || (o.allow && !o.allow(target, tile)) || e.pointerType === "mouse") return;
      from = { x: e.clientX, y: e.clientY };
      stop = o.later(HELD_MS, () => {
        stop = undefined;
        held = true;
        o.fire(tile, from);
      });
    },
    { signal },
  );
  el.addEventListener("pointermove", (e) => {
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLACK) cancel();
  }, { signal });
  for (const end of ["pointerup", "pointercancel", "scroll"]) el.addEventListener(end, cancel, { signal, capture: true });
  el.addEventListener(
    "click",
    (e) => {
      if (!held) return;
      held = false;
      if ((e.target as HTMLElement).closest(".mn7")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { signal, capture: true },
  );
  signal.addEventListener("abort", cancel);
}
