// What can be done with a file, under its name: Edit (a file of words), Share, Rename and Move. Rename is typed in the same place, and can be taken back.
import { esc } from "../esc.ts";
import { w } from "./dom.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { FState } from "./file-types.ts";
import type { ViewFile } from "./types.ts";

export function actsHtml(naming: string | undefined, readOnly?: boolean, edit?: "offered" | "open" | "moved"): string {
  if (edit === "moved") return `<p class="fa">${w("editmine", "Save mine over theirs")}${w("editno", "Keep theirs", "", "q")}</p>`;
  if (edit === "open") return `<p class="fa">${w("editok", "Save")}${w("editno", "Cancel", "", "q")}</p>`;
  if (naming === undefined) return `<p class="fa">${edit ? w("editask", "Edit") : ""}${w("shareask", "Share")}${readOnly ? "" : w("renameask", "Rename") + w("moveask", "Move")}</p>`;
  return `<p class="fa"><input class="rnf" data-rename aria-label="New name" maxlength="240" autocomplete="off" value="${esc(naming)}">${w("renameok", "Save")}${w("renameno", "Cancel", "", "q")}</p>`;
}

export function bindName(
  root: HTMLElement,
  o: { ctx(): SurfaceCtx; file(): ViewFile | null; state(): FState | null; draw(): void; say(text: string, back?: () => Promise<string>): void },
  signal: AbortSignal,
): void {
  const field = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>("[data-rename]");
  const close = (): void => {
    const s = o.state();
    if (s) s.naming = undefined;
    o.draw();
    root.querySelector<HTMLElement>("[data-a=renameask]")?.focus();
  };
  const rename = async (file: ViewFile, name: string): Promise<void> => {
    await o.ctx().data.act("file.rename", { file: file.id, name });
    file.name = name;
    o.ctx().onAction({ type: "title", title: name });
    o.draw();
  };
  const save = async (): Promise<void> => {
    const file = o.file();
    const name = o.state()?.naming?.trim();
    if (!file || name === undefined) return;
    const was = file.name;
    if (!name || name === was) return close();
    try {
      await rename(file, name);
    } catch (e) {
      // the field stays, with their words
      return o.say(e instanceof Error && e.message ? e.message : "That did not work.");
    }
    close();
    o.say(`${was} is now ${name}.`, async () => {
      await rename(file, was);
      return `It is ${was} again.`;
    });
  };
  root.addEventListener(
    "click",
    (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset["a"];
      const s = o.state();
      const file = o.file();
      if (!s || !file) return;
      if (a === "renameask") {
        s.naming = file.name;
        s.popen = false;
        o.draw();
        // the ending stays as it was unless they reach for it
        const dot = file.name.lastIndexOf(".");
        field()?.setSelectionRange(0, dot > 0 ? dot : file.name.length);
      } else if (a === "renameok") void save();
      else if (a === "renameno") close();
    },
    { signal },
  );
  root.addEventListener(
    "input",
    (e) => {
      const s = o.state();
      if (s && e.target === field()) s.naming = (e.target as HTMLInputElement).value;
    },
    { signal },
  );
  root.addEventListener(
    "keydown",
    (e) => {
      if (e.target !== field()) return;
      e.stopPropagation();
      if (e.key === "Enter") void save();
      else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    },
    { signal },
  );
}
