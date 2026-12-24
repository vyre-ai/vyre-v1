// Dragging a number to another place on the map. The press that ends a drag is not also a press on the number.

export interface Drag {
  /** True while a number is being dragged: the page is not redrawn under the finger. */
  active(): boolean;
  stop(): void;
}

export function drag(el: HTMLElement, over: (key: string, x: number, y: number) => void, done: (key: string, x: number, y: number) => void, cancelled: () => void): Drag {
  let node: HTMLElement | null = null;
  let start = { x: 0, y: 0 };
  let at: { x: number; y: number } | null = null;
  let dragged = false;

  const down = (e: PointerEvent): void => {
    const n = (e.target as HTMLElement).closest<HTMLElement>(".db-nd");
    dragged = false;
    // on a narrow screen the numbers are a list, and there is nowhere to drag to
    if (!n || e.button !== 0 || getComputedStyle(n).position !== "absolute") return;
    node = n;
    at = null;
    start = { x: e.clientX, y: e.clientY };
  };
  const moved = (e: PointerEvent): void => {
    if (!node) return;
    if (!at && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
    // an update may have redrawn the page between the press and the first movement
    const key = node.dataset["v"] ?? "";
    if (!node.isConnected) node = el.querySelector<HTMLElement>(`.db-nd[data-v="${CSS.escape(key)}"]`);
    const map = node?.parentElement;
    if (!node || !map) return;
    const box = map.getBoundingClientRect();
    at = { x: ((e.clientX - box.left) / box.width) * 100, y: ((e.clientY - box.top) / box.height) * 100 };
    node.classList.add("dr");
    const x = Math.min(94, Math.max(6, at.x));
    const y = Math.min(92, Math.max(8, at.y));
    node.style.setProperty("--x", String(x));
    node.style.setProperty("--y", String(y));
    over(key, x, y);
  };
  const up = (): void => {
    const n = node;
    const to = at;
    node = null;
    at = null;
    if (!n || !to) return;
    dragged = true;
    n.classList.remove("dr");
    done(n.dataset["v"] ?? "", to.x, to.y);
  };
  const cancel = (): void => {
    if (!node) return;
    node = null;
    at = null;
    cancelled();
  };
  const escape = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !at) return;
    e.stopPropagation();
    // the button is still down, so the press that follows is not a press on the number
    dragged = true;
    node?.classList.remove("dr");
    cancel();
  };
  const click = (e: Event): void => {
    if (!dragged) return;
    dragged = false;
    e.stopImmediatePropagation();
  };
  el.addEventListener("pointerdown", down);
  window.addEventListener("pointermove", moved);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", escape, true);
  el.addEventListener("click", click, true);
  return { active: () => at !== null, stop: () => {
    el.removeEventListener("pointerdown", down);
    window.removeEventListener("pointermove", moved);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", escape, true);
    el.removeEventListener("click", click, true);
  } };
}
