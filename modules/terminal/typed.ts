// What an agent types into an open terminal is judged like a command it runs (guard, 29 Dec 2026): when Enter comes, the whole line, also one typed in pieces, goes through the same list, rules and
// Gate as terminal.command.check. An agent sends only plain characters, Enter and Ctrl-C: with nothing that edits a line, what is judged is what the shell has. A line taken from history is not entered. What is typed is kept in memory only; the database notes just that a line is half typed,
// so a restart in the middle of one does not let the rest through unread.
import { commandCheck } from "./command-allow.ts";
import { raise } from "./projections.ts";
import type { Db, TermCtx } from "./projections.ts";
import { MAX_COMMAND_CHARS, isDangerous, outwardOf } from "./risk.ts";

export interface Line {
  /** Lines already entered since the last yes or Ctrl-C: a command may go on over several. */
  script: string;
  /** Typed and not entered yet. */
  line: string;
  /** Something was done that leaves what is on the line unknown. */
  unread: boolean;
  /** What Ctrl-C was to clear. A shell or a program can ignore Ctrl-C, so the next Enter is judged with it too. */
  dropped: string;
}
const EMPTY: Line = { script: "", line: "", unread: false, dropped: "" };

export const UNREAD_WORDS = "This line cannot be checked, so Enter is not pressed. Press Ctrl-C, then type the whole command out, without the history.";

const UNSENT_WORDS = "Only plain text, Enter and Ctrl-C are sent, so that each command can be checked. Type the whole command out and press Enter.";
const LONG_WORDS = "This command is too long to check as a whole, so it is not entered. Put it in a file and run the file.";
export const KEYS_WORDS = "This would change what the keys of the terminal do, and then what is typed could not be checked. A person can type it.";

