// The outline a page shows on a first visit, before anything is saved on this device: the places where things will be, never a lone "Opening.". One piece for every screen.

/** `tiles`: things that stand side by side (faces, folders). `rows`: a list. It shows itself only after a moment, so a fast answer never flashes it. */
export const shape = (kind: "tiles" | "rows", many = 4): string =>
  `<div class="v2-shape ${kind}" role="status" aria-label="Loading" aria-busy="true">${"<i></i>".repeat(many)}</div>`;
