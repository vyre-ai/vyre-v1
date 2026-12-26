// Which keys go to the terminal itself instead of into the line, and the characters a real terminal sends for them.
const NAMED: Readonly<Record<string, string>> = {
  Tab: "\t",
  Escape: "\x1b",
  ArrowUp: "\x1b[A",
  ArrowDown: "\x1b[B",
};
/** They move or delete inside the line while something stands in it. */
const IN_THE_LINE: Readonly<Record<string, string>> = {
  ArrowRight: "\x1b[C",
  ArrowLeft: "\x1b[D",
  Home: "\x1b[H",
  End: "\x1b[F",
  Backspace: "\x7f",
  Delete: "\x1b[3~",
};
export const CTRL_C = "\x03";

/** What the line holds when the key is pressed. */
export interface Hold {
  empty: boolean;
  /** The terminal already has the first part of this command. */
  partly: boolean;
  /** Something is marked, and Ctrl+C copies on this computer. */
  copies: boolean;
}

/** The characters for the terminal; null when the key belongs to the line, the browser or the app. Shift+Tab stays the way out for who works without a mouse. */
export function terminalKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, hold: Hold): string | null {
  if (e.metaKey || e.altKey || e.shiftKey) return null;
  if (e.ctrlKey) {
    const k = e.key.toLowerCase();
    if (!/^[a-z]$/.test(k) || k === "v" || (k === "c" && hold.copies)) return null;
    return String.fromCharCode(k.charCodeAt(0) - 96);
  }
  const named = NAMED[e.key];
  if (named !== undefined) return named;
  const inside = IN_THE_LINE[e.key];
  if (inside === undefined) return null;
  return hold.empty || (hold.partly && e.key !== "Backspace" && e.key !== "Delete") ? inside : null;
}
