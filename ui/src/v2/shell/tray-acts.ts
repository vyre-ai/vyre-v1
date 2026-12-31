// The presses of the need-you panel that are its own: put a card off, put it away, and open what a line is about.
import type { App } from "./app.ts";
import { notice } from "./ask.ts";

const A_DAY = 86_400_000;

export function trayPresses(app: App): Record<string, (b: HTMLElement) => void> {
  const tell = (name: "shell.snooze" | "shell.drop", input: { ask: string; until?: number }): void =>
    void app.tell(name, input).then((why) => {
      if (why) notice(app, why);
    });
  return {
    snooze: (b) => {
      const ask = b.dataset["ask"];
      if (ask) tell("shell.snooze", { ask, until: app.ctx.now() + A_DAY });
    },
    drop: (b) => {
      const ask = b.dataset["ask"];
      if (ask) tell("shell.drop", { ask });
    },
    "open-task": (b) => app.go({ kind: "task", id: b.dataset["id"] }),
    "open-line": (b) => app.go({ kind: b.dataset["k"] ?? "", id: b.dataset["id"] || undefined }),
  };
}
