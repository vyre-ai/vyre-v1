// A Word or PowerPoint file, changed on its own page: Edit opens the words or the slides in place of the read-only ones, Save writes a new version into the same file, Cancel and Undo as for a file of words.
// The page, the slides, their models and the writers are the Files viewer's own (Viewer/rich): only the parts a person changed are rewritten, so the rest of the file stays the file's own.
import type { DocxModel } from "../../Viewer/rich/docx.ts";
import type { PptxModel } from "../../Viewer/rich/pptx.ts";
import { safeUnzip, wordsOf } from "../../Viewer/rich/limits.ts";
import { content } from "../files/add.ts";
import { pauseOn } from "../upload-early.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { ViewFile } from "./types.ts";
import { why } from "../why.ts";
import { fromBase64 } from "../base64.ts";
import type { SavingPart } from "./file-types.ts";

const MIME = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp", bmp: "image/bmp" };

type Model = { kind: "docx"; doc: DocxModel } | { kind: "pptx"; deck: PptxModel };

interface Held {
  model: Model;
  /** the file's bytes as opened: Undo puts them back */
  bytes: Uint8Array;
  base: number;
  dirty: boolean;
  /** one per opening, so words typed and thrown away are never left standing on the page */
  key: number;
  slide: number;
  rev: number;
  urls: Map<string, string>;
  write(): Promise<Uint8Array>;
}

/** What was typed and not saved, by file: going somewhere else and back does not lose it. */
const drafts = new Map<string, Held>();
let opened = 0;

const forget = (id: string): void => {
  for (const url of drafts.get(id)?.urls.values() ?? []) URL.revokeObjectURL(url);
  drafts.delete(id);
};

/** Reads the file into its page or its slides, or says why it is not changed here. */
async function read(ctx: SurfaceCtx, file: ViewFile): Promise<Held | string> {
  const { kind, base } = file.office!;
  const [docx, pptx, vendor] = await Promise.all([import("../../Viewer/rich/docx.ts"), import("../../Viewer/rich/pptx.ts"), import("../../Viewer/rich/vendor.ts")]);
  const got = (await ctx.data.get("file.bytes", { id: file.id })) as { base64?: string } | null;
  if (got?.base64 === undefined) return "This file could not be read.";
  const bytes = fromBase64(got.base64);
  const ff = await vendor.loadFflate();
  let model: Model;
  try {
    // a file that unpacks to far more than it should is refused from its directory, before anything is unpacked
    const entries = safeUnzip(ff, bytes);
    model = kind === "docx" ? { kind, doc: docx.readDocx(entries) } : { kind, deck: pptx.readPptx(entries) };
  } catch (e) {
    return wordsOf(e, kind === "docx" ? "This document could not be opened here." : "This deck could not be opened here.");
  }
  return {
    model,
    bytes,
    base,
    dirty: false,
    key: ++opened,
    slide: 1,
    rev: 0,
    urls: new Map(),
    write: async () => {
      const entries = model.kind === "docx" ? docx.writeDocx(model.doc) : pptx.writePptx(model.deck);
      const files: Record<string, [Uint8Array, { level: number; mtime: number }]> = {};
      // pictures are packed already
      for (const [name, v] of Object.entries(entries)) files[name] = [v, { level: /\.(png|jpe?g|gif|webp)$/i.test(name) ? 0 : 6, mtime: 946684800000 }];
      return ff.zipSync(files);
    },
  };
}

