// What a command can do before it runs (rc.8): read-only (green), changes something (amber), destructive or elevated (red). The person sees the dot before a command runs; red always asks.
// It sits on the person's own rules (judge) and never loosens them: a deny rule reads red, an ask rule reads at least amber, and an allow rule never makes a risky command look safer than what it is.
import { commandAsks, onlyLooksRemotely } from "../../lib/command-asks.ts";
import { judge, segmentsOf } from "./projections.ts";
import type { Rules, Verdict } from "./projections.ts";

export type Risk = "read" | "change" | "danger";
const RANK: Readonly<Record<Risk, number>> = { read: 0, change: 1, danger: 2 };
export const worse = (a: Risk, b: Risk): Risk => (RANK[a] >= RANK[b] ? a : b);

/** Commands that only look: no flag turns them into a change except where listed in READ_UNLESS. */
const READ = new Set([
  "ls",
  "ll",
  "cat",
  "pwd",
  "echo",
  "printf",
  "head",
  "tail",
  "wc",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "which",
  "whoami",
  "date",
  "df",
  "du",
  "ps",
  "uname",
  "env",
  "printenv",
  "hostname",
  "id",
  "getent",
  "file",
  "stat",
  "tree",
  "less",
  "more",
  "sort",
  "uniq",
  "diff",
  "cmp",
  "basename",
  "dirname",
  "realpath",
  "readlink",
  "uptime",
  "free",
  "top",
  "htop",
  "lsof",
  "ping",
  "dig",
  "nslookup",
  "type",
  "man",
  "history",
  "true",
  "false",
  "test",
  "cd",
]);
/** A read command that changes something with one of these (find -delete, sed -i, tee, a redirect). */
const READ_UNLESS: ReadonlyArray<[string, RegExp]> = [
  ["find", /\s-(delete|exec|execdir|ok)\b/],
  ["sort", /\s-o\b/],
  ["tee", /./],
  ["sed", /\s-i\b/],
];
const GIT_READ = new Set([
  "status",
  "log",
  "diff",
  "show",
  "branch",
  "remote",
  "blame",
  "describe",
  "rev-parse",
  "ls-files",
  "config",
  "tag",
  "stash list",
  "shortlog",
]);
const SUB_READ: Readonly<Record<string, ReadonlySet<string>>> = {
  npm: new Set(["ls", "list", "view", "outdated", "audit", "-v", "--version", "config"]),
  pnpm: new Set(["ls", "list", "why", "outdated", "-v"]),
  yarn: new Set(["list", "why", "info", "-v"]),
  node: new Set(["-v", "--version", "-p"]),
  docker: new Set(["ps", "images", "logs", "inspect", "version", "info", "stats", "top", "port", "diff", "history"]),
  kubectl: new Set(["get", "describe", "logs", "top", "version", "explain", "config"]),
  systemctl: new Set(["status", "list-units", "is-active", "is-enabled", "show"]),
  brew: new Set(["list", "info", "search", "outdated", "--version"]),
  pip: new Set(["list", "show", "freeze", "--version"]),
  cargo: new Set(["--version", "tree", "metadata"]),
};

