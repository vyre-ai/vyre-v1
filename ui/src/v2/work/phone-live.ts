// What a phone needs from the live picture: its own size told to the browser, a finger that scrolls, and the phone's keyboard.

/** A touch screen whose short side is at most this is a phone; a tablet keeps the wide page. */
const PHONE_SIDE = 600;
/** A finger that moved this far is scrolling, not pressing. */
const DRAG = 8;

export interface Size {
  width: number;
  height: number;
}

const within = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(n)));

/** The size the agent's browser should show the page at, for this box; null on anything that is not a phone. */
export function phoneSize(box: Element): Size | null {
  const win = box.ownerDocument.defaultView;
  if (!win?.matchMedia?.("(pointer: coarse)").matches || Math.min(win.innerWidth, win.innerHeight) > PHONE_SIDE) return null;
  const { width, height } = box.getBoundingClientRect();
  if (width <= 0 || height <= 0) return null;
  return { width: within(width, 320, 600), height: within(height, 300, 1200) };
}

/** The size for a computer's panel: the page takes the panel's shape, so it fills it with no bands at the sides. Null on a touch screen. */
export function deskSize(box: Element): (Size & { desk: true; scale?: number }) | null {
  if (box.ownerDocument.defaultView?.matchMedia?.("(pointer: coarse)").matches) return null;
  const { width, height } = box.getBoundingClientRect();
  if (width <= 0 || height <= 0) return null;
  const wide = within(width, 900, 1600);
  const scale = Math.min(2, box.ownerDocument.defaultView?.devicePixelRatio || 1);
  return { width: wide, height: within((wide * height) / width, 400, 1400), desk: true, ...(scale > 1 ? { scale } : {}) };
}

/** The shape for a touch screen that only watches: still the wide page, made tall enough to fill the box, so it is not a thin strip. */
export function tallSize(box: Element): (Size & { desk: true }) | null {
  const { width, height } = box.getBoundingClientRect();
  if (width <= 0 || height <= 0) return null;
  return { width: 900, height: within((900 * height) / width, 400, 1400), desk: true };
}

/** A phone shows its keyboard only for a field: this one is unseen, and its letters are pressed on the page as keys. A password field, so the phone neither corrects nor remembers them. */
export function typingBox(press: (key: string) => void): { el: HTMLInputElement; letters(text: string): void } {
  const el = document.createElement("input");
  el.className = "w-live-keys";
  el.type = "password";
  el.autocomplete = "off";
  el.tabIndex = -1;
  el.setAttribute("aria-label", "Type on the page");
  const letters = (text: string): void => Array.from(text).forEach((c) => press(c === "\n" ? "Enter" : c));
  el.addEventListener("beforeinput", (e) => {
    e.preventDefault();
    if (e.inputType === "deleteContentBackward") press("Backspace");
    else letters(e.data ?? e.dataTransfer?.getData("text") ?? "");
  });
  return { el, letters };
}

/** A finger dragged over the picture: how far it moved since last told, as a scroll (the page goes the other way). */
export function fingerScroll(el: HTMLElement, scroll: (dx: number, dy: number) => void): { dragged(): boolean; off(): void } {
  let at: { id: number; x: number; y: number } | null = null;
  let dragged = false;
  const down = (e: PointerEvent): void => {
    dragged = false;
    if (e.pointerType === "touch" && !(e.target as Element).closest("button,input")) at = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const move = (e: PointerEvent): void => {
    if (!at || e.pointerId !== at.id) return;
    const dx = at.x - e.clientX,
      dy = at.y - e.clientY;
    if (!dragged && Math.hypot(dx, dy) < DRAG) return;
    dragged = true;
    at = { id: at.id, x: e.clientX, y: e.clientY };
    scroll(dx, dy);
  };
  const up = (): void => void (at = null);
  const on = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", up]] as const;
  for (const [name, fn] of on) el.addEventListener(name, fn as EventListener);
  return {
    dragged: () => dragged,
    off: () => on.forEach(([name, fn]) => el.removeEventListener(name, fn as EventListener)),
  };
}
