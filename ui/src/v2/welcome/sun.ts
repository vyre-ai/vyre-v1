// The sign for light and dark. The new colours open as a circle from the place that was pressed; with less motion they are just there.
type Theme = "light" | "dark";

const RAYS = [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d="M12 1.800v2.200" transform="rotate(${a} 12 12)"/>`).join("");
export const SUN = `<svg viewBox="0 0 24 24" aria-hidden="true"><mask id="wi-sun"><rect width="24" height="24" fill="#fff"/><circle class="bite" cx="24" cy="4" r="7" fill="#000"/></mask><circle class="core" cx="12" cy="12" r="5" fill="currentColor" mask="url(#wi-sun)"/><g class="rays" stroke="currentColor" stroke-width="2" stroke-linecap="round">${RAYS}</g></svg>`; // standard-ok: black and white are the cut-out of the moon, never seen

export function turn(from: HTMLElement, still: boolean, change: () => void): void {
  const doc = from.ownerDocument, win = doc.defaultView;
  if (still || !win || typeof doc.startViewTransition !== "function") return change();
  const b = from.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  const far = Math.hypot(Math.max(x, win.innerWidth - x), Math.max(y, win.innerHeight - y));
  const t = doc.startViewTransition(change);
  t.ready.then(
    () => {
      // the browser's own cross-fade is held still, so only the circle is seen
      for (const side of ["old", "new"]) doc.documentElement.animate({ opacity: [1, 1], mixBlendMode: ["normal", "normal"] }, { duration: 520, pseudoElement: `::view-transition-${side}(root)` });
      doc.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 520, easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" });
    },
    () => undefined, // the page was hidden or pressed again: the colours changed, only the circle is missing
  );
}

export const other = (t: Theme): Theme => (t === "dark" ? "light" : "dark");
