// The two answers of a goal that missed its date, on its card and in the needs-you list: New date picks a day in place, Close asks once first.
import { CLOSE_SAYS, dayOf, endOf, weekOn } from "../missed.ts";
import type { MissedStep } from "../missed.ts";
import type { App } from "./app.ts";
import { notice } from "./ask.ts";
import { swapHtml } from "./dom.ts";
import { esc, ic } from "./util.ts";

/** The answer being given now: one goal at a time. */
export type MissedState = (MissedStep & { busy: boolean }) | null;
type Where = "card" | "tray";

export function missedHtml(where: Where, id: string, m: MissedState | undefined, now: number): string {
  const card = where === "card";
  const mine = m?.id === id ? m : null;
  const off = mine?.busy ? " disabled" : "";
  /* a card is itself a button, so its buttons are spans; the list has real ones */
  const b = (main: boolean, act: string, label: string): string =>
    card
      ? `<span class="${main ? "x7-b1" : "x7-b2"}" data-act="${act}" data-id="${esc(id)}" role="button" tabindex="0"${off ? ' aria-disabled="true"' : ""}>${esc(label)}</span>`
      : `<button class="btn ${main ? "wkp" : "q line"} big2" data-act="${act}" data-id="${esc(id)}"${off}>${esc(label)}</button>`;
  const details = card ? `<span class="x7-b2 x7-bi" data-act="open-project" data-id="${esc(id)}" role="button" tabindex="0" aria-label="Details" title="Details">${ic("right")}</span>` : "";
  const row = (buttons: string): string => `<span class="${card ? "x7-paskb" : "nacts"}">${buttons}</span>`;
  const inner = !mine
    ? row(b(true, "missed-date", "New date") + b(false, "missed-close", "Close") + details)
    : mine.step === "date"
      ? `<input class="x7-mday" type="date" required data-act="peek" min="${dayOf(now)}" value="${esc(mine.day)}" aria-label="New date"${off}>${row(b(true, "missed-save", "Save") + b(false, "missed-back", "Cancel"))}`
      : `<span class="x7-msay">${esc(CLOSE_SAYS)}</span>${row(b(true, "missed-end", "Close it") + b(false, "missed-back", "Keep it"))}`;
  return `<span class="x7-missed" data-missed="${esc(id)}" data-where="${where}">${inner}</span>`;
}

export function missedPresses(app: App): Record<string, (b: HTMLElement) => void> {
  const { S } = app;
  /** Draws only the answers again: the whole list would slide in a second time. The focus goes on inside the card that was pressed. */
  const draw = (where: string | undefined, id: string, focus?: string): void => {
    app.sg.querySelectorAll<HTMLElement>(".x7-missed").forEach((n) => swapHtml(n, missedHtml(n.dataset["where"] === "tray" ? "tray" : "card", n.dataset["missed"] ?? "", S.missed, app.ctx.now())));
    if (focus) Array.from(app.sg.querySelectorAll<HTMLElement>(`.x7-missed[data-where="${where}"]`)).find((n) => n.dataset["missed"] === id)?.querySelector<HTMLElement>(focus)?.focus();
  };
  const whereOf = (b: HTMLElement): string | undefined => b.closest<HTMLElement>(".x7-missed")?.dataset["where"];
  const step = (b: HTMLElement, to: MissedStep["step"] | null, focus: string): void => {
    const id = b.dataset["id"] ?? S.missed?.id ?? "";
    if (S.missed?.busy) return;
    S.missed = to ? { id, step: to, day: weekOn(app.ctx.now()), busy: false } : null;
    draw(whereOf(b), id, focus);
  };
  const send = async (b: HTMLElement, name: "shell.extend" | "shell.close", more: { deadline?: number }): Promise<void> => {
    const m = S.missed;
    if (!m || m.busy) return;
    const where = whereOf(b);
    m.busy = true;
    draw(where, m.id);
    const sentence = await app.tell(name, { id: m.id, ...more });
    if (sentence) {
      m.busy = false;
      draw(where, m.id, m.step === "date" ? ".x7-mday" : '[data-act="missed-end"]');
      return notice(app, sentence);
    }
    S.missed = null;
    S.starts = S.starts.filter((a) => a.missed !== m.id);
    app.merge();
    app.join();
    app.renderTop();
    app.renderWall();
    if (S.tray) app.renderLayers();
  };
  return {
    "missed-date": (b) => step(b, "date", ".x7-mday"),
    /* the harmless answer has the focus */
    "missed-close": (b) => step(b, "close", '[data-act="missed-back"]'),
    "missed-back": (b) => step(b, null, `[data-act="${S.missed?.step === "close" ? "missed-close" : "missed-date"}"]`),
    "missed-save": (b) => {
      const field = b.closest(".x7-missed")?.querySelector<HTMLInputElement>(".x7-mday");
      const deadline = field ? endOf(field.value) : null;
      /* the browser says what is wrong with the day, beside the field */
      if (!field?.reportValidity() || deadline === null) return;
      void send(b, "shell.extend", { deadline });
    },
    "missed-end": (b) => void send(b, "shell.close", {}),
  };
}