const DANGER: ReadonlyArray<RegExp> = [
  /(^|[\s;&|])sudo\b/,
  /(^|[\s;&|])su(\s|$)/,
  /(^|[\s;&|])doas\b/,
  /\bmkfs(\.\w+)?\b/,
  /\bfdisk\b|\bparted\b|\bwipefs\b|\bshred\b/,
  /\b(shutdown|reboot|halt|poweroff|init\s+[06])\b/,
  /\bchmod\s+(-\w+\s+)?[0-7]*777\b/,
  /\bgit\s+reset\s+--hard\b/,
  /\bgit\s+clean\s+-[a-zA-Z]*f/,
  /\bgit\s+(checkout|restore)\s+(--\s+)?\.(\s|$)/,
  /\b(drop\s+(database|table|schema)|truncate\s+table)\b/i,
  /\bdocker\s+(system\s+prune|volume\s+(rm|prune))\b/,
  /\bkubectl\s+(delete|drain|cordon)\b/,
  /\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/,
  /:\(\)\s*\{/,
  />\s*\/dev\/(sd|nvme|disk|hd)/,
  /\b(iptables|ufw|nft)\b/,
  /\bcrontab\s+-r\b/,
  // `passwd` is red as a command (it changes a password); as a word after getent, cat or grep it only reads the user database
  /\bvisudo\b|\buserdel\b|\bdeluser\b/,
  /\bkill\s+-9\s+(-1|1)\b|\bkillall\b|\bpkill\s+-9\b/,
  /\bsystemctl\s+(stop|disable|mask)\b/,
];

/** A command, and what makes it red anywhere after it in the same part of the line. Looked for in two steps, so a long line of the same word is read once and not once for each word. */
const DANGER_WITH: ReadonlyArray<readonly [RegExp, RegExp]> = [
  // rm is red when it is recursive (an r or R in any of its flag groups, or --recursive) or names a bare /, ~ or $HOME. -f alone is not: it deletes what a plain rm deletes (release gate, 12 Nov)
  // GNU rm takes any unique prefix of --recursive (--r, --rec). The rm is a word of its own, so docker's --rm is not it.
  [/(?<![-\w])rm(?=\s)/, /\s(-(?=[a-zA-Z]*[rR])[a-zA-Z]+|--r[a-z]*)(?![a-zA-Z0-9-])|\s(\/|~|\$HOME)(\s|$)/],
  // git rm --force drops uncommitted changes, the same loss as git checkout -- . (a plain git rm keeps them in history)
  [/\bgit\s+rm\b/, /\s(-(?=[a-zA-Z]*f)[a-zA-Z]+|--force)(\s|$)/],
  [/\bdd(?=\s)/, /\bof=/],
  [/\b(chmod|chown|chgrp)(?=\s)/, /-[a-zA-Z]*R/],
  [/\bgit\s+push\b/, /--force\b|\s-f\b/],
  [/\b(docker|podman)\s+((container|image|compose)\s+)?(rm|rmi)(?=\s)/, /\s(-(?=[a-zA-Z]*f)[a-zA-Z]+|--force)\b/],
];
const dangerWith = (command: string): boolean =>
  command.split(/[|;&]/).some((part) =>
    DANGER_WITH.some(([name, red]) => {
      const at = name.exec(part);
      return at !== null && red.test(part.slice(at.index + at[0].length));
    }),
  );

const words = (p: string): string[] =>
  p
    .trim()
    .split(/\s+/)
    .filter((x) => x !== "");

/** The risk of one simple command (no pipes or lists). */
function partRisk(p: string): Risk {
  const w = words(p);
  // leading VAR=value assignments and `env`/`command`/`time` wrappers do not change what the command is
  while (
    w.length > 0 &&
    (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!) || ["env", "command", "time", "nice", "nohup"].includes(w[0]!))
  )
    w.shift();
  const first = w[0];
  if (first === undefined) return "read";
  // a redirect to a file is a write; /dev/null is not
  if (/(^|[^>&0-9])>{1,2}\s*(?!\/dev\/null\b|&)\S/.test(p)) return "change";
  const unless = READ_UNLESS.find(([n]) => n === first);
  if (unless && unless[1].test(p)) return "change";
  if (READ.has(first)) return "read";
  if (first === "git") {
    const sub = w.slice(1).find((x) => !x.startsWith("-")) ?? "";
    return GIT_READ.has(sub) &&
      !(sub === "branch" && /\s-[dDmM]\b|\s--(delete|move)\b/.test(p)) &&
      !(sub === "tag" && /\s-[dfa]\b/.test(p)) &&
      !(
        sub === "config" &&
        !/--(get|list)\b|-l\b/.test(p) &&
        !(
          /^config$/.test(w[1] ?? "") &&
          w.slice(2).filter((x) => !x.startsWith("-")).length === 1 &&
          !/--(unset|add|replace-all|edit|set)|-e\b/.test(p)
        )
      )
      ? "read"
      : "change";
  }
  const reads = SUB_READ[first];
  if (reads && reads.has(w.find((x, i) => i > 0 && (!x.startsWith("-") || x === "-v" || x === "--version")) ?? ""))
    return "read";
  return "change";
}

