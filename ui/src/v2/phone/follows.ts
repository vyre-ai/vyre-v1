// The quiet line under the phone\x27s message box: which folder notes this chat follows (../room/folder-notes.ts).
import { followsShown } from "../room/folder-notes.ts";
import type { FollowedFile } from "../room/folder-notes.ts";
import type { SurfaceData } from "../surface.ts";
import { esc } from "../esc.ts";

interface Chat {
  thread: { id: string };
  messages: unknown[];
}

/** `line` gives what stands under the box now, and reads again when the chat is opened, or its number of messages changed. */
export function phoneFollows(data: () => SurfaceData, redraw: () => void): { line: (chat: Chat | null) => string; again: () => void } {
  let asked = "";
  let has: { thread: string; files: FollowedFile[] } = { thread: "", files: [] };
  let turn = 0;
  const read = async (thread: string): Promise<void> => {
    const mine = ++turn;
    const got = await data().get("phone.folder_notes", { thread }).catch(() => null); // standard-ok: a read that fails shows nothing
    if (mine !== turn) return; // a later read is on its way
    const files = Array.isArray(got) ? (got as FollowedFile[]) : [];
    const same = has.thread === thread && JSON.stringify(files) === JSON.stringify(has.files);
    has = { thread, files };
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
      if (has.thread !== id || !has.files.length) return "";
      const { shown, more } = followsShown(has.files);
      return `<p class="cm-follows">Follows ${shown.map((f) => `<button type="button" data-a="file-line" data-id="${esc(f.id)}">${esc(f.label)}</button>`).join(", ")}${more}</p>`;
    },
  };
}
