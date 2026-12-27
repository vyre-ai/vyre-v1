// A chat that was renamed elsewhere, or named automatically, while it is open on the phone: the list it was opened from says so, as on the computer (room/renamed.ts).
import type { Data } from "./screens.ts";
import type { Threads } from "./types.ts";

/** Call with each new list. It acts only when the list name of the open chat differs from what the list said before, so an old list never undoes a rename made here. */
export function followName(D: Data, tid: string, first: string | undefined, render: () => void): (list: unknown) => void {
  let said = first;
  return (list) => {
    const name = (list as Threads | null)?.threads.find((r) => r.id === tid)?.n;
    if (!name || name === said) return;
    said = name;
    if (!D.thread || D.thread.thread.n === name) return;
    D.thread = { ...D.thread, thread: { ...D.thread.thread, n: name } };
    render();
  };
}
