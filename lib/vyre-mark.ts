// The Vyre mark as still dots, for every place that cannot run the shell's live one (ui/src/v2/shell/notch-mark.ts): the V in the text colour, its tip in lilac.
// The numbers are what the shell draws on a sharp screen; scripts/vyre-mark.test.ts fails if the two drift apart.

/** One dot: across, down, radius, and 1 when it belongs to the lilac tip. */
export type MarkDot = readonly [x: number, y: number, r: number, tip: number];

/** The box the dots are drawn in. */
export const MARK_BOX = "0 0 24 24";
export const MARK_TIP = "#A690F7"; // standard-ok: a colour of the mark itself, not a theme colour
export const MARK_TIP_DARK = "#B8A4FF"; // standard-ok: a colour of the mark itself, not a theme colour

export const MARK_DOTS: readonly MarkDot[] = [
  [19, 2, 0.75, 1], [21, 2, 0.75, 1], [22.5, 2, 0.5, 1], [2.5, 4, 0.75, 0], [4, 4, 0.75, 0], [17, 4, 0.5, 0],
  [19, 4, 0.75, 1], [21, 4, 0.75, 1], [22.5, 4, 0.75, 1], [2.5, 5.5, 0.75, 0], [4, 5.5, 0.75, 0], [6, 5.5, 0.5, 0],
  [17, 5.5, 0.5, 0], [19, 5.5, 0.75, 1], [21, 5.5, 0.75, 1], [22.5, 5.5, 0.75, 1], [2.5, 7.5, 0.5, 0], [4, 7.5, 0.75, 0],
  [6, 7.5, 0.75, 0], [17, 7.5, 0.75, 0], [19, 7.5, 0.75, 0], [21, 7.5, 0.5, 0], [4, 9.5, 0.75, 0], [6, 9.5, 0.75, 0],
  [8, 9.5, 0.5, 0], [15.5, 9.5, 0.5, 0], [17, 9.5, 0.75, 0], [19, 9.5, 0.75, 0], [4, 11, 0.5, 0], [6, 11, 0.75, 0],
  [8, 11, 0.75, 0], [15.5, 11, 0.75, 0], [17, 11, 0.75, 0], [19, 11, 0.5, 0], [6, 13, 0.75, 0], [8, 13, 0.75, 0],
  [10, 13, 0.5, 0], [13.5, 13, 0.5, 0], [15.5, 13, 0.75, 0], [17, 13, 0.75, 0], [6, 15, 0.5, 0], [8, 15, 0.75, 0],
  [10, 15, 0.75, 0], [13.5, 15, 0.75, 0], [15.5, 15, 0.75, 0], [17, 15, 0.5, 0], [8, 17, 0.75, 0], [10, 17, 0.75, 0],
  [11.5, 17, 0.5, 0], [13.5, 17, 0.75, 0], [15.5, 17, 0.75, 0], [8, 18.5, 0.5, 0], [10, 18.5, 0.75, 0], [11.5, 18.5, 0.75, 0],
  [13.5, 18.5, 0.75, 0], [15.5, 18.5, 0.5, 0], [10, 20.5, 0.75, 0], [11.5, 20.5, 0.75, 0], [13.5, 20.5, 0.75, 0], [11.5, 22.5, 0.5, 0],
];

const circles = (tip: number, fill: string): string =>
  MARK_DOTS.filter((d) => d[3] === tip).map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`).join("");

/** The mark as svg markup for a box of MARK_BOX. A page sets --vyre-tip for its dark theme. */
export const markSvg = (ink = "currentColor", tip = `var(--vyre-tip, ${MARK_TIP})`): string => circles(0, ink) + circles(1, tip);
