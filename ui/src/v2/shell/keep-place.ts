// A window that is left is taken off the page, and the browser then forgets how far down its lists were. This keeps it, so coming back finds the same place.
const places = new WeakMap<Element, [Element, number, number][]>();

/** Call just before a window is taken off the page. */
export function notePlace(win: Element): void {
  const all = Array.from(win.querySelectorAll("*") as ArrayLike<Element>);
  places.set(win, all.filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e, e.scrollTop, e.scrollLeft]));
}

/** Call once the window is on the page again. It is used once: a later redraw never pulls a reader back. */
export function backToPlace(win: Element): void {
  for (const [e, top, left] of places.get(win) ?? []) {
    e.scrollTop = top;
    e.scrollLeft = left;
  }
  places.delete(win);
}