export function bindOffice(
  root: HTMLElement,
  o: SavingPart,
  signal: AbortSignal,
): { place(): void } {
  const host = document.createElement("div");
  host.className = "xo-h";
  // the editor's keys are its own: the page's shortcuts stay out of the words
  host.addEventListener("keydown", (e) => e.stopPropagation());
  let mounted: { render(n: unknown): void; unmount(): void } | null = null;
  let shown: Held | null = null;
  let paint = (): void => {};
  let busy = false;
  signal.addEventListener("abort", () => mounted?.unmount());

  const mount = async (): Promise<void> => {
    if (mounted) return;
    const [{ createElement }, { createRoot }, { DocPage }, { SlideView }] = await Promise.all([import("react"), import("react-dom/client"), import("../../Viewer/rich/DocPage.tsx"), import("../../Viewer/rich/SlideView.tsx")]);
    if (mounted || signal.aborted) return;
    const r = createRoot(host);
    mounted = r;
    paint = () => {
      const held = shown;
      if (!held) return;
      const m = held.model;
      const imageUrl = (path: string): string | undefined => {
        const have = held.urls.get(path);
        if (have) return have;
        const bytes = (m.kind === "docx" ? m.doc.entries : m.deck.entries)[path];
        if (!bytes) return undefined;
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: PICTURES[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream" }));
        held.urls.set(path, url);
        return url;
      };
      const onChange = (): void => {
        held.dirty = true;
      };
      const shared = { key: held.key, rev: held.rev, zoom: 1, edit: true, imageUrl, decor: () => [], onChange };
      r.render(
        m.kind === "docx"
          ? createElement(DocPage, {
              ...shared,
              model: m.doc,
              currentBlock: null,
              onRedraw: () => {
                held.rev++;
                paint();
              },
            })
          : createElement(SlideView, {
              ...shared,
              model: m.deck,
              slide: held.slide,
              onSlide: (n: number) => {
                held.slide = n;
                paint();
              },
              thumbs: true,
              tool: null,
              pins: [],
              marks: [],
              onArea: () => {},
            }),
      );
    };
    paint();
  };

  /** After every redraw of the page: the editor goes back where the page left room for it. */
  const place = (): void => {
    const at = root.querySelector<HTMLElement>("[data-office]");
    const file = o.file();
    const held = file && drafts.get(file.id);
    if (!at || !held) return;
    at.append(host);
    shown = held;
    void mount().then(() => paint());
  };

  const close = (): void => {
    const s = o.state();
    const file = o.file();
    if (file) forget(file.id);
    shown = null;
    if (s) s.office = undefined;
    o.draw();
    root.querySelector<HTMLElement>("[data-a=editask]")?.focus();
  };

  const open = async (): Promise<void> => {
    const s = o.state();
    const file = o.file();
    if (!s || !file?.office || busy) return;
    let held = drafts.get(file.id);
    // nothing typed is nothing to keep: the newest file is opened
    if (!held?.dirty) {
      busy = true;
      try {
        const got = await read(o.ctx(), file);
        if (typeof got === "string") return o.say(got);
        forget(file.id);
        drafts.set(file.id, (held = got));
      } catch (e) {
        return o.say(why(e));
      } finally {
        busy = false;
      }
    }
    // the person has gone on to another file while this one was read
    if (o.file()?.id !== file.id || o.state() !== s || signal.aborted) return;
    Object.assign(s, { office: held.base, popen: false, naming: undefined, look: null, vopen: false });
    o.draw();
  };

  /** New bytes into the same file, from the version `base`. */
  const send = async (file: ViewFile, bytes: Uint8Array, base: number): Promise<void> => {
    const ctx = o.ctx();
    const body = await content(ctx.data, ctx.putBlob, file.name, bytes, MIME[file.office!.kind], pauseOn(ctx));
    await ctx.data.act("file.write", { file: file.id, content: body, base });
  };

  const save = async (over = false): Promise<void> => {
    const file = o.file();
    const s = o.state();
    const held = file && drafts.get(file.id);
    if (!file?.office || !held || s?.office === undefined || busy) return;
    if (over) held.base = file.office.base;
    else if (held.base !== file.office.base) return o.say("Theirs is below yours. Choose which to keep.");
    s.office = held.base;
    if (!held.dirty) return close();
    const base = held.base;
    busy = true;
    try {
      await send(file, await held.write(), base);
    } catch (e) {
      // their words stay open
      await o.peek();
      const now = o.file()?.office;
      if (now && now.base !== base) return o.say("Somebody saved this file after you started. Nothing was written. Theirs is below yours.");
      return o.say(why(e));
    } finally {
      busy = false;
    }
    forget(file.id);
    shown = null;
    s.office = undefined;
    await o.reload();
    o.say(`Saved ${file.name}.`, async () => {
      try {
        // the old file goes back only onto the version this save made: anything saved since refuses it
        await send(file, held.bytes, base + 1);
      } catch (e) {
        await o.reload();
        const now = o.file()?.office;
        if (now && now.base !== base + 1) return "Somebody saved this file after you, so nothing was undone. Both are under Version.";
        throw e;
      }
      await o.reload();
      return `${file.name} is as it was.`;
    });
  };

  root.addEventListener(
    "click",
    (e) => {
      if (!o.file()?.office) return;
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
