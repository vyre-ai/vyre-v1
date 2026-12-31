// The no on an ask bar can be taken back for a moment, so it is sent only when that moment is over, or when the person leaves the chat.
import type { Message } from "./queries.ts";
import type { RoomState } from "./view.ts";

type Ask = Extract<Message, { k: "ask" }>;

const UNDO_MS = 4000;
/** Undo comes where No was: the second press of a double click is not an undo. */
const DOUBLE_MS = 500;

const NOT_SENT = "Your No could not be sent, so the request still waits. Try again.";

export interface RefusalDeps {
  state: RoomState;
  now(): number;
  later(ms: number, fn: () => void): () => void;
  repaint(): void;
  /** Sends the no and reads the chat again. */
  send(thread: string, ask: Ask): Promise<void>;
}

export function createRefusal(d: RefusalDeps): { start(id: string): void; undo(): void; flush(): void } {
  const { state } = d;
  let waits: { thread: string; ask: Ask; at: number; cancel(): void } | null = null;

  /** Sends the no that waits, now. */
  const flush = (): void => {
    if (!waits) return;
    const { thread, ask, cancel } = waits;
    waits = null;
    cancel();
    const mark = (state.askNo = { id: ask.id, sent: true });
    const done = (): void => {
      // a no that did not go leaves the request as it was, to be answered again
      if (state.askNo !== mark) return;
      delete state.askNo;
      d.repaint();
    };
    void d.send(thread, ask).then(done, () => {
      if (state.view?.thread.id === thread) state.notice = NOT_SENT;
      done();
    });
    d.repaint();
  };

  return {
    start(id) {
      const thread = state.view?.thread.id;
      const ask = state.view?.messages.find((m) => m.k === "ask" && m.id === id);
      if (!thread || ask?.k !== "ask" || state.askNo?.id === id) return;
      flush();
      state.askNo = { id };
      waits = { thread, ask, at: d.now(), cancel: d.later(UNDO_MS, flush) };
      d.repaint();
    },
    undo() {
      if (!waits || d.now() - waits.at < DOUBLE_MS) return;
      waits.cancel();
      waits = null;
      delete state.askNo;
      d.repaint();
    },
    flush,
  };
}
