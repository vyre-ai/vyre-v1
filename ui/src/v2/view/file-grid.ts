// The cells of an Excel or CSV file, changed on its own page: Edit opens the workbook grid in place of the read-only table, Save writes a new version into the same file, Cancel and Undo as for a file of words.
// The grid, its model and the writer are the Files viewer's own (Viewer/rich): only the cells a person changed are written, so styles, formulas and widths stay the file's own.
import { delimiterOf } from "../../../../lib/delimiter.ts";
import type { Grid } from "../../Viewer/rich/grid-model.ts";
import type { XBook } from "../../Viewer/rich/workbook-io.ts";
import { content } from "../files/add.ts";
import { parseCsv } from "../files/google-text.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { FState } from "./file-types.ts";
import type { ViewFile } from "./types.ts";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
type Excel = XBook & { xlsx: { load(b: ArrayBuffer): Promise<unknown>; writeBuffer(): Promise<ArrayBuffer> } };

interface Held {
  grid: Grid;
  /** the file's bytes as opened: every save starts from them, and Undo puts them back */
  bytes: Uint8Array;
  base: number;
  mime: string;
  changed(): boolean;
  write(): Promise<Uint8Array>;
}

/** Cells typed and not saved, by file: going somewhere else and back does not lose them. */
const drafts = new Map<string, Held>();

const bytesOf = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** A buffer of exactly these bytes, which ExcelJS may keep. */
const buffer = (b: Uint8Array): ArrayBuffer => b.slice().buffer;

/** Reads the file into a grid, or says why it is not changed here. */
async function read(ctx: SurfaceCtx, file: ViewFile): Promise<Held | string> {
  const [io, model, vendor] = await Promise.all([import("../../Viewer/rich/workbook-io.ts"), import("../../Viewer/rich/grid-model.ts"), import("../../Viewer/rich/vendor.ts")]);
  const got = (await ctx.data.get("file.bytes", { id: file.id })) as { base64?: string } | null;
  if (got?.base64 === undefined) return "This file could not be read.";
  const bytes = bytesOf(got.base64);
  const base = file.cells!.base;
  if (/\.xlsx$/i.test(file.name)) {
    const [lib, ff] = await Promise.all([vendor.loadExcel(), vendor.loadFflate()]);
    const unsafe = io.editUnsafe(bytes, ff, file.name);
    if (unsafe !== null) return unsafe;
    const load = async (): Promise<Excel> => {
      const wb = new (lib as { Workbook: new () => Excel }).Workbook();
      await wb.xlsx.load(buffer(bytes));
      return wb;
    };
    const grid = new model.Grid(io.readBook(await load()));
    const opened = io.baseline(grid.book);
    return {
      grid,
      bytes,
      base,
      mime: XLSX_MIME,
      changed: () => grid.structure.length > 0 || io.cellWrites(grid, opened).length > 0,
      // a fresh copy of what was opened each time: a save that was refused leaves nothing half applied
      write: async () => {
        const wb = await load();
        io.writeChanges(grid, wb, opened);
        return new Uint8Array(await wb.xlsx.writeBuffer());
      },
    };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return "This file is not plain UTF-8 text, so it is not changed here.";
  }
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const plain = text.slice(bom.length);
  const comma = delimiterOf(file.name, plain);
  const { cols, rows } = parseCsv(plain, comma);
  const grid = new model.Grid(io.bookFromRows([cols, ...rows], "Sheet", { plain: true, header: true }));
  const opened = io.baseline(grid.book);
  return {
    grid,
    bytes,
    base,
    mime: "text/csv",
    changed: () => grid.structure.length > 0 || io.cellWrites(grid, opened).length > 0,
    write: async () => {
      const out = io.sheetCsv(grid, comma);
      return new TextEncoder().encode(bom + (plain.includes("\r\n") ? out.replace(/\n/g, "\r\n") : out));
    },
  };
}

