// Archive on a thread, and the "Archived" fold under a thread list. The words are the Chats list\x27s own.
import { h, type VNode } from "./vnode.ts";
import type { RoomState } from "./view.ts";
import type { Thread } from "./queries.ts";
import { icon } from "./view.ts";

/** The button on a thread\x27s row: shown on hover and keyboard focus. */
export const archiveButton = (t: Thread): VNode =>
  h("button", { cls: "ib rm-arch", act: "thread-archive", data: { id: t.id }, attrs: { type: "button", "aria-label": "Archive " + t.name, title: "Archive" } }, icon("archive"));

export function archivedView(s: RoomState, at: "side" | "menu"): Array<VNode | null> {
  const gone = s.threads.filter((t) => !t.main && t.archived);
  const last = gone.find((t) => t.id === s.justArchived);
  return [
    // one line: what is put away, and right after putting one away, the way back beside it
    gone.length
      ? h(
          "div",
          { cls: "rm-archline" },
          h("button", { cls: "rm-fold rm-archfold", act: "threads-archived", attrs: { type: "button", id: "rm-" + at + "-archived", "aria-expanded": String(s.archivedOpen) } }, "Archived, " + gone.length),
          last ? h("button", { cls: "rm-back rm-undone", act: "thread-back", data: { id: last.id }, attrs: { type: "button", "aria-label": "Undo archiving " + last.name } }, "Undo") : null,
        )
      : null,
    s.archivedOpen
      ? gone.map((t) =>
          h(
            "div",
            { cls: "rm-gone" },
            h("button", { cls: "rm-gname", act: "thread", data: { id: t.id }, attrs: { type: "button" } }, t.name),
            h("button", { cls: "rm-back", act: "thread-back", data: { id: t.id }, attrs: { type: "button" } }, "Bring back"),
          ),
        )
      : null,
  ].flat();
}
