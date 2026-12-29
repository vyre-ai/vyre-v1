// The line to type in, for each terminal: what stands in it, the commands that may not have arrived, and whether the program is asking for a password.
//   - Lost commands come back one by one, oldest first, so the second is never the one in the line while the first is still owed: it may count on it. A new command that arrives replaces them all.
//   - A key for the terminal itself (Tab, an arrow, Ctrl and a letter) takes along what stands in the line, so the terminal has the whole command. Ctrl+C throws the line away, as everywhere.
//   - While a program reads a hidden prompt the letters are dots, and what was typed there never comes back. The dots stay until the line is empty: a half typed password is not shown when the prompt goes away.
import type { Ui } from "./html.ts";
import { CTRL_C } from "./keys.ts";

type Way = "ok" | "lost" | "refused";
interface Owed {
  at: number;
  /** The words; null when they were typed at a hidden prompt. */
  words: string | null;
}

/** A command shown before the terminal has it on its screen. */
interface Sent {
  words: string;
  /** How many lines of the screen had these words when it was sent. */
  had: number;
  /** A new screen came since; the Space said the terminal has it. */
  changed: boolean;
  arrived: boolean;
}
const PASSWORD_ASK = /(password|passphrase|passcode|\bpin|token|secret|code)[^\n]{0,40}[:?]\s*$/i;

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
  /** A key that the terminal itself answers was pressed; `key` is what a real terminal sends for it. */
  press(term: string, box: HTMLInputElement, key: string): void;
  /** The terminal has the first part of the command that is being typed. */
  partly(term: string): boolean;
  /** The line holds a lost command that came back, still marked whole: it was marked for the person, not by them. */
  cameBack(term: string, box: HTMLInputElement): boolean;
  /** What the terminal says about its prompt; undefined when it can not say, and then the last word holds. */
  prompt(term: string, hidden: boolean | undefined): void;
  /** The terminal in front has these lines now: a command they show is no longer drawn by us. */
  screen(term: string, lines: string[]): void;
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
  /** Send what was typed and the key that ends it; whether it arrived. */
  send(term: string, line: string, end: string): Promise<boolean>;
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
  /** The terminals that have the first part of a command. */
  const part = new Set<string>();
  const sent = new Map<string, Sent>();
  const shown = new Map<string, string[]>();
  let count = 0;

  const having = (term: string, words: string): number => (shown.get(term) ?? []).filter((l) => l.includes(words.trim())).length;
  const unshow = (term: string): void => {
    sent.delete(term);
    h.ui.echo.delete(term);
  };
  /** Over when the screen has the command: one more line with it, or a new screen and the Space's word that it arrived. */
  const check = (term: string): void => {
    const s = sent.get(term);
    if (s && (having(term, s.words) > s.had || (s.changed && s.arrived))) unshow(term);
  };
  /** A far terminal answers a moment later, so the command shows at once. Never what may be a password: not at a hidden prompt, not under a line that asks for one, not behind a command the screen does not have yet (it may be the one that asks). */
  const show = (term: string, words: string): void => {
    if (!words.trim() || sent.has(term) || last.has(term) || PASSWORD_ASK.test(shown.get(term)?.at(-1) ?? "")) return;
    sent.set(term, { words, had: having(term, words), changed: false, arrived: false });
    h.ui.echo.set(term, words);
  };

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

  /** What goes to a terminal goes one by one, after the take-over that is on its way. */
  const follow = (term: string, step: (was: Way) => Promise<Way>): void => {
    const asked = h.asked(term);
    const before = last.get(term) ?? (asked ? asked.then((ok): Way => (ok ? "ok" : "refused")) : Promise.resolve<Way>("ok"));
    const way = before.then(step);
    last.set(term, way);
    void way.then(() => {
      if (last.get(term) === way) last.delete(term);
      h.paint();
    });
  };
  /** A key with no words before it. Nothing comes back when it is lost: the person sees that nothing happened and presses again. Ctrl+C goes also when the command before it was lost. */
  const bare = (term: string, key: string): void =>
    follow(term, async (was) => {
      if (was === "refused" || (was === "lost" && key !== CTRL_C)) return was;
      const ok = await h.send(term, "", key);
      return ok ? was : "lost";
    });

  /** Commands reach a terminal one by one, in the order they were typed. When one fails, those waiting behind it are not sent: they may count on it. */
  const go = (term: string, box: HTMLInputElement, end: string): void => {
    const secret = dots.has(term);
    const line = box.value;
    const whole = !part.has(term);
    if (end === "\r") part.delete(term);
    else part.add(term);
    if (!line) return bare(term, end);
    const list = owed.get(term) ?? [];
    const again = !secret && list[0]?.words === line ? list.shift() : undefined;
    const at = again?.at ?? ++count;
    if (!again && list.length) over.set(term, at);
    box.value = "";
    tell(term);
    offer(term);
    mask();
    if (end === "\r" && !secret && !asks.has(term) && whole) show(term, line);
    follow(term, async (was): Promise<Way> => {
      if (was === "refused") {
        unshow(term);
        return was;
      }
      const ok = was === "ok" && (await h.send(term, line, end));
      const s = sent.get(term);
      if (s && s.words === line) {
        if (ok) s.arrived = true;
        else unshow(term);
        check(term);
      }
      if (over.get(term) === at) over.delete(term);
      const rest = (owed.get(term) ?? []).filter((o) => !ok || o.at > at);
      if (!ok) rest.push({ at, words: secret || asks.has(term) ? null : line });
      owed.set(term, rest.sort((a, b) => a.at - b.at));
      tell(term);
      offer(term);
      return ok ? "ok" : "lost";
    });
    if (sent.has(term)) h.paint(); // after follow: it has read whether control is still on its way
  };
  const interrupt = (term: string, box: HTMLInputElement): void => {
    // a lost command that was put in the line is thrown away with it; the next one comes
    const list = owed.get(term);
    if (list?.length && box.value !== "" && box.value === handed.get(term)) list.shift();
    box.value = "";
    part.delete(term);
    unshow(term);
    tell(term);
    offer(term);
    mask();
    bare(term, CTRL_C);
  };

  return {
    enter: (term, box) => go(term, box, "\r"),
    press: (term, box, key) => (key === CTRL_C ? interrupt(term, box) : go(term, box, key)),
    partly: (term) => part.has(term),
    cameBack: (term, box) => box.value !== "" && box.value === handed.get(term) && box.selectionStart === 0 && box.selectionEnd === box.value.length,
    mask,
    prompt(term, hidden) {
      if (hidden === undefined || hidden === asks.has(term)) return;
      if (hidden) {
        asks.add(term);
        unshow(term);
      } else asks.delete(term);
      offer(term);
      mask();
    },
    screen(term, lines) {
      const before = shown.get(term);
      shown.set(term, lines);
      const s = sent.get(term);
      if (s && before?.join("\n") !== lines.join("\n")) s.changed = true;
      check(term);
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
      part.delete(term);
      unshow(term);
      owed.delete(term);
      over.delete(term);
      tell(term);
      offer(term);
    },
    reset() {
      for (const m of [drafts, asks, dots, part, owed, handed, over, sent, shown, h.ui.unsent, h.ui.echo]) m.clear();
    },
  };
}
