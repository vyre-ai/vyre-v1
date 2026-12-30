// What a window shows while there is nothing to show yet: a small turning ring in the middle of the page, never a blank window. It comes in a moment late, so a quick load does not flash it.
import { createElement, useEffect } from "react";
import type { ReactElement } from "react";
import { LOAD_PLACE } from "../../../../ui/src/v2/keep-loading.ts";

export function Waiting({ theme, cover }: { theme: "light" | "dark"; cover?: boolean }): ReactElement {
  // the ring and its colours are the page's own (tokens.css), which may not be here yet on a first load
  useEffect(() => void import("../../../../ui/src/v2/tokens.css").catch((e: unknown) => globalThis.reportError?.(e)), []);
  return createElement(
    "div",
    {
      className: "v2",
      "data-theme": theme,
      "data-testid": "waiting",
      role: "status",
      "aria-label": "Loading",
      // a cover hides what is being drawn behind it and takes its presses
      style: { position: "absolute", inset: 0, ...(cover ? { background: "var(--floor)", zIndex: 1000 } : { pointerEvents: "none" }) },
    },
    createElement("div", { style: { ...LOAD_PLACE, animation: "v2-shape-in .2s ease .15s both" } }, createElement("i", { className: "spin" })),
  );
}