const unsent = (c: string): boolean => c !== "\r" && c !== "\n" && c !== "\x03" && (c < " " || (c >= "\x7f" && c <= "\x9f"));
/** !!, !-2, !name, !* and ^a^b take words from the history, which are not the words that were typed. */
const fromHistory = (line: string): boolean => /(?<![\\$[{])!(?![\s=('"]|$)/.test(line) || line.startsWith("^");
/** What is kept: what goes on with the next line, or is typed and not entered. */
const standing = (s: Line): string => (goesOn(s.script) ? s.script : "") + s.line;
/** The newest whole lines that fit: older ones have run. */
const newest = (s: string): string => (s.length <= KEPT ? s : s.slice(s.indexOf("\n", s.length - KEPT) + 1));
const KEPT = MAX_COMMAND_CHARS / 2;

/** Does this change the erase keys or the key bindings (stty, bind, set -o vi)? Read with the quotes taken out, so a split name is still seen. */
export function changesKeys(command: string): boolean {
  const s = command.replace(/['"\\]/g, "");
  return (
    /\bstty\b[^;&|\n]*(?<![\w-])-?(erase|werase|kill|lnext|rprnt|eol2?|intr|quit|eof|susp|start|stop|swtch|icanon|raw|cooked|cbreak)\b/.test(s) ||
    /(^|[;&|({`\n]|\bbuiltin |\bcommand |-c )\s*bind\s+(?!-[lpPsSvVX]\b)/.test(s) ||
    /\bset\s+[-+]o\s+(vi|emacs)\b/.test(s)
  );
}

/** `entered`: the text this data puts Enter after, or null when it presses no Enter. `refused`: it would enter a line nobody can read. */
export function feed(before: Line, data: string): { next: Line; entered: string | null; refused: boolean; cancelled: boolean } {
  let { script, line, unread, dropped } = before;
  const entered: string[] = [];
  // Ctrl-C came after the last Enter: nothing is left to go on
  let cancelled = false;
  for (const c of data.replace(/\r\n/g, "\r")) {
    if (c === "\r" || c === "\n") {
      if (unread || fromHistory(line)) return { next: before, entered: null, refused: true, cancelled };
      entered.push(line);
      line = "";
      cancelled = false;
    } else if (c === "\x03") {
      dropped += standing({ script: entered.length === 0 ? script : script + entered.join("\n") + "\n", line, unread, dropped });
      (script = ""), (line = ""), (unread = false);
      // what was entered before it in the same piece has already run, so it is still judged
      cancelled = true;
    } else line += c;
  }
  const all = entered.length === 0 ? null : entered.join("\n");
  return { next: { script, line, unread, dropped }, entered: all, refused: false, cancelled };
}

/** May more come that belongs to what was already entered: an open quote or bracket, a trailing \\, | or &&, a here-document without its last line. */
function goesOn(script: string): boolean {
  if (/(\||&&)[ \t]*\n$/.test(script)) return true;
  let quote = "";
  let open = 0;
  for (let i = 0; i < script.length; i++) {
    const c = script[i]!;
    if (c === "\\" && quote !== "'") {
      if (script[i + 1] === "\n" && i + 2 >= script.length) return true;
      i++;
    } else if (quote !== "") {
      if (c === quote) quote = "";
    } else if (c === "'" || c === '"' || c === "`") quote = c;
    else if (c === "#" && /^[\s;&|(]?$/.test(script[i - 1] ?? "")) i = script.indexOf("\n", i) < 0 ? script.length : script.indexOf("\n", i) - 1;
    else if (c === "(" || (c === "{" && /\s/.test(script[i + 1] ?? ""))) open++;
    else if (c === ")" || (c === "}" && /[\s;]/.test(script[i - 1] ?? ""))) open--;
  }
  const unfinished = [...script.matchAll(/(?<!<)<<-?[ \t]*(["']?)\\?(\w+)\1/g)].some((m) => !new RegExp(`\n\t*${m[2]}\n`).test(script.slice(m.index)));
  return quote !== "" || open > 0 || unfinished;
}
const halfTyped = (s: Line): boolean => s.unread || s.dropped !== "" || s.line !== "" || goesOn(s.script);

const SCHEMA = "CREATE TABLE IF NOT EXISTS terminal_line_open (terminal_id TEXT PRIMARY KEY)";
const lines = new Map<string, Line>();
const queue = new Map<string, Promise<unknown>>();

function load(db: Db, id: string): Line {
  db.run(SCHEMA);
  const known = lines.get(id);
  if (known !== undefined) return known;
  // nothing in memory and a line noted as half typed: the server restarted in the middle of it
  const open = db.all("SELECT 1 FROM terminal_line_open WHERE terminal_id = ?", id).length > 0;
  return open ? { ...EMPTY, unread: true } : EMPTY;
}
function save(db: Db, id: string, s: Line): void {
  db.run(SCHEMA);
  lines.set(id, s);
  if (halfTyped(s)) db.run("INSERT OR IGNORE INTO terminal_line_open (terminal_id) VALUES (?)", id);
  else db.run("DELETE FROM terminal_line_open WHERE terminal_id = ?", id);
}

/** Ctrl-C from the interrupt button: the line is kept aside, since a shell can ignore it. */
export const lineCleared = (db: Db, id: string): void => {
  const s = load(db, id);
  save(db, id, { ...EMPTY, dropped: (s.dropped + standing(s)).slice(-KEPT) });
};
/** A person typed: if they did not end with Enter, what stands there is not something the agent typed. */
export const personTyped = (db: Db, id: string, ended: boolean): void => save(db, id, ended ? EMPTY : { ...EMPTY, unread: true });
/** True when a command typed now would be added to a line that is already there. */
export const lineOpen = (db: Db, id: string): boolean => halfTyped(load(db, id));

/** An agent's keystrokes: judged first, then `send`. One batch at a time for a terminal, so two pieces cannot pass each other. `folder`: where the shell is now, asked only when Enter is pressed. */
export function agentTypes(ctx: TermCtx, id: string, data: string, send: () => Promise<void>, folder: () => Promise<string | undefined> = async () => undefined): Promise<void> {
  const mine = (queue.get(id) ?? Promise.resolve()).then(async () => {
    const no = (words: string, reason: string): never => raise(ctx, "validation.precondition_failed", words, { reason, terminalId: id });
    if ([...data].some(unsent)) no(UNSENT_WORDS, "key_unchecked");
    const before = load(ctx.db, id);
    const r = feed(before, data);
    if (r.refused) no(UNREAD_WORDS, "line_unread");
    let { script, dropped } = r.next;
    if (dropped.length + script.length + r.next.line.length > KEPT && (goesOn(script) || dropped !== "")) no(LONG_WORDS, "line_too_long");
    if (r.entered !== null) {
      const own = isDangerous(r.entered) || outwardOf(r.entered) !== null;
      const whole = script + r.entered;
      // the same words with what an ignored Ctrl-C would have left in front of them
      const kept = dropped + whole;
      if (changesKeys(whole) || changesKeys(kept)) no(KEYS_WORDS, "keys_changed");
      const risky = (s: string): boolean => isDangerous(s) || outwardOf(s) !== null;
      const stuck = dropped !== "" && risky(kept) && !risky(whole);
      // the person is asked about the new words when they are what is dangerous, else about everything they complete
      const command = stuck ? kept : own ? r.entered : whole;
      if (command.trim() !== "") await commandCheck(ctx, { command, folder: await folder() });
      // after a command a person was asked about, the next one is judged on its own
      const asked = own || risky(whole);
      // kept while it goes on, so the next piece is read together with it
      script = r.cancelled || (asked && !goesOn(whole + "\n")) ? "" : whole + "\n";
      if (goesOn(script) && script.length > KEPT) no(LONG_WORDS, "line_too_long");
      script = newest(script);
      // Enter submits whatever stood there, so nothing is left aside (unless Ctrl-C came after it)
      if (!r.cancelled) dropped = "";
    }
    // noted before it is typed: a stop between the two leaves the line marked, never forgotten
    save(ctx.db, id, { ...r.next, script, dropped });
    try {
      await send();
    } catch (e) {
      save(ctx.db, id, { ...EMPTY, unread: true });
      throw e;
    }
  });
  queue.set(id, Promise.allSettled([mine])); // only orders the next one; the caller of `mine` still gets its error
  return mine;
}

/** For tests: what a restart forgets. */
export const forgetTyped = (): void => void (lines.clear(), queue.clear());
