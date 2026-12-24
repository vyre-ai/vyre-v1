// Loading the code of a page: when it does not arrive (the line is down, Vyre is just being updated), it is asked for again until it does.
import type { Clock } from "./clock.ts";
import type { Registry, ResolvedSurface } from "./registry.ts";

export const LOAD_AGAIN_MS = 4000;
export const LOAD_LINE = "This page could not load yet. Vyre keeps trying.";

/** The middle of the window, clear of its title and never in the way of its buttons. */
export const LOAD_PLACE = { position: "absolute", inset: "0", display: "grid", placeItems: "center", margin: "0", padding: "24px", textAlign: "center", color: "var(--ink-2)", pointerEvents: "none" } as const;

/** Writes the line into a window; the returned function takes it out again. */
export function showLoadLine(el: HTMLElement): () => void {
  const p = el.ownerDocument.createElement("p");
  p.setAttribute("role", "alert");
  p.textContent = LOAD_LINE;
  Object.assign(p.style, LOAD_PLACE);
  el.append(p);
  return () => p.remove();
}

/** Calls `got` once the page is here, and `waiting` once if it has to be asked for again. The answer stops it. */
export function keepLoading(registry: Registry, name: string, later: Clock["later"], got: (r: ResolvedSurface) => void, waiting: () => void): () => void {
  let done = false;
  let told = false;
  let cancel = (): void => undefined;
  const ask = (): void => {
    registry.resolve(name).then(
      (r) => {
        if (!done) got(r);
      },
      () => {
        if (done) return;
        cancel = later(LOAD_AGAIN_MS, ask);
        if (!told) waiting();
        told = true;
      },
    );
  };
  ask();
  return () => {
    done = true;
    cancel();
  };
}
