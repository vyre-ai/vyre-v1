// A reminder that goes off is said on whatever page is open: one line with its words, Show and close. It stays until the person closes it, opens what needs them, or does the thing.
// The words are the notification's own ("Reminder: Water the plants"); the server decides when one goes off and whom it is for.
import { doneSince, noReminders, openOf, reminderLine } from "../reminder-list.ts";
import type { Reminder, Reminders } from "../reminder-list.ts";
import type { App } from "./app.ts";
import { noticeHtml } from "./ask.ts";
import { addHtml } from "./dom.ts";
import { esc } from "./util.ts";

export { noReminders };
export type { Reminder, Reminders };

/** Draws the line again only when its words change, so a screen reader hears each reminder once. */
export function drawReminder(app: App): void {
  const [first] = openOf(app.S.reminders);
  const was = app.sg.querySelector<HTMLElement>(".x7-remind");
  const words = reminderLine(app.S.reminders);
  if (was?.dataset["words"] === words && was.dataset["id"] === first?.id) return;
  was?.remove();
  if (!first) return;
  const attrs = ` data-id="${esc(first.id)}" data-words="${esc(words)}"`;
  const show = `<button class="x7-askn-b" data-act="remind-show" data-id="${esc(first.id)}">Show</button>`;
  addHtml(app.sg, "beforeend", noticeHtml(words, show, "remind-x", { cls: " x7-remind", attrs }));
}

function close(app: App, id: string): void {
  app.S.reminders.gone.add(id);
  void app.tell("shell.reminder.seen", { id });
  drawReminder(app);
}

/** Called when the list of what needs the person changes: a reminder whose task was done there is closed. */
export function settleReminders(app: App): void {
  if (!Array.isArray(app.S.taskAsks)) return;
  for (const id of doneSince(app.S.reminders, new Set(app.S.taskAsks.map((a) => a.id)))) close(app, id);
}

export function reminderPresses(app: App): Record<string, (b: HTMLElement) => void> {
  return {
    "remind-x": (b) => close(app, app.sg.querySelector<HTMLElement>(".x7-remind")?.dataset["id"] ?? b.dataset["id"] ?? ""),
    "remind-show": (b) => {
      close(app, b.dataset["id"] ?? "");
      app.closeLayers();
      app.S.tray = true;
      app.renderTop();
      app.renderLayers();
    },
  };
}
