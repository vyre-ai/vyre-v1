// What was pressed before the chat was there (the first second of a page): it is kept, and done when the chat is.
import type { RoomState } from "./view.ts";

export interface Early {
  /** Send was pressed: these words go when the chat is there. The box gets a new line, so what is typed next stays apart. */
  send(): void;
  /** A button was pressed. The same menu pressed again is closed again. */
  press(name: string, data: Record<string, string>): void;
  /** The person went somewhere else: nothing waits for that place. */
  drop(): void;
  run(): void;
}

export interface EarlyDeps {
  state: RoomState;
  /** Writes down what is in the box now. */
  keep(): void;
  /** Sends `words` and leaves `rest` in the box. */
  send(words: string, rest: string): void;
  act(name: string, data: Record<string, string>): Promise<void>;
  repaint(): void;
}

export function createEarly(d: EarlyDeps): Early {
  let words = "";
  let button: { name: string; data: Record<string, string> } | null = null;
  /** A new chat was asked for: words typed for it go with it. */
  async function carry(data: Record<string, string>): Promise<void> {
    const typed = d.state.draft;
    d.state.draft = "";
    d.keep();
    await d.act("thread-new", data);
    d.state.draft = [typed, d.state.draft].filter((x) => x.trim()).join(" ");
    d.keep();
    d.repaint();
  }
  return {
    send() {
      words = d.state.draft.trim();
      if (!words) return;
      d.state.draft = `${words}\n`;
      d.keep();
    },
    press(name, data) {
      button = name === "pop" && button?.name === name && button.data["kind"] === data["kind"] ? null : { name, data };
    },
    drop() {
      words = "";
      button = null;
    },
    run() {
      const said = words;
      const pressed = button;
      words = "";
      button = null;
      const draft = d.state.draft.trimStart();
      const rest = draft.slice(said.length);
      // words changed since the press are being written again: they are not sent
      if (said && draft.startsWith(said) && (!rest || /^\s/.test(rest))) d.send(said, rest.trim());
      if (pressed?.name === "thread-new") void carry(pressed.data);
      else if (pressed) void d.act(pressed.name, pressed.data);
    },
  };
}