/** The risk of a command line: the worst of its parts, and red when any pattern of the destructive list shows anywhere in it (a pipe into a shell, a forced push). */
export function riskOf(command: string): Risk {
  // a run of spaces reads as one, so a long one costs nothing
  const whole = command.trim().replace(/\s+/g, (gap) => (gap.includes("\n") ? "\n" : " "));
  if (whole === "") return "read";
  if (DANGER.some((re) => re.test(whole)) || dangerWith(whole) || passwdCommand(whole)) return "danger";
  return segmentsOf(whole).reduce<Risk>((r, p) => worse(r, partRisk(p)), "read");
}

export interface Judged {
  risk: Risk;
  verdict: Verdict["verdict"];
  entry?: string;
  why: string;
}

/**
 * What the person is shown for a command, over their rules. A deny rule is red and stays denied. An ask rule reads at least amber. Red always asks: an allow rule, or no rule, still ends in "ask".
 * Nothing here turns a deny or an ask into an allow.
 */
export function judged(rules: Rules, command: string): Judged {
  const base = riskOf(command);
  const v = judge(rules, command);
  if (v.verdict === "deny")
    return {
      risk: "danger",
      verdict: "deny",
      ...(v.entry === undefined ? {} : { entry: v.entry }),
      why: "A rule of yours never allows it",
    };
  const risk = v.verdict === "ask" ? worse(base, "change") : base;
  if (risk === "danger")
    return {
      risk,
      verdict: "ask",
      ...(v.entry === undefined ? {} : { entry: v.entry }),
      why: "Destructive or elevated: always asks",
    };
  return {
    risk,
    verdict: v.verdict,
    ...(v.entry === undefined ? {} : { entry: v.entry }),
    why: risk === "read" ? "Only reads" : "Changes something",
  };
}

/** The longest command the terminal takes, and the longest one the checks read. */
export const MAX_COMMAND_CHARS = 20_000;
/** How many times a value may use another one before nobody can say what the command is. */
const MAX_NESTED = 20;

/**
 * The command with the values sent beside it filled in where it uses them, so what is judged is what runs. A value may use another one; one that names itself ends.
 * Null when it cannot be read whole: it is or gets too long, its values go too deep, or it uses one in a way not read here. It is measured while it is filled in, so a short call cannot grow and hold up the server.
 */
export function withValues(command: string, env: unknown): string | null {
  const text = filledIn(command, env);
  return text === null || usesUnread(text, Object.keys((env ?? {}) as object)) ? null : text;
}

/** Values the shell, git or another program runs or loads by itself, whatever the command says. */
const RUN_BY_PROGRAMS =
  /^(PATH|IFS|ENV|SHELL|SHELLOPTS|BASHOPTS|BASH_ENV|PS4|PROMPT_COMMAND|LD_\w+|DYLD_\w+|GIT_(?!AUTHOR_|COMMITTER_)\w+|\w*(PAGER|EDITOR|VISUAL|BROWSER|ASKPASS|_COMMAND|_RSH)|LESSOPEN|LESSCLOSE|NODE_OPTIONS|PYTHONPATH|PYTHONSTARTUP|PERL5\w+|RUBYOPT|RUBYLIB|MAKEFLAGS|JAVA_TOOL_OPTIONS|npm_config_\w+)$/i;
