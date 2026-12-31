// The plus on the one composer: files chosen for the surface in front, shown above the bar with who will be able to open them, until they are sent or taken out.
import { growField } from "../grow-field.ts";
import { keepWords, placeNow, speaksTo, staying } from "./box.ts";
import type { App } from "./app.ts";
import type { Surface } from "../surface.ts";
import { notice, clearAskNotice } from "./ask.ts";
import { addHtml } from "./dom.ts";
import { chipOf, fileChipsHtml, letGo } from "../file-chips.ts";
import { pickedUp, takenAway } from "../upload-early.ts";
import { esc } from "../esc.ts";
import type { Over } from "../drop-files.ts";

export interface Attach {
  files(): File[];
  pick(): Promise<void>;
  /** Files pasted or dropped onto the chat. */
  add(chosen: File[]): boolean;
  /** What a file dragged over the shell would do; null where the surface in front draws that itself. */
  over(): Over | null;
  drop(i: number): void;
  clear(): void;
  /** The plus is there only where the surface in front takes files, which its code may tell after it arrives. */
  offer(): void;
  /** After the screen changes: words and chosen files never follow to another place, where other people may read them. */
  sync(): void;
}

/** Send is off while there is nothing to send. It follows the field itself, so words the app puts there count like typed ones. */
function followSend(app: App, files: () => File[]): () => void {
  const field = app.field;
  const draw = (): void => {
    growField(field);
    const b = app.dock.querySelector('[data-act="send"]');
    if (!b) return;
    const off = !field.value.trim() && !files().length;
    b.classList.toggle("off", off);
    if (off) b.setAttribute("aria-disabled", "true");
    else b.removeAttribute("aria-disabled");
  };
  const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value");
  if (own?.get && own.set) {
    const { get, set } = own;
    Object.defineProperty(field, "value", {
      configurable: true,
      get: () => get.call(field) as string,
      set: (v: string) => {
        set.call(field, v);
        draw();
      },
    });
  }
  field.addEventListener?.("input", draw);
  const box = app.dock.querySelector?.<HTMLElement>(".sg-comp");
  if (box && typeof ResizeObserver !== "undefined") new ResizeObserver(() => app.sg.style.setProperty("--x7-dock", `${box.offsetHeight + 18}px`)).observe(box);
  draw();
  return draw;
}

const NO_FILES = "Files can't be added here.";

export function createAttach(app: App): Attach {
  let files: File[] = [];
  let chosenAt = "";
  const front = (): { where: string; surface: Surface | null | undefined } => {
    const p = speaksTo(app);
    if (p) return { where: placeNow(app), surface: app.live.get(p.key)?.surface };
    // nothing in front is Home: the box speaks to your Assistant, and files go there with the words
    return { where: "", surface: { files: () => "Your Assistant gets these." } as Partial<Surface> as Surface };
  };
  const send = followSend(app, () => files);
  const sendAhead = (surface: Surface | null | undefined, chosen: File[]): void => {
    if (!surface?.readsFiles?.()) pickedUp(app.ctx, chosen);
  };
  // a window that takes no files gets no plus: the button would only say no
  const plus = (): void => {
    const b = app.dock.querySelector<HTMLElement>('[data-act="plus"]');
    const to = front().surface;
    if (b) b.hidden = !to?.addFiles && to?.files?.() == null;
    // "Open a folder" is for Home's box; a window's own box is about that window
    const folder = app.dock.querySelector<HTMLElement>('[data-act="open-folder"]');
    if (folder) folder.hidden = !!speaksTo(app);
  };
  const draw = (): void => {
    send();
    app.dock.querySelector(".x7-tray")?.remove();
    if (!files.length) return;
    const who = front().surface?.files?.() ?? "";
    const box = app.dock.querySelector(".sg-comp");
    if (box) addHtml(box, "afterbegin", `<div class="x7-tray">${fileChipsHtml(files.map(chipOf), "data-act", "drop-file")}${who ? `<p>${esc(who)}</p>` : ""}</div>`);
  };
  // the refusal is about the screen it was said on: it leaves when that screen does
  let stillThere: (() => boolean) | null = null;
  const refuse = (): void => {
    stillThere = staying(app);
    notice(app, NO_FILES);
  };
  const clear = (): void => {
    letGo(files);
    files = [];
    draw();
  };
  return {
    files: () => files,
    clear,
    offer: plus,
    over() {
      const to = front();
      if (to.surface?.addFiles && to.surface.files?.() == null) return null;
      return to.surface?.files?.() == null ? { words: NO_FILES, ok: false } : { words: to.where ? "Drop to add to this post" : "Drop to add to your message", ok: true };
    },
    add(chosen) {
      const to = front();
      // a surface with its own box (the Forum's) takes its own files
      if (to.surface?.addFiles) return false;
      clearAskNotice(app);
      if (to.surface?.files?.() == null) return refuse(), false;
      chosenAt = to.where;
      files = [...files, ...chosen];
      sendAhead(to.surface, chosen);
      draw();
      app.field.focus();
      return true;
    },
    async pick() {
      clearAskNotice(app);
      const to = front();
      if (to.surface?.addFiles?.()) return;
      if (to.surface?.files?.() == null || !app.ctx.pickFile) return refuse();
      const chosen = await app.ctx.pickFile({ multiple: true }).catch(() => null);
      if (!chosen || front().where !== to.where) return;
      chosenAt = to.where;
      files = [...files, ...chosen];
      sendAhead(to.surface, chosen);
      draw();
      app.field.focus();
    },
    drop(i) {
      takenAway(app.ctx, files.slice(i, i + 1));
      letGo(files.slice(i, i + 1));
      files = files.filter((_, n) => n !== i);
      draw();
    },
    sync() {
      keepWords(app);
      plus();
      if (stillThere && !stillThere()) {
        stillThere = null;
        if (app.sg.querySelector(".x7-askn")?.textContent?.includes(NO_FILES)) clearAskNotice(app);
      }
      // left behind for another place: they were never sent
      if (files.length && front().where !== chosenAt) {
        takenAway(app.ctx, files);
        clear();
      }
    },
  };
}
