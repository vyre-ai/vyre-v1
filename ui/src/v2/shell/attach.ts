// The plus on the one composer: files chosen for the surface in front, shown above the bar with who will be able to open them, until they are sent or taken out.
import { keepWords, placeNow, speaksTo } from "./box.ts";
import type { App } from "./app.ts";
import { notice, clearAskNotice } from "./ask.ts";
import { addHtml } from "./dom.ts";
import { fileChipsHtml } from "../file-chips.ts";
import { esc } from "../esc.ts";

export interface Attach {
  files(): File[];
  pick(): Promise<void>;
  drop(i: number): void;
  clear(): void;
  /** After the screen changes: words and chosen files never follow to another place, where other people may read them. */
  sync(): void;
}

export function createAttach(app: App): Attach {
  let files: File[] = [];
  let chosenAt = "";
  const front = () => {
    const p = speaksTo(app);
    return p ? { where: placeNow(app), surface: app.live.get(p.key)?.surface } : null;
  };
  const draw = (): void => {
    app.sg.querySelector(".x7-tray")?.remove();
    if (!files.length) return;
    const who = front()?.surface?.files?.() ?? "";
    addHtml(app.sg, "beforeend", `<div class="x7-tray">${fileChipsHtml(files.map((f) => f.name), "data-act", "drop-file")}${who ? `<p>${esc(who)}</p>` : ""}</div>`);
  };
  const clear = (): void => {
    files = [];
    draw();
  };
  return {
    files: () => files,
    clear,
    async pick() {
      clearAskNotice(app);
      const to = front();
      if (to?.surface?.addFiles?.()) return;
      if (to?.surface?.files?.() == null || !app.ctx.pickFile) return notice(app, "Files can be added to Forum posts so far.");
      const chosen = await app.ctx.pickFile({ multiple: true }).catch(() => null);
      if (!chosen || front()?.where !== to.where) return;
      chosenAt = to.where;
      files = [...files, ...chosen];
      draw();
      app.field.focus();
    },
    drop(i) {
      files = files.filter((_, n) => n !== i);
      draw();
    },
    sync() {
      keepWords(app);
      if (files.length && front()?.where !== chosenAt) clear();
    },
  };
}