/** Asking the system for the values while the command runs, or for one whose name is itself a value. */
const ASKS_FOR_VALUES = /\$\{!|\bprintenv\b|environ\b|\bprocess\.env\b|\benv\s*($|[|;&)`"'<>])|\b(export|declare|typeset)\s+-p/;

/** Is a value still used here in a way that was not filled in: a part of it, a fallback, its name handed to something that looks it up. */
function usesUnread(text: string, names: readonly string[]): boolean {
  if (names.length === 0) return false;
  if (names.some((n) => !/^[A-Za-z_]\w*$/.test(n) || RUN_BY_PROGRAMS.test(n)) || ASKS_FOR_VALUES.test(text)) return true;
  // what stands plainly was filled in; one that is left only names itself
  const left = new Set(text.replace(/\$(?:\{[A-Za-z_]\w*\}|[A-Za-z_]\w*)/g, " ").match(/\w+/g));
  return names.some((n) => left.has(n));
}

function filledIn(command: string, env: unknown): string | null {
  if (command.length > MAX_COMMAND_CHARS) return null;
  const values = new Map(Object.entries((env ?? {}) as Record<string, unknown>));
  let text = command;
  for (let round = 0; round <= values.size; round++) {
    let size = text.length;
    let over = false;
    const next = text.replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (whole, a?: string, b?: string) => {
      const value = values.get(a ?? b ?? "");
      if (over || typeof value !== "string") return whole;
      size += value.length - whole.length;
      over = size > MAX_COMMAND_CHARS;
      return over ? whole : value;
    });
    if (over) return null;
    if (next === text) return text;
    if (round >= MAX_NESTED) return null;
    text = next;
  }
  return text;
}

/** The Gate's condition on terminal.run: an agent's red command is held for a yes, in every mode. One too long to read counts as red. */
export const isDangerous = (command: string | null): boolean => {
  if (command === null || command.length > MAX_COMMAND_CHARS || riskOf(command) === "danger") return true;
  // the shared list; a push and another computer are held as what they send out (outwardOf), where a person's rule for that place counts
  const asks = commandAsks(command);
  return asks !== null && asks.kind !== "push" && asks.kind !== "remote";
};

// ---- commands that go outward (chat design, hole 4) ----

export interface Outward {
  act: "send" | "post" | "push_protected";
  targets: string[];
}

const hostOf = (raw: string): string => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
};
const hostsIn = (p: string): string[] => [
  ...new Set([...p.matchAll(/\bhttps?:\/\/[^\s'"]+/gi)].map((m) => hostOf(m[0]))),
];
const repoFlag = (p: string): string[] => {
  const m = /(?:^|\s)(?:--repo|-R)[\s=]+(\S+)/.exec(p);
  return m ? [m[1]!.toLowerCase()] : [];
};
const CURL_SENDS =
  /\s(-d|--data\S*|--json|-F|--form\S*|-T|--upload-file|-[a-zA-Z]*[dFT])(\s|=|$)|\s(-X|--request)[\s=]*['"]?(POST|PUT|PATCH|DELETE)\b/;

/** The words of a command line as a shell would split them into names: quotes, a backslash, brackets, braces, backticks, `$(`, `=` and the separators are not part of a name. */
const nameTokens = (c: string): string[] => c.split(/[\s;&|(){}`'"\\!=<>,$]+/).filter((x) => x !== "");

const REMOTE = new Set(["ssh", "scp", "sftp", "rsync", "ssh-copy-id"]);
/** Is this word the remote-shell or copy command: its bare name, or an absolute path to it in a bin folder. A folder or file named like it (~/.ssh, ~/.config/rsync, ./ssh) is not. */
const isRemoteWord = (t: string): boolean =>
  REMOTE.has(t) || (t.startsWith("/") && /\/s?bin\//.test(t) && REMOTE.has(t.split("/").pop() ?? ""));

/**
 * A command that reaches another computer (ssh, scp, sftp, rsync, ssh-copy-id), wherever it stands in the line: after `if`, `then`, `do`, `!`, a brace, a bracket, a backtick, `$(`, a backslash or a quote, inside `eval`,
 * `-exec`, `sh -c` or `su -c`, behind any wrapper (sudo -u bob, env -u X, timeout -s KILL 5, ionice, setsid, stdbuf, busybox, watch, script -c, an alias). The words are read, not run: what hides from them is not caught here.
 */
function remoteOutward(command: string): Outward | null {
  const t = nameTokens(command);
  // looking at another computer is free, when every place that names one is plainly a look
  const named = t.filter(isRemoteWord).length;
  if (named === 0 || onlyLooksRemotely(command, named)) return null;
  for (let i = 0; i < t.length; i++) {
    if (!isRemoteWord(t[i]!)) continue;
    const name = t[i]!.split("/").pop()!;
    const rest = t.slice(i + 1).filter((x) => !x.startsWith("-"));
    // scp and rsync reach another computer only when a path names one (host:path)
    if ((name === "scp" || name === "rsync") && !/\S+@?\S*:\S*/.test(command)) continue;
    const named = rest
      .map((x) => /^(?:[\w.-]+@)?([\w.-]+):/.exec(x)?.[1] ?? /^[\w.-]+@([\w.-]+)$/.exec(x)?.[1])
      .find((x) => x !== undefined);
    const host = named ?? (name === "scp" || name === "rsync" ? undefined : rest[0]);
    return { act: "send", targets: host ? [host.toLowerCase()] : [] };
  }
  return null;
}

/** `passwd` as a command (it changes a password), wherever it stands in the line and behind any wrapper; as a word after getent, cat, grep and the like it only reads the user database. */
const READERS = new Set([
  "getent",
  "cat",
  "grep",
  "egrep",
  "fgrep",
  "head",
  "tail",
  "less",
  "more",
  "wc",
  "awk",
  "sed",
  "cut",
  "stat",
  "ls",
  "file",
  "diff",
  "sort",
  "uniq",
  "tee",
  "echo",
  "printf",
]);
export function passwdCommand(command: string): boolean {
  for (const seg of command.split(/[;&|\n(){}`]|\$\(/)) {
    const t = nameTokens(seg);
    const at = t.findIndex((x) => x === "passwd" || x === "/usr/bin/passwd" || x === "/bin/passwd");
    if (at >= 0 && !t.slice(0, at).some((x) => READERS.has(x.split("/").pop() ?? ""))) return true;
  }
  return false;
}

/** What one simple command sends out. Null when it reaches nobody. */
function partOutward(raw: string): Outward | null {
  const w = words(raw);
  while (
    w.length > 0 &&
    (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!) || ["env", "command", "time", "nice", "nohup", "exec"].includes(w[0]!))
  )
    w.shift();
  if (w[0] === undefined || READ.has(w[0])) return null;
  const p = w.join(" ");
  const push = /\bgit\b(?:\s+-[cC]\s+\S+)*\s+push\b(.*)$/.exec(p);
  if (push) {
    const to = (push[1] ?? "")
      .trim()
      .split(/\s+/)
      .filter((x) => x !== "" && !x.startsWith("-"))
      .map((x) => x.toLowerCase());
    return { act: "push_protected", targets: to.length > 0 ? [to.slice(0, 2).join("/")] : [] };
  }
  if (
    /\bgh\s+(pr\s+(create|merge|comment|review|close|edit)|issue\s+(create|comment|close|edit)|release\s+(create|upload|edit)|repo\s+(create|edit|delete)|gist\s+create)\b/.test(
      p,
    )
  )
    return { act: "post", targets: repoFlag(p) };
  if (
    /\bgh\s+api\b/.test(p) &&
    /\s(-X|--method)[\s=]*(POST|PUT|PATCH|DELETE)\b|\s(-f|-F|--field|--raw-field|--input)(\s|=)/.test(p)
  )
    return { act: "post", targets: repoFlag(p) };
  if (
    /\b(npm|pnpm|yarn|bun|cargo|gem|twine|poetry)\s+(publish|upload|push)\b|\bdocker\s+push\b|\bhelm\s+push\b/.test(p)
  )
    return { act: "post", targets: [] };
  if (/\bcurl\b/.test(p) && CURL_SENDS.test(` ${p}`)) return { act: "send", targets: hostsIn(p) };
  if (/\bwget\b/.test(p) && /\s--(post-data|post-file|body-data|body-file|method)\b/.test(p))
    return { act: "send", targets: hostsIn(p) };
  if (/\b(sendmail|mutt|mailx)\b/.test(p) || /^mail\s/.test(p)) return { act: "send", targets: [] };
  return null;
}

/** The first outward part of a command line, read through `sh -c "..."`. A reading of the words: a command hidden from it (an encoded script, a program that sends on its own) is not caught here. */
export function outwardOf(command: string, env?: unknown): Outward | null {
  const whole = withValues(command, env);
  if (whole === null) return { act: "send", targets: [] }; // it cannot be read whole, so it may reach anybody
  if (whole !== command) return outwardOf(whole);
  const inner = command.replace(/\b(?:ba|z|da)?sh\s+-[a-z]*c\s+(['"])(.*?)\1/g, "$2");
  const remote = remoteOutward(inner);
  if (remote) return remote;
  for (const part of segmentsOf(inner)) {
    const o = partOutward(part);
    if (o) return o;
  }
  // what only the shared list sees: a push or another computer behind a value, a function or a line of code
  const asks = commandAsks(command);
  if (asks?.kind === "push") return { act: "push_protected", targets: [] };
  return asks?.kind === "remote" ? { act: "send", targets: [] } : null;
}
