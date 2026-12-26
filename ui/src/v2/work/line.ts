// The line to type in, for each terminal: what stands in it, the commands that may not have arrived, and whether the program is asking for a password.
//   - Lost commands come back one by one, oldest first, so the second is never the one in the line while the first is still owed: it may count on it. A new command that arrives replaces them all.
//   - While a program reads a hidden prompt the letters are dots, and what was typed there never comes back. The dots stay until the line is empty: a half typed password is not shown when the prompt goes away.
import type { Ui } from "./html.ts";

type Way = "ok" | "lost" | "refused";
interface Owed {
  at: number;
  /** The words; null when they were typed at a hidden prompt. */
  words: string | null;
}

/** The line went away under the hands: the next letters stop at the terminal (handlers.ts), they are not meant for the page. */
export function stopLetters(terminal: HTMLElement | null): void {
  if (!terminal) return;
  terminal.tabIndex = -1;
  terminal.dataset["lost"] = "1";
  terminal.focus();
}

export interface TermLine {
  /** Enter was pressed in the line. */
  enter(term: string, box: HTMLInputElement): void;
  /** What the terminal says about its prompt; undefined when it can not say, and then the last word holds. */
  prompt(term: string, hidden: boolean | undefined): void;
  /** Before the panel is painted again: remember what stands in its line. */
  keep(box: HTMLInputElement | null): void;
  /** After it was painted: put it back. */
  put(box: HTMLInputElement | null): void;
  /** The line of this terminal is gone, control is not ours now. A half typed command waits for the next time; half a password does not. */
  drop(term: string): void;
  /** Dots or letters, as it should be now. */
  mask(): void;
  /** Control changes hands: what was lost before is no longer owed. */
  clear(term: string | null): void;
  reset(): void;
}

export function createLine(h: {
  ui: Ui;
  box(): HTMLInputElement | null;
  /** Send one line; whether it arrived. */
  send(term: string, line: string): Promise<boolean>;
  /** The take-over of this terminal that is on its way, if there is one. */
  asked(term: string): Promise<boolean> | null;
  paint(): void;
}): TermLine {
  const drafts = new Map<string, string>();
  const asks = new Set<string>();
  const dots = new Set<string>();
  /** The commands that may not have arrived, oldest first. */
  const owed = new Map<string, Owed[]>();
  /** The lost command that was put in the line. */
  const handed = new Map<string, string>();
  /** A new command, typed while others are owed, that is on its way. */
  const over = new Map<string, number>();
  const last = new Map<string, Promise<Way>>();
  let count = 0;

  const mine = (term: string): HTMLInputElement | null => {
    const b = h.box();
    return b?.dataset["term"] === term ? b : null;
  };
  const tell = (term: string): void => {
    const list = (owed.get(term) ?? []).filter((o) => o.at > (over.get(term) ?? 0));
    if (list.length) h.ui.unsent.set(term, { count: list.length, hidden: list.every((o) => o.words === null) });
    else h.ui.unsent.delete(term);
  };
  /** The oldest lost command goes into the line, unless something new is being typed there. */
  const offer = (term: string): void => {
    const b = mine(term);
    const now = b ? b.value : (drafts.get(term) ?? "");
    if (now !== "" && now !== handed.get(term)) return;
    const next = asks.has(term) || over.has(term) ? "" : (owed.get(term)?.[0]?.words ?? "");
    handed.set(term, next);
    if (next === now) return;
    if (!b) return void drafts.set(term, next);
    b.value = next;
    if (next !== "" && b.matches(":focus")) b.select(); // the next key replaces it
  };
  const mask = (): void => {
    const b = h.box();
    const term = b?.dataset["term"];
    if (!b || !term) return;
    if (asks.has(term)) dots.add(term);
    else if (b.value === "") dots.delete(term);
    const type = dots.has(term) ? "password" : "text";
    if (b.type === type) return;
    const at = [b.selectionStart, b.selectionEnd] as const;
    b.type = type;
    b.setAttribute("aria-label", type === "password" ? "Password" : "Command");
    if (b.matches(":focus")) b.setSelectionRange(at[0], at[1]);
  };

  /** Commands reach a terminal one by one, in the order they were typed. When one fails, those waiting behind it are not sent: they may count on it. */
  const enter = (term: string, box: HTMLInputElement): void => {
    const secret = dots.has(term);
    const line = secret ? box.value : box.value.trim();
    if (!line) return;
    const list = owed.get(term) ?? [];
    const again = !secret && list[0]?.words === line ? list.shift() : undefined;
    const at = again?.at ?? ++count;
    if (!again && list.length) over.set(term, at);
    box.value = "";
    tell(term);
    offer(term);
    mask();
    const asked = h.asked(term);
    const before = last.get(term) ?? (asked ? asked.then((ok): Way => (ok ? "ok" : "refused")) : Promise.resolve<Way>("ok"));
    const way = before.then(async (was): Promise<Way> => {
      if (was === "refused") return was;
      const ok = was === "ok" && (await h.send(term, line));
      if (over.get(term) === at) over.delete(term);
      const rest = (owed.get(term) ?? []).filter((o) => !ok || o.at > at);
      if (!ok) rest.push({ at, words: secret || asks.has(term) ? null : line });
      owed.set(term, rest.sort((a, b) => a.at - b.at));
      tell(term);
      offer(term);
      return ok ? "ok" : "lost";
    });
    last.set(term, way);
    void way.then(() => {
      if (last.get(term) === way) last.delete(term);
      h.paint();
    });
  };

  return {
    enter,
    mask,
    prompt(term, hidden) {
      if (hidden === undefined || hidden === asks.has(term)) return;
      if (hidden) asks.add(term);
      else asks.delete(term);
      offer(term);
      mask();
    },
    keep(box) {
      const term = box?.dataset["term"];
      if (box && term) drafts.set(term, box.value);
    },
    put(box) {
      if (!box) return;
      box.value = drafts.get(box.dataset["term"] ?? "") ?? "";
      mask();
    },
    drop: (term) => void (dots.has(term) && drafts.delete(term)),
    clear(term) {
      if (term === null) return;
      owed.delete(term);
      over.delete(term);
      tell(term);
      offer(term);
    },
    reset() {
      for (const m of [drafts, asks, dots, owed, handed, over, h.ui.unsent]) m.clear();
    },
  };
}
