// A screenshot that fits the size limit for a picture kept in Files. Chrome answers a heavy page with a PNG of a megabyte or more; Files refuses a direct write over its limit with `validation.too_large`
// (modules/files/handlers/tree.ts MAX_INLINE, 256 KB), and the agent was left with no picture (13 Nov 2026). fitPng makes the picture fit and says what it did, so a page always comes back usable:
//   - the target size is worked out once from the picture's bytes and pixels (area), and the picture is scaled once; a second and third pass only correct a poor guess;
//   - a very tall page is returned as its top part (TALL_PX), with the part it shows said, never refused;
//   - fromPx asks for the next part of the page, so the whole tall page can be read part by part;
//   - the work runs in a worker thread (fitPngOffLoop), so a long page does not stop the server's other calls.
// The codec is lib/png.ts, shared with modules/previews; a PNG it cannot read is left as it is.
import { Worker } from "node:worker_threads";
import { decodePng, encodePng, scaleRaster } from "../../lib/png.ts";
import type { Raster } from "../../lib/png.ts";

/** The size limit for a picture kept in Files: Files' own MAX_INLINE (modules/files/handlers/tree.ts), less room for the base64 and the file's own record. */
export const SHOT_LIMIT_BYTES = 256 * 1024;
/** A page taller than this many page pixels is returned as its top part. */
export const TALL_PX = 4096;
/** Passes after the first guess; each is a full scale and encode, so few. */
const CORRECTIONS = 2;
const MIN_WIDTH = 64;
/** A worker that has not answered by now is stopped and the picture is refused with words (a runaway, not a normal page). */
const WORKER_MS = 20_000;

export interface Fitted {
  /** The picture as base64, at most `limit` bytes as PNG. */
  base64: string;
  /** The picture's own size. */
  width: number;
  height: number;
  /** The page's size in page pixels, as the browser measured it (what chrome_click's x and y are in). */
  pageWidth: number;
  pageHeight: number;
  /** Picture pixels per page pixel; 1 when the picture is the page as it is. */
  scale: number;
  /** Present when only the top of a very tall page is shown: the page pixels shown in this picture. */
  topPx?: number;
  /** Present when this picture starts below the top of the page (fromPx): the page pixel it starts at. */
  fromPx?: number;
}

export interface FitSize {
  width: number;
  height: number;
  /** The whole page's size when the browser reported it, else `width` and `height`. */
  pageWidth?: number;
  pageHeight?: number;
  /** The page pixel this picture starts at (a later part of a tall page). */
  fromPx?: number;
}

export type Fit = { ok: true; shot: Fitted } | { ok: false; why: string };

const kb = (n: number): string => `${Math.round(n / 1024)} KB`;
const pageStart = (fromPx: number | undefined): number =>
  Math.max(0, Math.round(typeof fromPx === "number" && Number.isFinite(fromPx) ? fromPx : 0));

/**
 * The picture as it is when it fits `limit` bytes and is not a tall page's part; else its top part (when very tall) scaled down until it does. `size` is the page's size as the browser said it
 * (the picture of a full page is the page), and `pageWidth`/`pageHeight` are the whole page when the picture is only a part of it.
 * A picture this cannot read, or cannot make small enough, is `ok: false` with the words to give the agent.
 */
