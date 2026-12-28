// The keyboard in Files: Escape goes up one folder, the arrows move between what can be opened.

/** `up` goes back one step and says whether there was one to go back to. */
export function keys(el: HTMLElement, signal: AbortSignal, up: () => boolean): void {
  el.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        if (up()) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (!e.key.startsWith("Arrow") || (e.target as HTMLElement).closest(".fdb")) return;
      const items = [...el.querySelectorAll<HTMLElement>("[data-a=open]")];
      const at = items.indexOf((e.target as HTMLElement).closest<HTMLElement>("[data-a=open]") as HTMLElement);
      if (at < 0) return;
      e.preventDefault();
      const box = items[at]!.getBoundingClientRect();
      const above = e.key === "ArrowUp";
      const next =
        e.key === "ArrowLeft" || e.key === "ArrowRight"
          ? items[at + (e.key === "ArrowRight" ? 1 : -1)]
          : items
              .map((x) => ({ x, r: x.getBoundingClientRect() }))
              .filter(({ r }) => (above ? box.top - r.top : r.top - box.top) > 8)
              .sort((a, b) => Math.abs(a.r.top - box.top) * 4 + Math.abs(a.r.left - box.left) - Math.abs(b.r.top - box.top) * 4 - Math.abs(b.r.left - box.left))[0]?.x;
      next?.focus();
    },
    { signal },
  );
}
