// The words of a text, notes or code file, changed on its own page. Save writes a new version from the one that was opened, so a newer one is never written over, and Undo brings the old one back.
import type { SurfaceCtx } from "../surface.ts";
import type { FState } from "./file-types.ts";
import type { ViewFile } from "./types.ts";

/** What was typed and not saved, by file: going somewhere else and back does not lose it. The words keep the version they began from, so they are never written over a newer one unasked. */
const drafts = new Map<string, { text: string; from: string; base: number }>();

export function bindEdit(
  root: HTMLElement,
  o: { ctx(): SurfaceCtx; file(): ViewFile | null; state(): FState | null; draw(): void; reload(): Promise<void>; peek(): Promise<void>; say(text: string, back?: () => Promise<string>): void },
  signal: AbortSignal,
): void {
  const field = (): HTMLTextAreaElement | null => root.querySelector<HTMLTextAreaElement>("[data-edit]");
  let saving = false;
  const open = (): void => {
    const s = o.state();
    const file = o.file();
    if (!s || !file?.edit) return;
    let d = drafts.get(file.id);
    // nothing typed is nothing to keep: the newest words are opened
    if (!d || d.text === d.from) drafts.set(file.id, (d = { text: file.edit.text, from: file.edit.text, base: file.edit.base }));
    Object.assign(s, { editing: d.text, editBase: d.base, popen: false, naming: undefined, look: null, vopen: false });
    o.draw();
    field()?.focus({ preventScroll: true });
    field()?.setSelectionRange(0, 0);
  };
  const close = (): void => {
    const s = o.state();
    const file = o.file();
    if (file) drafts.delete(file.id);
    if (s) s.editing = undefined;
    o.draw();
    root.querySelector<HTMLElement>("[data-a=editask]")?.focus();
  };
  const save = async (over = false): Promise<void> => {
    const file = o.file();
    const s = o.state();
    const d = file && drafts.get(file.id);
    if (!file?.edit || !d || s?.editing === undefined || saving) return;
    // they read theirs and chose their own: from here the words begin at that version
    if (over) Object.assign(d, { from: file.edit.text, base: file.edit.base });
    else if (d.base !== file.edit.base) return o.say("Theirs is below your words. Choose which to keep.");
    s.editBase = d.base;
    // a field gives every line end back as one character: a file written with two keeps them
    const text = d.from.includes("\r\n") ? d.text.replace(/\r?\n/g, "\r\n") : d.text;
    if (text === d.from) return close();
    saving = true;
    try {
      await o.ctx().data.act("file.write", { file: file.id, text, base: d.base });
    } catch (e) {
      // the field stays, with their words
      await o.peek();
      const now = o.file()?.edit;
      if (now && now.base !== d.base) return o.say("Somebody saved this file after you started. Nothing was written. Theirs is below your words.");
      return o.say(e instanceof Error && e.message ? e.message : "That did not work.");
    } finally {
      saving = false;
    }
    drafts.delete(file.id);
    await o.reload();
    o.say(`Saved ${file.name}.`, async () => {
      try {
        // the old words go back only onto the version this save made: anything saved since refuses it
        await o.ctx().data.act("file.write", { file: file.id, text: d.from, base: d.base + 1 });
      } catch (e) {
        await o.reload();
        const now = o.file()?.edit;
        if (now && now.base !== d.base + 1) return "Somebody saved this file after you, so nothing was undone. Both are under Version.";
        throw e;
      }
      await o.reload();
      return `${file.name} is as it was.`;
    });
  };
  root.addEventListener(
    "click",
    (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset["a"];
      if (a === "editask") open();
      else if (a === "editok") void save();
      else if (a === "editmine") void save(true);
      else if (a === "editno") close();
    },
    { signal },
  );
  root.addEventListener(
    "input",
    (e) => {
      const s = o.state();
      const file = o.file();
      if (!s || !file || e.target !== field()) return;
      s.editing = (e.target as HTMLTextAreaElement).value;
      const d = drafts.get(file.id);
      if (d) d.text = s.editing;
    },
    { signal },
  );
  root.addEventListener(
    "keydown",
    (e) => {
      if (e.target !== field()) return;
      e.stopPropagation();
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void save();
      } else if (e.key === "Escape") {
        e.preventDefault();
        // words that were changed are only thrown away by Cancel
        const d = drafts.get(o.file()?.id ?? "");
        if (!d || d.text === d.from) close();
      }
    },
    { signal },
  );
}
