// The chat on the screen has been read, so it stops counting as new. The computer says the same from its own chat (room.ts).
import type { SurfaceCtx } from "../surface.ts";

/** Call with what the screen shows, each time it changes: one mark for each newest message. A hidden window has shown nobody anything. */
export function keepSeen(data: SurfaceCtx["data"], thread: string): (messages: ReadonlyArray<object>) => void {
  let last: string | undefined;
  return (messages) => {
    if ((globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === "hidden") return;
    const tail = messages.at(-1) as { id?: string } | undefined;
    const key = tail?.id ?? "";
    if (key === last) return;
    last = key;
    // marking is housekeeping: whatever goes wrong with it, the chat is still drawn (where nothing keeps a read marker the action is refused)
    void Promise.resolve().then(() => data.act("room.seen", { thread })).catch(() => null);
  };
}
