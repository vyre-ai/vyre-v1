// The quiet line under the phone's message box: the chat's folder, and which folder notes it follows (../room/folder-notes.ts).
import { followsOf, followsShown, NO_FOLDER } from "../room/folder-notes.ts";
import type { Follows } from "../room/folder-notes.ts";
import type { SurfaceData } from "../surface.ts";
import { esc } from "../esc.ts";

interface Chat {
  thread: { id: string };
  messages: unknown[];
}

/** `line` gives what stands under the box now, and reads again when the chat is opened, or its number of messages changed. */
export function phoneFollows(data: () => SurfaceData, redraw: () => void): { line: (chat: Chat | null) => string; again: () => void } {
  let asked = "";
  let has: { thread: string } & Follows = { thread: "", ...NO_FOLDER };
  let turn = 0;
  const read = async (thread: string): Promise<void> => {
    const mine = ++turn;
    const got = await data().get("phone.folder_notes", { thread }).catch(() => null); // standard-ok: a read that fails shows nothing
    if (mine !== turn) return; // a later read is on its way
    const next = { thread, ...followsOf(got) };
    const same = JSON.stringify(next) === JSON.stringify(has);
    has = next;
    if (!same) redraw();
  };
  return {
    // back in the browser: the person may be back from Files, where a note can be removed
    again: () => void (asked = ""),
    line(chat) {
      // away from the chat: the next opening reads again, so a note removed meanwhile is gone
      if (!chat) return (asked = "");
      const id = chat.thread.id;
      const key = `${id}\n${chat.messages.length}`;
      if (key !== asked) {
        asked = key;
        void read(id);
      }
      if (has.thread !== id || (!has.folder && !has.files.length)) return "";
      const press = (a: string, ref: string, label: string): string => `<button type="button" data-a="${a}" data-id="${esc(ref)}">${esc(label)}</button>`;
      const { shown, more } = followsShown(has.files);
      const folder = has.folder ? `In ${press("folder-line", has.folder.id, has.folder.name)}` : "";
      const notes = shown.length ? `Follows ${shown.map((f) => press("file-line", f.id, f.label)).join(", ")}${more}` : "";
      return `<p class="cm-follows">${[folder, notes].filter(Boolean).join(" · ")}</p>`;
    },
  };
}
