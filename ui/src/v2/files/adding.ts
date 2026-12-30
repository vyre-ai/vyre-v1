// Adding files on the Files screen: the button, files dragged in from the computer, what is said while and after, and Undo. The screen says where they would go and reads itself again.
import { pauseOn } from "../upload-early.ts";
import type { SurfaceCtx } from "../surface.ts";
import { addFiles, said } from "./add.ts";
import type { Added } from "./add.ts";
import { ADD } from "./view.ts";
import type { Note } from "./note.ts";

export interface Folder {
  id: string;
  name: string;
}

export interface Adding {
  /** The button, for the bar above a listing. */
  bar(): string;
  /** Open the picker, inside the person's press. False when nothing can be added where they are. */
  choose(): boolean;
}

/** Shown like folders, but nothing of a person's own goes into them as a file. */
const NO_FILES = ["company", "list", "database", "dbtable"].map((k) => `[data-kind="${k}"]`).join(",");

export function createAdding(o: {
  el: HTMLElement;
  signal: AbortSignal;
  ctx(): SurfaceCtx;
  /** Where an added file goes from here; null where nothing can be added. */
  target(): Folder | null;
  draw(): void;
  refresh(): Promise<void>;
  note: Note;
}): Adding {
  let busy = false;

  async function add(files: readonly File[], to: Folder): Promise<void> {
    if (!files.length) return;
    if (busy) return o.note.say("Still adding the last ones. Add these again when that is done.");
    busy = true;
    o.note.say(files.length === 1 ? `Adding ${files[0]!.name}.` : `Adding ${files.length} files.`);
    const r = await addFiles(o.ctx().data, o.ctx().putBlob, to.id, files, pauseOn(o.ctx()));
    busy = false;
    const made = r.added.filter((f) => f.fileId);
    o.note.say(said(r, to.name), made.length ? () => takeBack(made) : undefined);
    await o.refresh();
  }

  async function takeBack(all: Added["added"]): Promise<string> {
    const left: string[] = [];
    for (const f of all) await o.ctx().data.act("files.place.remove", { fileId: f.fileId }).catch(() => left.push(f.name)); // standard-ok: the names that stayed are said below
    return left.length ? `Could not remove ${left.join(", ")}.` : "Removed again.";
  }

  function choose(): boolean {
    const to = o.target();
    const pick = o.ctx().pickFile;
    if (!to || !pick) return false;
    void pick({ multiple: true }).then(
      (files) => (files ? add(files, to) : undefined),
      () => undefined, // standard-ok: a second press while the picker is open
    );
    return true;
  }

  // Files dragged in from the computer: onto a folder they go into it, anywhere else into the folder on screen.
  const { el, signal } = o;
  const dragged = (e: DragEvent): boolean => e.dataTransfer?.types.includes("Files") ?? false;
  const under = (e: DragEvent): HTMLElement | null => (e.target as HTMLElement).closest<HTMLElement>("[data-drop]");
  const mark = (on: HTMLElement | null, here: boolean): void => {
    for (const x of Array.from(el.querySelectorAll(".dz"))) if (x !== on) x.classList.remove("dz");
    on?.classList.add("dz");
    el.classList.toggle("dropping", here);
  };
  el.addEventListener(
    "dragover",
    (e) => {
      if (!dragged(e)) return;
      e.preventDefault(); // also where nothing can be added, so the browser does not leave the page to show the file
      e.stopPropagation();
      const on = under(e);
      mark(on, !on && o.target() !== null);
    },
    { signal },
  );
  el.addEventListener(
    "dragleave",
    (e) => {
      if (!el.contains(e.relatedTarget as Node | null)) mark(null, false);
    },
    { signal },
  );
  el.addEventListener(
    "drop",
    (e) => {
      if (!dragged(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const on = under(e);
      mark(null, false);
      // a drive, Company, a list or a database is a place of its own: the files are not quietly put somewhere else
      const no = on ? null : (e.target as HTMLElement).closest<HTMLElement>(NO_FILES);
      if (no) {
        return o.note.say(`Files cannot be added to ${no.dataset["name"] ?? "that"} itself.`);
      }
      const to = on ? { id: on.dataset["id"] ?? "", name: on.dataset["name"] ?? "" } : o.target();
      if (to) void add(Array.from(e.dataTransfer?.files ?? []), to);
    },
    { signal },
  );

  return {
    bar: () => (o.target() ? `<button class="ib" data-a="add" title="Add files" aria-label="Add files"${busy ? " disabled" : ""}>${ADD}</button>` : ""),
    choose,
  };
}
