// The one iframe page a diagram is drawn in, shared by the chat engine (Blocks.tsx) and v2 (ui/src/v2/md-diagram.ts). No React here.

/** Nothing a diagram SVG (or a model text inside it) names loads from outside: no script, image, stylesheet, font or frame; only its own inline style and data pictures. */
export const DIAGRAM_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/** The frame says which scheme it is in: a light page inside a dark one gets an opaque white canvas from the browser, which hid a dark diagram on white (looked at, 14 Nov). */
export const diagramDoc = (svg: string, dark: boolean): string =>
  `<!doctype html><html style="color-scheme:${dark ? "dark" : "light"}"><head><meta http-equiv="Content-Security-Policy" content="${DIAGRAM_CSP}"></head><body style="margin:0;background:transparent;display:flex;justify-content:center;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif">${svg}</body></html>`;

/** Width over height from the drawing's viewBox, 2 when it names none. */
export const aspectOf = (svg: string): number => {
  const vb = /viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/.exec(svg);
  return vb ? Number(vb[1]) / Number(vb[2]) : 2;
};
