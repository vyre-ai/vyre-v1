// The one line that says what just happened on Files, with Undo where it can be taken back.
import { esc } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import { why } from "../why.ts";

const UNDO_MS = 12_000;

export interface Note {
  html(): string;
  /** `back` takes it back and answers with what to say then. */
  say(text: string, back?: () => Promise<string>): void;
  undo(): void;
  /** The person went somewhere else: what was said no longer belongs on screen. */
  forget(): void;
}

export function createNote(o: { ctx(): SurfaceCtx; draw(): void; refresh(): Promise<void> }): Note {
  let text = "";
  let back: (() => Promise<string>) | undefined;
  let stop: () => void = () => undefined;
  const set = (t: string, b?: () => Promise<string>): void => {
    stop();
    text = t;
    back = b;
    if (b)
      stop = o.ctx().later(UNDO_MS, () => {
        set("");
        o.draw();
      });
  };
  return {
    html: () => `<p class="ntf" role="status">${esc(text)}${back ? ' <button class="lk" data-a="undo">Undo</button>' : ""}</p>`,
    say(t, b) {
      set(t, b);
      o.draw();
    },
    undo() {
      const run = back;
      if (!run) return;
      set("");
      void run()
        .catch((e: unknown) => why(e))
        .then((said) => {
          set(said);
          return o.refresh();
        });
    },
    forget: () => set(""),
  };
}
