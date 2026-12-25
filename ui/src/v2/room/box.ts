// Half-written messages stay with the chat they were typed in. What was sent and did not arrive is kept by ../outbox.ts.
import type { RoomState } from "./view.ts";

export interface Box {
  /** Puts this chat's words in the box, and keeps what was typed for the one before. */
  show(id: string | undefined): void;
  /** The room closes: what was typed is kept. */
  leave(): void;
  /** Writes down what is in the box now. */
  keep(): void;
  on(id: string): boolean;
  get(id: string): string;
  set(id: string, text: string): void;
}

export function createBox(state: RoomState, words: Map<string, string>): Box {
  let at: string | undefined;
  const on = (id: string): boolean => id === at;
  function keep(): void {
    // words going out with files are kept by the outbox until they arrive
    if (at !== undefined) state.sending[at] ? words.delete(at) : words.set(at, state.draft);
  }
  function leave(): void {
    keep();
    at = undefined;
  }
  return {
    on,
    leave,
    keep,
    show(id) {
      if (id === at) return;
      const early = at === undefined ? state.draft : "";
      leave();
      at = id;
      const kept = id ? (words.get(id) ?? "") : "";
      // both: what was typed before the chat was there comes first
      state.draft = early && kept && early !== kept ? `${early}${/\s$/.test(early) ? "" : " "}${kept}` : kept || early;
    },
    get: (id) => (on(id) ? state.draft : (words.get(id) ?? "")),
    set: (id, text) => void (on(id) ? (state.draft = text) : words.set(id, text)),
  };
}