export function fitPng(base64: string, size: FitSize, limit: number = SHOT_LIMIT_BYTES): Fit {
  const bytes = Buffer.from(base64, "base64");
  const knownPageWidth = typeof size.pageWidth === "number" && size.pageWidth > 0 ? size.pageWidth : size.width;
  const knownPageHeight = typeof size.pageHeight === "number" && size.pageHeight > 0 ? size.pageHeight : size.height;
  const knownStart =
    knownPageHeight > 0
      ? Math.min(pageStart(size.fromPx), Math.max(0, knownPageHeight - 1))
      : pageStart(size.fromPx);
  if (size.width > 0 && size.height > 0 && knownPageHeight > 0) {
    const available = Math.max(1, knownPageHeight - knownStart);
    const shownPageRows = Math.max(1, Math.min(Math.min(size.height, available), TALL_PX));
    const partial = knownStart > 0 || knownStart + shownPageRows < knownPageHeight;
    if (bytes.length <= limit && shownPageRows === size.height)
      return {
        ok: true,
        shot: {
          base64,
          width: size.width,
          height: size.height,
          pageWidth: knownPageWidth,
          pageHeight: knownPageHeight,
          scale: 1,
          ...(knownStart > 0 ? { fromPx: knownStart } : {}),
          ...(partial ? { topPx: shownPageRows } : {}),
        },
      };
  }
  if (bytes.length <= limit && !(size.width > 0 && size.height > 0))
    return {
      ok: true,
      shot: {
        base64,
        width: size.width,
        height: size.height,
        pageWidth: knownPageWidth,
        pageHeight: knownPageHeight,
        scale: 1,
        ...(knownStart > 0 ? { fromPx: knownStart } : {}),
      },
    };
  const limitWords = `the ${kb(limit)} limit for a picture kept in Files`;
  const decoded = decodePng(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  if (!decoded)
    return {
      ok: false,
      why: `The picture is ${kb(bytes.length)}, over ${limitWords}, and it is not one that can be made smaller here. Ask for a smaller part of the page (a ref), or without fullPage.`,
    };
  const pageWidth = knownPageWidth > 0 ? knownPageWidth : decoded.width;
  const pageHeight = knownPageHeight > 0 ? knownPageHeight : decoded.height;
  const startPx = Math.min(pageStart(size.fromPx), Math.max(0, pageHeight - 1));
  const available = Math.max(1, pageHeight - startPx);
  const sourceHeight = size.height > 0 ? Math.min(size.height, available) : available;
  const shownPageRows = Math.max(1, Math.min(sourceHeight, TALL_PX));
  const ratio = decoded.height / sourceHeight;
  const shownRows = Math.min(decoded.height, Math.max(1, Math.round(shownPageRows * ratio)));
  // a very tall page: its part, cut from the rows (the picture is that part at its own scale, so a row of it is a row of the page)
  const first: Raster =
    shownRows < decoded.height
      ? { width: decoded.width, height: shownRows, data: decoded.data.subarray(0, decoded.width * shownRows * 4) }
      : decoded;
  // size follows the pixels: aim a little under the limit from the share of the bytes the shown rows hold, once
  const share = bytes.length * (first.height / decoded.height);
  let width =
    bytes.length <= limit
      ? first.width
      : Math.min(first.width, Math.max(MIN_WIDTH, Math.floor(first.width * Math.sqrt((limit * 0.7) / share))));
  const partial = startPx > 0 || startPx + shownPageRows < pageHeight;
  for (let pass = 0; pass <= CORRECTIONS; pass++) {
    const r = width >= first.width ? first : scaleRaster(first, width);
    const out = encodePng(r);
    if (out.length <= limit) {
      const scale = r.width / pageWidth;
      return {
        ok: true,
        shot: {
          base64: Buffer.from(out).toString("base64"),
          width: r.width,
          height: r.height,
          pageWidth,
          pageHeight,
          scale: Math.round(scale * 1000) / 1000,
          ...(startPx > 0 ? { fromPx: startPx } : {}),
          ...(partial ? { topPx: shownPageRows } : {}),
        },
      };
    }
    if (width <= MIN_WIDTH) break;
    // a poor guess: the next size follows how far over this one was
    width = Math.max(MIN_WIDTH, Math.floor(width * Math.sqrt((limit * 0.7) / out.length)));
  }
  return {
    ok: false,
    why: `The picture (${pageWidth} x ${pageHeight}) stays over ${limitWords} even when scaled very small. Ask for a smaller part of the page (a ref).`,
  };
}

/** fitPng in a worker thread: the picture is decoded, scaled and encoded off the server's event loop. A picture already within the limit and not a tall page's part never starts one. */
export function fitPngOffLoop(
  base64: string,
  size: FitSize,
  limit: number = SHOT_LIMIT_BYTES,
): Promise<Fit> {
  const pageHeight = typeof size.pageHeight === "number" && size.pageHeight > 0 ? size.pageHeight : size.height;
  const startPx = pageHeight > 0 ? Math.min(pageStart(size.fromPx), pageHeight - 1) : pageStart(size.fromPx);
  const shown = Math.max(1, Math.min(Math.max(1, size.height), Math.max(1, pageHeight - startPx)));
  const tall = shown > TALL_PX || pageHeight - startPx > TALL_PX;
  if (Buffer.byteLength(base64, "base64") <= limit && !tall) return Promise.resolve(fitPng(base64, size, limit));
  return new Promise<Fit>((resolve) => {
    let done = false;
    const finish = (f: Fit): void => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        void worker?.terminate();
        resolve(f);
      }
    };
    let worker: Worker | null = null;
    const timer = setTimeout(
      () =>
        finish({
          ok: false,
          why: "The picture took too long to make smaller. Ask for a smaller part of the page (a ref).",
        }),
      WORKER_MS,
    );
    try {
      worker = new Worker(new URL("./png-fit-worker.ts", import.meta.url), { workerData: { base64, size, limit } });
      worker.once("message", (f: Fit) => finish(f));
      worker.once("error", () => finish(fitPng(base64, size, limit)));
    } catch {
      finish(fitPng(base64, size, limit));
    }
  });
}

/** What the agent is told about a picture that is not the page as it is: the rule for turning a point on it into a click. */
export function scaledNote(s: Fitted): string {
  if (s.scale === 1 && s.topPx === undefined) return "";
  const parts: string[] = [];
  parts.push(`The picture is ${s.width} x ${s.height} and the page is ${s.pageWidth} x ${s.pageHeight}.`);
  if (s.topPx !== undefined) {
    const start = s.fromPx ?? 0;
    const end = start + s.topPx;
    if (start === 0) {
      const next = end < s.pageHeight ? ` Call chrome_screenshot with fullPage: true and fromPx: ${end} for the next part.` : "";
      parts.push(`It shows only the top ${s.topPx} px of the page; use a ref or scroll for the rest.${next}`);
    } else {
      const next = end < s.pageHeight ? ` Call chrome_screenshot with fullPage: true and fromPx: ${end} for the next part.` : " That is the end of the page.";
      parts.push(`It shows page pixels ${start} to ${end} of the ${s.pageHeight} px page.${next}`);
    }
  }
  const offset = s.fromPx !== undefined && s.fromPx > 0 ? ` Its page y adds ${s.fromPx}.` : "";
  parts.push(
    `Click coordinates are in page pixels: a point on this picture is multiplied by ${Math.round((1 / s.scale) * 1000) / 1000} (1 / scale ${s.scale}).${offset}`,
  );
  return parts.join(" ");
}
