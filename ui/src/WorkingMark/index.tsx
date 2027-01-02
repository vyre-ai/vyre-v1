// ui/WorkingMark: the Vyre mark as the sign that an agent is working. The dotted V with its lilac tip (lib/vyre-mark.ts), at about 16 px, moved only by real work:
//   thinking  the tip breathes slowly (2.4 s)                        writing   a soft light travels down and up the V (1.8 s)
//   a step    the dot dips along the right arm toward the V's point and rises back once (700 ms) when `step` changes. It is a Web Animation on the one dot group that never remounts, so a nod neither restarts
//             the breathing nor fires an animationstart, and a caller that changes `step` often gets a nod per change: it is the caller's job to pass a calm one (the live line changes it at most every 4 s)
//   done      the dot settles into place and the mark fades away      still    the mark at rest (a finished reply's row)
// CSS and SVG only: no animation loop and no re-render per frame. The ink is currentColor, so both themes work. Reduced motion: the mark is still. The rules go in through the sheet (injectCss), so the
// packaged app's style nonce does not drop them. Native has no svg here: a plain dot.
import { createElement, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { Platform, View } from "react-native";
import { injectCss } from "../theme/css.ts";
import { MARK_DOTS, MARK_TIP } from "../../../lib/vyre-mark.ts";

export type WorkingMarkState = "thinking" | "writing" | "done" | "still";
export interface WorkingMarkProps {
  state: WorkingMarkState;
  /** Changes with each real step (a call starting, a result arriving): each change is one nod of the dot. Empty or absent: none. */
  step?: string;
  size?: number;
  testID?: string;
}

const DOT = `var(--vyre-tip, ${MARK_TIP})`;

export const WORKING_MARK_CSS = [
  ".vyre-wm .vyre-wm-dot{transform-box:fill-box;transform-origin:center}",
  "@keyframes vyre-wm-breathe{0%,100%{transform:scale(.82);opacity:.75}50%{transform:scale(1);opacity:1}}",
  "@keyframes vyre-wm-light{0%,60%,100%{opacity:0}30%{opacity:1}}",
  "@keyframes vyre-wm-settle{0%{transform:scale(1.25)}60%{transform:scale(.92)}100%{transform:scale(1)}}",
  "@keyframes vyre-wm-out{to{opacity:0}}",
  ".vyre-wm-thinking .vyre-wm-dot,.vyre-wm-writing .vyre-wm-dot{animation:vyre-wm-breathe 2.4s ease-in-out infinite}",
  ".vyre-wm-light{opacity:0;animation:vyre-wm-light 1.8s ease-in-out infinite}",
  ".vyre-wm-done .vyre-wm-dot{animation:vyre-wm-settle 500ms ease-out 1 both}",
  ".vyre-wm-done{animation:vyre-wm-out 600ms ease-in 500ms 1 forwards}",
  "@media (prefers-reduced-motion:reduce){.vyre-wm *{animation:none!important}.vyre-wm{animation:none!important}.vyre-wm .vyre-wm-light{display:none}}",
].join("\n");

/** The nod: the dot dips along the right arm toward the V's point and rises back. */
export const NOD_FRAMES = [
  { transform: "translate(0px,0px)" },
  { transform: "translate(-4.1px,6.9px)", offset: 0.45 },
  { transform: "translate(0px,0px)" },
];
export const NOD_MS = 700;

export function WorkingMark({ state, step, size = 16, testID }: WorkingMarkProps): ReactElement {
  const dot = useRef<{ animate?: (f: unknown, o: unknown) => unknown } | null>(null);
  const seen = useRef(step);
  useEffect(() => {
    if (seen.current === step) return;
    seen.current = step;
    if (!step || Platform.OS !== "web") return;
    const reduced =
      (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches === true;
    if (!reduced) dot.current?.animate?.(NOD_FRAMES, { duration: NOD_MS, easing: "ease-in-out" });
  }, [step]);
  if (Platform.OS !== "web")
    return (
      <View
        testID={testID}
        style={{ width: size / 2.2, height: size / 2.2, borderRadius: size, backgroundColor: DOT, margin: size / 4.4 }}
      />
    );
  injectCss(
    (globalThis as { document?: Parameters<typeof injectCss>[0] }).document,
    "vyre-ui-working-mark",
    WORKING_MARK_CSS,
  );
  const dots = (tip: number, fill: string, light?: boolean) =>
    MARK_DOTS.filter((d) => d[3] === tip).map(([x, y, r]) =>
      createElement("circle", {
        key: `${x} ${y}`,
        cx: x,
        cy: y,
        r,
        fill,
        // the light travels down the V: each dot lights a little after the one above it
        ...(light ? { className: "vyre-wm-light", style: { animationDelay: `${Math.round(y * 30)}ms` } } : {}),
      }),
    );
  const kids = [
    createElement("g", { key: "v" }, dots(0, "currentColor")),
    ...(state === "writing" ? [createElement("g", { key: "light" }, dots(0, "var(--accent)", true))] : []),
    // one group for the life of the mark: the nod is animated on it, the breathing on the circle inside, so neither restarts the other
    createElement(
      "g",
      { key: "dot", ref: dot, className: "vyre-wm-nod" },
      createElement("g", { className: "vyre-wm-dot" }, dots(1, DOT)),
    ),
  ];
  return createElement(
    "svg",
    {
      className: `vyre-wm vyre-wm-${state}`,
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      "aria-hidden": true,
      "data-testid": testID,
      "data-state": state,
      style: { flexShrink: 0, overflow: "visible" },
    },
    ...kids,
  );
}