export function bindGrid(
  root: HTMLElement,
  o: { ctx(): SurfaceCtx; file(): ViewFile | null; state(): FState | null; draw(): void; reload(): Promise<void>; peek(): Promise<void>; say(text: string, back?: () => Promise<string>): void },
  signal: AbortSignal,
): { place(): void } {
  const host = document.createElement("div");
  host.className = "xg-h";
  // the grid's keys are its own: the page's shortcuts stay out of the cells
  host.addEventListener("keydown", (e) => e.stopPropagation());
  let mounted: { render(n: unknown): void; unmount(): void } | null = null;
  let shown: Held | null = null;
  let paint = (): void => {};
  let sheet = 0;
  let rev = 0;
  let busy = false;
  signal.addEventListener("abort", () => mounted?.unmount());

  const mount = async (): Promise<void> => {
    if (mounted) return;
    const [{ createElement }, { createRoot }, { GridView }] = await Promise.all([import("react"), import("react-dom/client"), import("../../Viewer/rich/GridView.tsx")]);
    if (mounted || signal.aborted) return;
    const r = createRoot(host);
    mounted = r;
    paint = () => {
      if (!shown) return;
      const grid = shown.grid;
      r.render(
        createElement(GridView, {
          grid,
          rev: rev++,
          sheet,
          onSheet: (i: number) => {
            sheet = i;
            paint();
          },
          edit: true,
          header: shown.mime === "text/csv",
          find: "",
          current: null,
          matches: new Set<string>(),
          onChange: () => paint(),
        }),
      );
    };
    paint();
  };

  /** After every redraw of the page: the grid goes back where the page left room for it. */
  const place = (): void => {
    const at = root.querySelector<HTMLElement>("[data-grid]");
    const file = o.file();
    const held = file && drafts.get(file.id);
    if (!at || !held) return;
    at.append(host);
    if (shown !== held) {
      shown = held;
      sheet = 0;
    }
    void mount().then(() => paint());
  };

  const close = (): void => {
    const s = o.state();
    const file = o.file();
    if (file) drafts.delete(file.id);
    shown = null;
    if (s) s.cells = undefined;
    o.draw();
    root.querySelector<HTMLElement>("[data-a=editask]")?.focus();
  };

  const open = async (): Promise<void> => {
    const file = o.file();
    const s = o.state();
    if (!file?.cells || !s || busy) return;
    busy = true;
    try {
      let held = drafts.get(file.id);
      // nothing changed is nothing to keep: the newest file is opened
      if (!held || !held.changed()) {
        const got = await read(o.ctx(), file);
        if (typeof got === "string") return o.say(got);
        drafts.set(file.id, (held = got));
      }
      if (o.file()?.id !== file.id) return;
      Object.assign(s, { cells: held.base, popen: false, naming: undefined, look: null, vopen: false });
      o.draw();
    } catch {
      o.say("This file could not be opened here.");
    } finally {
      busy = false;
    }
  };

  const send = async (file: ViewFile, bytes: Uint8Array, mime: string, base: number): Promise<void> => {
    const body = await content(o.ctx().data, o.ctx().putBlob, bytes, mime);
    await o.ctx().data.act("file.write", { file: file.id, content: body, base });
  };

  const save = async (over = false): Promise<void> => {
    const file = o.file();
    const s = o.state();
    const held = file && drafts.get(file.id);
    if (!file?.cells || !held || s?.cells === undefined || busy) return;
    // a cell still being typed in is finished first, as Enter would
    host.querySelector(".vwg-ed")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    // they read theirs and chose their own
    if (over) held.base = file.cells.base;
    else if (held.base !== file.cells.base) return o.say("Theirs is below yours. Choose which to keep.");
    s.cells = held.base;
    if (!held.changed()) return close();
    busy = true;
    try {
      await send(file, await held.write(), held.mime, held.base);
    } catch (e) {
      // the grid stays, with their cells
      await o.peek();
      const now = o.file()?.cells;
      if (now && now.base !== held.base) return o.say("Somebody saved this file after you started. Nothing was written. Theirs is below yours.");
      return o.say(e instanceof Error && e.message ? e.message : "That did not work.");
    } finally {
      busy = false;
    }
    drafts.delete(file.id);
    shown = null;
    await o.reload();
    o.say(`Saved ${file.name}.`, async () => {
      try {
        // the old file goes back only onto the version this save made: anything saved since refuses it
        await send(file, held.bytes, held.mime, held.base + 1);
      } catch (e) {
        await o.reload();
        const now = o.file()?.cells;
        if (now && now.base !== held.base + 1) return "Somebody saved this file after you, so nothing was undone. Both are under Version.";
        throw e;
      }
      await o.reload();
      return `${file.name} is as it was.`;
    });
  };

  root.addEventListener(
    "click",
    (e) => {
      if (!o.file()?.cells) return;
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset["a"];
      if (a === "editask") void open();
      else if (a === "editok") void save();
      else if (a === "editmine") void save(true);
      else if (a === "editno") close();
    },
    { signal },
  );
  return { place };
}
