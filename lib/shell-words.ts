// A command line read as a shell reads it, without running it: each simple command as its words, with quotes and backslashes taken off. What stands in $( ), backticks and brackets is a command of its own.
export interface Simple {
  words: string[];
  /** Something is piped or read into it. */
  input: boolean;
  /** The text of a here-document, when that is what it reads. */
  heredoc?: string;
  /** The texts of the `$( )` and `<( )` that stand in its words, where a word only shows `$(…)` or `<(…)`. */
  made?: string[];
}

const MAX_COMMANDS = 500;
const MAX_NESTED = 8;

/** The end of a `$(` or `(` that opens before `from`, quotes skipped; -1 when it never closes. */
function closing(s: string, from: number, depth = 0): number {
  let open = 1;
  let quoted = false;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (quoted) {
      if (c !== "$" || s[i + 1] !== "(") continue;
      i = depth > MAX_NESTED ? -1 : closing(s, i + 2, depth + 1);
      if (i < 0) return -1;
    } else if (c === "'") {
      i = s[i - 1] === "$" ? decoded(s, i).end : s.indexOf("'", i + 1);
      if (i < 0) return -1;
    } else if (c === "(") open++;
    else if (c === ")" && --open === 0) return i;
  }
  return -1;
}

const LETTERS: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v" };
/** What `$'...'` says, with the quote at `from`: \x73 is an s. The end is -1 when it never closes. */
function decoded(s: string, from: number): { text: string; end: number } {
  let text = "";
  for (let i = from + 1; i < s.length; i++) {
    if (s[i] === "'") return { text, end: i };
    if (s[i] !== "\\") {
      text += s[i]!;
      continue;
    }
    const code = /^\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3}))/.exec(s.slice(i, i + 10));
    if (code) {
      const n = code[4] ? Number.parseInt(code[4], 8) & 255 : Number.parseInt((code[1] ?? code[2] ?? code[3])!, 16);
      text += n > 0x10ffff ? "?" : String.fromCodePoint(n);
      i += code[0].length - 1;
    } else {
      i++;
      text += LETTERS[s[i] ?? ""] ?? s[i] ?? "";
    }
  }
  return { text, end: -1 };
}

/** The end of a sum, `(( ))`, whose first bracket stands at `from`; -1 when it is not one. */
function sumEnd(s: string, from: number): number {
  if (s[from] !== "(" || s[from + 1] !== "(") return -1;
  const inner = closing(s, from + 2);
  return inner >= 0 && s[inner + 1] === ")" ? inner + 1 : -1;
}

/** Text that is no command itself (a sum, a list, a here-document): only what stands in its `$( )` and backticks runs. */
function nested(s: string, out: Simple[], depth: number, quotes: boolean): boolean {
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (c === "'" && quotes && !quoted) {
      i = s.indexOf("'", i + 1);
      if (i < 0) return false;
    } else if (c === "`" || ((c === "$" || (c === "<" && quotes)) && s[i + 1] === "(" && sumEnd(s, i + 1) < 0)) {
      const from = c === "`" ? i + 1 : i + 2;
      const end = c === "`" ? s.indexOf("`", from) : closing(s, from);
      if (end < 0 || !read(s.slice(from, end), out, depth + 1)) return false;
      i = end;
    }
  }
  return true;
}

/** Every simple command in the line. Null when it cannot be read: a quote or bracket that never closes, or far too much of it. */
export function commandsOf(line: string): Simple[] | null {
  const out: Simple[] = [];
  return read(line, out, 0) ? out : null;
}

