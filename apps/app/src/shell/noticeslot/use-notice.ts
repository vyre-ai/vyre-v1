// A screen that raised a passing notice follows it: is it still showing? (Escape closes it only while it is, so a notice that ran out never swallows the key.)
import { useEffect, useRef, useSyncExternalStore } from "react";
import { notices as shared } from "./model.ts";
import type { NoticeAction, NoticeStore } from "./model.ts";

export function useNoticeLive(id: string | null, store: NoticeStore = shared): boolean {
  const read = (): boolean => id !== null && store.getSnapshot().live.some((n) => n.id === id);
  return useSyncExternalStore(store.subscribe, read, read);
}

/**
 * A screen that keeps one line of its own state ("Moved 2 cards", "Note deleted" with Undo) says it in the title bar instead of floating a toast: the line shows there while it is set and
 * leaves when the screen clears it or moves on. The action (Undo, Retry) fires once; the latest closure runs, so it sees the screen as it is when pressed.
 */
export function useLineNotice(
  line: { text: string } | null,
  action: NoticeAction | undefined,
  ms: number,
  store: NoticeStore = shared,
): void {
  const latest = useRef(action);
  latest.current = action;
  const label = action?.label;
  useEffect(() => {
    if (line === null) return undefined;
    let fired = false;
    const once =
      label === undefined
        ? undefined
        : {
            label,
            run: () => {
              if (fired) return;
              fired = true;
              latest.current?.run();
            },
          };
    const id = store.pass(line.text, once, { ms });
    return () => store.resolve(id);
  }, [line, label, ms, store]);
}
