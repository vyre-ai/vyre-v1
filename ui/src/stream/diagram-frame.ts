// The one iframe page a diagram is drawn in, shared by the chat engine (Blocks.tsx) and v2 (ui/src/v2/md-diagram.ts). No React here.
import type { DiagramTheme } from "./loaders.ts";

/** Nothing a diagram SVG (or a model text inside it) names loads from outside: no script, image, stylesheet, font or frame; only its own inline style and data pictures. */
export const DIAGRAM_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/** One font for measuring a diagram and for showing it: the frame cannot see the app's fonts, and words measured in another one are cut off. */
const DIAGRAM_FONT = "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";

export const mermaidConfig = (theme: DiagramTheme): Record<string, unknown> => ({
  startOnLoad: false,
  securityLevel: "strict",
  theme: theme.dark ? "dark" : "neutral",
  fontFamily: DIAGRAM_FONT,
  // Labels are plain picture text, never a page element in a box of a fixed width: the app's Text size zooms the page the drawing is measured in (settings-look.ts), so such a box came out
  // narrower than its words by that much and cut them (26 Dec). Picture text is not clipped by anything.
  htmlLabels: false,
  flowchart: { htmlLabels: false },
  // the app page puts its own font on every foreignObject (theme/fonts.ts), which would win while measuring and is not there in the frame
  themeCSS: `foreignObject,foreignObject *,text,tspan{font-family:${DIAGRAM_FONT}!important}.edgeLabel rect{opacity:1}`,
  themeVariables: {
    background: "transparent",
    primaryColor: theme.sunk,
    primaryBorderColor: theme.line,
    primaryTextColor: theme.ink,
    lineColor: theme.ink,
    textColor: theme.ink,
    secondaryColor: theme.sunk,
    tertiaryColor: theme.win,
    fontFamily: DIAGRAM_FONT,
    edgeLabelBackground: theme.win, // the words on an arrow stand on the page's colour, so the line does not run through them
  },
});

/** The frame says which scheme it is in: a light page inside a dark one gets an opaque white canvas from the browser, which hid a dark diagram on white (looked at, 14 Nov). */
export const diagramDoc = (svg: string, dark: boolean): string =>
  `<!doctype html><html style="color-scheme:${dark ? "dark" : "light"}"><head><meta http-equiv="Content-Security-Policy" content="${DIAGRAM_CSP}"><style>foreignObject{overflow:visible}</style></head><body style="margin:0;background:transparent;display:flex;justify-content:center;font-family:${DIAGRAM_FONT}">${svg}</body></html>`;

/** Width over height from the drawing's viewBox, 2 when it names none. */
export const aspectOf = (svg: string): number => {
  const vb = /viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/.exec(svg);
  return vb ? Number(vb[1]) / Number(vb[2]) : 2;
};