/** Words after which a command, or a value for a name, still begins. */
const STILL_FIRST = /^(if|then|else|elif|do|while|until|!|\{|time|[A-Za-z_]\w*\+?=[\s\S]*)$/;
const NAMES = /^(read|mapfile|readarray|getopts|unset|for|select|let|printf|export|declare|local|typeset|readonly)$/;

function read(s: string, out: Simple[], depth: number): boolean {
  if (depth > MAX_NESTED) return false;
  const vars = new Map<string, string>();
  let cur: Simple = { words: [], input: false };
  let word: string | null = null;
  let skip = false; // the next word is a file of a redirect
  let here = false; // the next word is the text of a <<<
  let open = 0; // brackets that stand open here
  let choice = false; // a `case` was seen: its patterns end in a bracket and are no commands
  let line: Simple[] = []; // the commands since the last ; or line end
  const waiting: { end: string; plain: boolean; of: Simple }[] = [];
  const endWord = (): void => {
    if (word === null) return;
    if (here) cur.heredoc = word;
    else if (!skip) {
      const set = /^([A-Za-z_]\w*)(\+?)=([\s\S]*)$/.exec(word);
      if (set && cur.words.every((x) => STILL_FIRST.test(x))) vars.set(set[1]!, `${set[2] ? (vars.get(set[1]!) ?? "$") : ""}${set[3]!}`);
      if (word === "case") choice = true;
      cur.words.push(word);
    }
    skip = here = false;
    word = null;
  };
  /** A name that gets its value from somewhere else is no longer what this line set it to. */
  const forget = (words: readonly string[]): void => {
    const at = words.findIndex((x) => !STILL_FIRST.test(x));
    if (at < 0 || !NAMES.test(words[at]!)) return;
    for (const x of words.slice(at + 1)) {
      const name = /^([A-Za-z_]\w*)(=[\s\S]*)?$/.exec(x);
      if (name?.[2] !== undefined) vars.set(name[1]!, name[2].slice(1));
      else if (name && !/^(export|readonly)$/.test(words[at]!)) vars.delete(name[1]!);
    }
  };
  const endCommand = (piped: boolean): void => {
    endWord();
    skip = here = false;
    if (cur.words.length > 0) {
      out.push(cur);
      line.push(cur);
      forget(cur.words);
    }
    cur = { words: [], input: piped };
  };
  /** The end of a pattern in a `case`: what stood there was no command. */
  const endPattern = (): void => {
    endCommand(false);
    for (const c of line) if (!c.words.includes("case")) out.splice(out.indexOf(c), 1);
  };
  /** A `$( )` or `<( )` whose text begins at `from`: a command of its own. Returns its end, or -1. */
  const inner = (from: number, sign: string): number => {
    const end = closing(s, from);
    const text = s.slice(from, end);
    // the bracket after a pattern of a `case` would be taken for the end
    if (end < 0 || /(^|[\s;&|(])case\s/.test(text) || !read(text, out, depth + 1)) return -1;
    (cur.made ??= []).push(text);
    word = `${word ?? ""}${sign}(…)`;
    return end;
  };
  /** A $ at i: its value when this line set it, a command of its own when it is one. Returns where to go on, or -1. */
  const dollar = (i: number, quoted: boolean): number => {
    const sum = sumEnd(s, i + 1);
    if (sum > 0) {
      word = `${word ?? ""}$`;
      return nested(s.slice(i + 3, sum - 1), out, depth, false) ? sum : -1;
    }
    if (s[i + 1] === "(") return inner(i + 2, "$");
    const m = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/.exec(s.slice(i, i + 200));
    const value = m ? vars.get(m[1] ?? m[2]!) : undefined;
    if (!m || value === undefined) {
      word = `${word ?? ""}$`;
      return i;
    }
    if (value.length > 2000 || (word?.length ?? 0) > 20_000) return -1;
    const parts = quoted ? [value] : value.split(/\s+/);
    parts.forEach((p, k) => {
      if (k > 0) endWord();
      word = (word ?? "") + p;
    });
    return i + m[0].length - 1;
  };
  const tick = (i: number): number => {
    const end = s.indexOf("`", i + 1);
    if (end < 0 || !read(s.slice(i + 1, end), out, depth + 1)) return -1;
    (cur.made ??= []).push(s.slice(i + 1, end));
    word = `${word ?? ""}$(…)`;
    return end;
  };
  for (let i = 0; i < s.length; i++) {
    if (out.length > MAX_COMMANDS) return false;
    const c = s[i]!;
    if (c === "\\") {
      if (s[i + 1] !== "\n") word = (word ?? "") + (s[i + 1] ?? "");
      i++;
    } else if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0) return false;
      word = (word ?? "") + s.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      word ??= "";
      for (i++; s[i] !== '"'; i++) {
        if (i >= s.length) return false;
        if (s[i] === "\\" && /["\\$`\n]/.test(s[i + 1] ?? "")) word += s[++i] === "\n" ? "" : s[i]!;
        else if (s[i] === "$" || s[i] === "`") {
          i = s[i] === "$" ? dollar(i, true) : tick(i);
          if (i < 0) return false;
        } else word += s[i]!;
      }
    } else if (c === "$" || c === "`") {
      if (c === "$" && s[i + 1] === "'") {
        const { text, end } = decoded(s, i + 1);
        if (end < 0) return false;
        word = (word ?? "") + text;
        i = end;
        continue;
      }
      if (c === "$" && s[i + 1] === '"') continue;
      i = c === "$" ? dollar(i, false) : tick(i);
      if (i < 0) return false;
    } else if (c === "#" && word === null) {
      while (i + 1 < s.length && s[i + 1] !== "\n") i++;
    } else if (c === "\n") {
      endCommand(false);
      line = [];
      for (const h of waiting.splice(0)) {
        const text: string[] = [];
        for (;;) {
          if (i + 1 >= s.length) break;
          let nl = s.indexOf("\n", i + 1);
          if (nl < 0) nl = s.length;
          const l = s.slice(i + 1, nl);
          i = nl;
          if (l.replace(/^\t+/, "") === h.end) break;
          text.push(l);
        }
        h.of.heredoc = text.join("\n");
        if (h.plain && !nested(h.of.heredoc, out, depth, false)) return false;
      }
    } else if (/\s/.test(c)) endWord();
    else if (c === "<") {
      endWord();
      cur.input = true;
      if (s[i + 1] === "(") {
        i = inner(i + 2, "<");
        if (i < 0) return false;
        continue;
      }
      const doc = /^<<-?\s*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s;&|<>()]+))/.exec(s.slice(i, i + 200));
      if (s.startsWith("<<<", i)) {
        i += 2;
        here = true;
        continue;
      }
      if (doc) {
        waiting.push({ end: (doc[1] ?? doc[2] ?? doc[3])!, plain: doc[3] !== undefined && !doc[0].includes("\\"), of: cur });
        i += doc[0].length - 1;
        continue;
      }
      skip = true;
    } else if (c === ">") {
      if (/^\d+$/.test(word ?? "")) word = null;
      endWord();
      if (s[i + 1] === ">" || s[i + 1] === "|") i++;
      if (s[i + 1] === "&") i++;
      skip = s[i + 1] !== "(";
    } else if (c === "&" && s[i + 1] === ">") endWord();
    else if (c === "|") {
      const or = s[i + 1] === "|";
      if (or || s[i + 1] === "&") i++;
      endCommand(!or);
    } else if (c === "(") {
      // a list of values, `x=(a b)`, and a sum, `((a + 1))`, are no commands
      const list = /^[A-Za-z_]\w*(\[[^\]]*\])?\+?=$/.test(word ?? "");
      const sum = word === null ? sumEnd(s, i) : -1;
      const text = s.slice(i + 2, sum - 1);
      // a plain sh takes (( )) for two brackets, so what reads as a program with its words is read as one
      if (list || (sum > 0 && !/[\w"'}]\s+(--?[A-Za-z]|[\w"'$/.])|^\s*[\w./-]+\s*$/.test(text))) {
        const end = list ? closing(s, i + 1) : sum;
        if (end < 0 || !nested(list ? s.slice(i + 1, end) : text, out, depth, list)) return false;
        word = `${word ?? ""}$`;
        i = end;
        if (!list && cur.words.every((x) => STILL_FIRST.test(x))) word = "true";
        continue;
      }
      open++;
      endCommand(cur.input && cur.words.length === 0 && word === null); // what is piped into a bracket goes to what stands in it
    } else if (c === ")") {
      if (open > 0) open--;
      else if (choice) {
        endPattern();
        line = [];
        continue;
      }
      endCommand(false);
    } else if (c === ";" || c === "&") {
      endCommand(false);
      line = [];
    }
    else word = (word ?? "") + c;
  }
  endCommand(false);
  return true;
}
