// Typing shows before the server answers (ticket 611, DESIGN-FAST-FROM-FAR 2). Letters pressed are drawn at the cursor at once and the server's screen always wins.
// Nothing is guessed until the server has shown one of the person's own letters on that line, so a prompt that hides typing (a password) never shows a guess. Anything else that moves the line ends the guessing.

export interface Guessable {
  text: string;
  cols: number;
  rows: number;
  cursor: { x: number; y: number } | null;
  hidden: boolean;
}

/** A guess the server has not confirmed by now is taken away. */
export const GUESS_MS = 3000;

export interface TypingAhead {
  /** A key or a paste is on its way to the terminal. */
  type(k: { text: string } | { key: string } | { paste: string }): void;
  /** The screen to draw: the server's own, with the letters it has not shown yet. */
  show<S extends Guessable>(server: S): S;
  reset(): void;
}

/** `plain` takes the colours out of one captured line. */
export function typingAhead(plain: (line: string) => string, now: () => number): TypingAhead {
  let pending = "";
  let since = 0;
  let trusted = false;
  let last: Guessable | null = null;

  const reset = (): void => {
    pending = "";
    trusted = false;
  };
  const at = (s: Guessable): { lines: string[]; i: number; line: string; x: number; y: number } | null => {
    if (s.cursor === null) return null;
    const lines = s.text.split("\n");
    const i = Math.max(0, lines.length - s.rows) + s.cursor.y;
    return { lines, i, line: plain(lines[i] ?? ""), x: s.cursor.x, y: s.cursor.y };
  };
  const upTo = (line: string, x: number): string => line.padEnd(x).slice(0, x);

  /** A new screen from the server: what of our letters it shows now. */
  const seen = (s: Guessable): void => {
    const was = last === null ? null : at(last);
    last = s;
    const is = at(s);
    if (s.hidden || was === null || is === null || was.y !== is.y || upTo(was.line, was.x) !== upTo(is.line, was.x))
      return reset();
    const k = is.x - was.x;
    if (k === 0 && was.line === is.line) return;
    if (k <= 0 || k > pending.length || is.line.padEnd(is.x).slice(was.x, is.x) !== pending.slice(0, k))
      return reset();
    trusted = true;
    pending = pending.slice(k);
    since = now();
  };

  return {
    type(k) {
      // only plain letters have a place that can be known; Enter, an arrow, a paste and the rest change the line in ways only the server knows
      if (!("text" in k) || !/^[\x20-\x7e]+$/.test(k.text)) return reset();
      if (pending === "") since = now();
      pending += k.text;
    },
    show(server) {
      if (server !== last) seen(server);
      if (pending !== "" && now() - since >= GUESS_MS) reset();
      const c = at(server);
      if (!trusted || pending === "" || c === null || server.hidden) return server;
      // only at the end of a line: never over what stands right of the cursor
      if (c.line.length > c.x) return server;
      const add = pending.slice(0, Math.max(0, server.cols - 1 - c.x));
      c.lines[c.i] = `${c.lines[c.i] ?? ""}${" ".repeat(c.x - c.line.length)}\x1b[0m${add}`;
      return { ...server, text: c.lines.join("\n"), cursor: { x: c.x + add.length, y: c.y } };
    },
    reset,
  };
}
