// The one list of commands an agent asks about before they run: a deploy, a delete, a database change, a push, removing containers with their data, and work on another computer that is more than looking.
// The terminal tool and an engine's own command line both read it, and the question is made of its words. It reads the command, it never runs it: what a script or a program does by itself is not seen here.
import { ALIAS, ALONE, BEFORE, DELETES, DEPLOYS, READERS, RUNNERS, SETS_UP, SETTINGS, SQL_FLAG, ask, bare, database, has, listed, nameOf, own, short, sqlOf, type CommandAsk } from "./command-words.ts";
import { commandsOf, type Simple } from "./shell-words.ts";

export type { AskKind, CommandAsk } from "./command-words.ts";

/** Where the reading stands: how deep, how much may still be read, and the loop names that stand for many files. */
interface At {
  depth: number;
  left: { n: number };
  many: ReadonlySet<string>;
}
const MAX_DEPTH = 6;
const MAX_READ = 3000;
const start = (): At => ({ depth: 0, left: { n: MAX_READ }, many: new Set() });
const UNREAD = ask("unread", "run a command that cannot be read here");
/** The first of these that asks. One that cannot be read counts only when nothing else is found. */
function first<T>(list: readonly T[], of: (x: T) => CommandAsk | null): CommandAsk | null {
  let unread: CommandAsk | null = null;
  for (const x of list) {
    const found = of(x);
    if (found !== null && found.kind !== "unread") return found;
    unread ??= found;
  }
  return unread;
}

/** Every place where the first word after some flags may stand. A flag that is not known may take a value or not, so both are followed. */
function firsts(w: readonly string[], takes: RegExp | null, from: number): number[] {
  const reached = new Set([from]);
  const out: number[] = [];
  for (let p = from; p < w.length; p++) {
    if (!reached.has(p)) continue;
    const x = w[p]!;
    if (!x.startsWith("-")) out.push(p);
    else if (x === "--" || x.includes("=") || (ALONE.test(x) && !takes?.test(x))) reached.add(p + 1);
    else {
      if (!takes?.test(x)) reached.add(p + 1);
      if (!(w[p + 1] ?? "-").startsWith("-") || takes?.test(x)) reached.add(p + 2);
    }
  }
  return out.length > 0 ? out : [w.length];
}
/** The command as it reads without the flags before its first word, in each way that is possible. */
function readings(w: readonly string[], n: string): string[][] {
  const after = (i: number): string[][] => {
    if (n !== "docker" || w[i] !== "compose") return [[w[0]!, ...w.slice(i)]];
    return firsts(w, SETTINGS["docker-compose"]!, i + 1).map((k) => [w[0]!, "compose", ...w.slice(k)]);
  };
  return firsts(w, own(SETTINGS, n), 1).flatMap(after);
}

/** The command itself, without what stands before it. */
function core(words: readonly string[]): string[] {
  let w = [...words];
  for (;;) {
    while (/^[A-Za-z_]\w*(\[[^\]]*\])?\+?=/.test(w[0] ?? "")) w.shift();
    if (w[0] === "function") w = w.slice(2);
    const n = nameOf(w[0]);
    const two = `${n} ${w[1] ?? ""}`;
    if (/^command -[vV]/.test(two)) return [];
    const starts = /^(npm|pnpm|bun|yarn|bundle|poetry|uv|pipenv) (exec|x|dlx|run)$/.test(two) && !/^(npm|pnpm|bun|yarn) run$/.test(two);
    if (starts) w = w.slice(2);
    else if (Object.hasOwn(BEFORE, n)) w.shift();
    else return w;
    const npx = starts || n === "npx" || n === "bunx";
    const takes = npx ? BEFORE.npx : BEFORE[n];
    while ((w[0] ?? "").startsWith("-")) {
      const flag = w.shift()!;
      // the whole command as one text: env -S 'git push', npx -c 'vercel --prod'
      const text = n === "env" ? /^(?:-S|--split-string=?)([\s\S]*)$/.exec(flag) : npx && /^(-c|--call)$/.test(flag) ? ["", ""] : null;
      if (text) w = [...(text[1] || w.shift() || "").split(/\s+/).filter((x) => x !== ""), ...w];
      else if (n === "xargs" && /^(-I|--replace)/.test(flag)) {
        const mark = flag === "-I" ? w.shift()! : flag.replace(/^(-I|--replace=?)/, "") || "{}";
        w = w.map((x) => x.split(mark).join("{}"));
      } else if (takes?.test(flag)) w.shift();
    }
    if (n === "timeout") w.shift();
    if (npx) w[0] = (w[0] ?? "").replace(/(?<=.)@[^/]*$/, "");
  }
}

/** A script, target or file whose own name says it deploys, or changes the database. */
function byName(name: string, shown: string): CommandAsk | null {
  if (/^(test|lint|check|typecheck|build)\b|\.(test|spec)\.\w+$/i.test(name)) return null;
  if (/(^|[-_:./])(deploy|release|publish|ship|rollout)([-_:.]|$)|^prod(uction)?$/i.test(name) && !/dry|check|preview:local/i.test(name)) return ask("deploy", `deploy with ${short(shown)}`);
  if (/(^|[-_:./])(migrate|migrations?|db[-_:](push|reset|seed|drop|migrate))([-_:.]|$)/i.test(name) && !/status|create|generate|new/i.test(name)) return ask("database", `change a database with ${short(shown)}`);
  return null;
}

const SHELL = /^((ba|z|da|k|a|c|tc|fi|mk)?sh|pwsh)$/;
/** Programs that run a line of code, with the letters of the flags that hold it. */
const codeFlag = (n: string): string => (/^(node|bun|deno|tsx|ts-node)$/.test(n) ? "ep" : /^(python[\d.]*|pypy[\d.]*)$/.test(n) ? "c" : /^(perl|ruby)$/.test(n) ? "eE" : n === "php" ? "r" : n === "osascript" ? "e" : "");

function deploys(w: readonly string[], n: string): CommandAsk | null {
  const line = w.slice(1).join(" ");
  const yes = ask("deploy", `deploy with ${short([nameOf(w[0]), ...bare(w.slice(1))].join(" "))}`);
  if (n === "vercel") {
    const sub = (w[1] ?? "").startsWith("-") ? "" : (w[1] ?? "");
    return /^(ls|list|dev|build|logs?|inspect|whoami|login|logout|link|pull|help|switch|init)$/.test(sub) || /^(env|domains|dns|alias|certs|teams?|projects?)(\s+(ls|list|pull|inspect|switch))?(\s+-.*)?$/.test(line) || /^(env|domains|dns|alias|certs|projects?)\s+(ls|list|pull|inspect)\b/.test(line) ? null : yes;
  }
  if (own(DEPLOYS, n)?.test(bare(w.slice(1)).join(" ")) && !/--(help|version|dry-run(?!=none)|check)\b/.test(line)) return yes;
  if (n === "docker" && ((has(w, /^--push$|^(-o|--output)?=?type=registry|^-otype=registry/)) || /^(compose\s+push|((image|manifest)\s+)?push|stack\s+(deploy|rm)|service\s+(update|create|rm|scale))\b/.test(line))) return yes;
  if (/^(npm|pnpm|yarn|bun|cargo|gem|twine|poetry|uv)$/.test(n) && /^(npm\s+)?(publish|upload|push|unpublish)\b/.test(line)) return has(w, /^--dry-run$/) ? null : ask("deploy", `publish with ${short(w.join(" "))}`);
  if (/^(npm|pnpm|yarn|bun)$/.test(n)) {
    const sub = bare(w.slice(1));
    return byName((sub[0] === "run" || sub[0] === "run-script" ? sub[1] : sub[0]) ?? "", w.join(" "));
  }
  if (/^(make|just|task|rake|gulp|nx|turbo)$/.test(n)) return first(bare(w.slice(1)), (t) => byName(t, w.join(" ")));
  if (SHELL.test(n) || codeFlag(n) !== "" || n === "source" || n === ".") {
    if (has(w, /^(--eval|--test|--check)$/) || (SHELL.test(n) && (w[1] === "-n" || has(w, /^-[a-z]*c$/)))) return null;
    // the file it runs: the first word that is one; a word before it may be the value of a flag
    const names = bare(w.slice(1)).filter((x) => x !== "run");
    const at = names.findIndex((x) => /[./]/.test(x));
    return first(names.slice(0, at < 0 ? 1 : at + 1), (x) => byName(nameOf(x), w.join(" ")));
  }
  return /[/]|\.\w+$/.test(w[0]!) ? byName(nameOf(w[0]), w.join(" ")) : null;
}

const recursive = (w: readonly string[]): boolean => has(w, /^(-[a-zA-Z]*[rR][a-zA-Z]*|--r[a-z]*)$/);
/** One word that stands for many files: a star, what a command found, or the name in a loop over them. */
const many = (x: string, at: At): boolean => /^(\/|~|\$HOME|\$\{HOME\}|\.\.?)\/?$|(^|\/)\.?\*+(\.\*)?$|\{\}|\*\*|^\$\{?[@*]|\$\(…\)/.test(x) || [...x.matchAll(/\$\{?(\w+)/g)].some((m) => at.many.has(m[1]!));
const CODE_DELETES = /\brmtree\b|\brm(dir)?Sync\b|\bfs(\/promises)?["')]*\.(promises\.)?(rm|rmdir)\b|\brm_rf?\b|\bremove_tree\b|\brm\s+-[a-z]*[rR]|\bunlink\b[^;\n]*\bglob\b|\b(r?glob|walk|iterdir|scandir)\b[\s\S]*\.(unlink|remove)\b|\.(unlink|remove)\([\s\S]*\b(r?glob|iterdir|scandir|walk)\(|\bDeno\.remove(Sync)?\([\s\S]*recursive|\bto delete\b/;

function deletes(w: readonly string[], n: string, at: At): CommandAsk | null {
  if (/^(rm|srm|grm|unlink|shred)$/.test(n)) {
    if (has(w, /^--(help|version)$/)) return null;
    const end = w.indexOf("--");
    const what = w.slice(1).filter((x, i) => (end >= 0 && i + 1 > end) || !x.startsWith("-"));
    if (!recursive(end < 0 ? w : w.slice(0, end)) && what.length > 0 && !what.some((x) => many(x, at))) return null;
    return ask("delete", what.length === 0 || what[0] === "{}" ? "delete everything it is handed" : `delete ${short(listed(what))}, with everything in ${what.length === 1 ? "it" : "them"}`);
  }
  if (n === "find" && has(w, /^-delete$/)) return ask("delete", `delete every file it finds: ${short(w.join(" "))}`);
  if (n === "rsync" && has(w, /^--(del(ete.*)?|remove-source-files)$/)) return ask("delete", `delete files while copying: ${short(w.join(" "))}`);
  const line = n === "tar" ? w.join(" ") : bare(w.slice(1)).join(" ");
  if (!own(DELETES, n)?.test(line) || has(w, /^(--help|--version|--dry-run|--dryrun)$/)) return null;
  if (n === "kubectl") return ask("delete", `${short(line)} in the cluster`);
  if (n === "aws" || n === "gh") return ask("delete", `delete on ${n === "aws" ? "AWS" : "GitHub"}: ${short(line)}`);
  if (/^(terraform|pulumi|cdk)$/.test(n)) return ask("delete", `take down everything ${nameOf(w[0])} set up`);
  return ask("delete", `delete with ${short(w.join(" "))}`);
}

function containers(w: readonly string[], n: string): CommandAsk | null {
  const line = w.slice(1).join(" ");
  if (!/^(docker|podman|docker-compose)$/.test(n)) return null;
  if (/(-compose|\bcompose\b)/.test(`${n} ${line}`)) {
    const at = w.findIndex((x) => x === "down" || x === "rm");
    if (at < 0) return null;
    return has(w.slice(at), /^(-[a-z]*v[a-z]*|--volumes)$/) ? ask("containers", "remove the containers together with their stored data") : w[at] === "rm" && has(w.slice(at), /^(-[a-z]*[fs][a-z]*|--force|--stop)$/) ? ask("containers", `remove containers: ${short(line)}`) : null;
  }
  if (/^volume\s+(rm|remove|prune)\b/.test(line)) return ask("containers", `delete stored data: ${short(`${n} ${line}`)}`);
  if (/^(system|container|image|builder|network)\s+prune\b/.test(line)) return ask("containers", `clean up with ${short(`${n} ${line}`)}`);
  if (/^((container|image)\s+)?(rm|rmi|remove)\b/.test(line) && has(w, /^(-[a-z]*[fv][a-z]*|--force|--volumes)$/)) return ask("containers", `remove ${short(listed(bare(w.slice(1)).filter((x) => !/^(container|image|rm|rmi|remove)$/.test(x))))}, also what is stored in it`);
  return null;
}

/** The commands that run inside: what a container, a shell, a line of code or `find -exec` is handed. A text is read as a line, words as one command. */
function insideOf(w: readonly string[], n: string, c: Simple): (string | readonly string[])[] {
  const flag = (re: RegExp): number => w.findIndex((x, i) => i > 0 && re.test(x));
  if (SHELL.test(n) || n === "su") {
    const at = flag(/^(-[a-zA-Z]*c|--?[Cc]ommand)$/);
    const long = w.find((x) => x.startsWith("--command="));
    return at > 0 ? [w[at + 1] ?? ""] : long ? [long.slice(10)] : [];
  }
  if (n === "at" || n === "crontab") return c.heredoc !== undefined ? [c.heredoc] : [];
  if (n === "find" || n === "fd") {
    // one command for each flag, up to the next flag: handing each the whole rest of the line costs more with every flag
    const re = n === "fd" ? /^(-[xX]|--exec(-batch)?)$/ : /^-(exec|execdir|ok|okdir)$/;
    const all = w.flatMap((x, i) => (i > 0 && re.test(x) ? [i] : []));
    return all.map((i, k) => w.slice(i + 1, all[k + 1] ?? w.length));
  }
  if (/^(docker|podman|docker-compose|kubectl)$/.test(n)) {
    const at = w.findIndex((x) => x === "exec" || x === "run");
    if (at < 0) return [];
    const dashes = w.indexOf("--", at);
    const takes = /^(-[uwevplhmc]|--(user|workdir|env|name|volume|network|entrypoint|env-file|index|mount|platform|publish|label|container|namespace))$/;
    const starts = w.find((_, i) => w[i - 1] === "--entrypoint") ?? w.find((x) => x.startsWith("--entrypoint="))?.slice(13);
    const parts = firsts(w, takes, at + 1).slice(0, 12).map((i) => w.slice(i + 1));
    return [...(dashes < 0 ? [] : [w.slice(dashes + 1)]), ...parts, ...(starts ? parts.map((x) => [starts, ...x]) : [])];
  }
  if (n === "heroku" && w.includes("pg:psql")) return [["psql", ...w.slice(w.indexOf("pg:psql") + 1)]];
  if (RUNNERS.test(n) && (!/^(heroku|railway)$/.test(n) || w.includes("run"))) {
    // which word begins the command is not known, so it is read from each; a word with a space in it is a line of its own
    const from = w.flatMap((x, i) => (i > 0 && i < 16 && !x.startsWith("-") ? [i] : []));
    const texts = w.slice(1).flatMap((x) => [x, ...(/^[\w-]+=/.test(x) ? [x.slice(x.indexOf("=") + 1)] : [])]).filter((x) => /\s/.test(x) || (n === "alias" && x !== ""));
    return [...from.map((i) => w.slice(i)), ...texts];
  }
  const dashes = READERS.test(n) || codeFlag(n) !== "" ? -1 : w.indexOf("--");
  return dashes > 0 ? [w.slice(dashes + 1)] : [];
}

/** What is read from a pipe or a here-document and then run, by a shell or a language. Null: nothing is. */
function fed(w: readonly string[], n: string, c: Simple): string | null {
  const file = bare(w.slice(1)).filter((x, i, all) => !(SHELL.test(n) && i === 0 && all.length > 0 && w[w.indexOf(x) - 1] === "-o"))[0];
  if (n === "crontab") return has(w, /^-[lr]$/) ? null : (c.heredoc ?? "unknown");
  if (n === "at") return has(w, /^-[lrdc]$/) ? null : (c.heredoc ?? "unknown");
  if (!c.input) return null;
  const made = file?.startsWith("<(") ?? false;
  if (made) return SHELL.test(n) || n === "source" || n === "." || codeFlag(n) !== "" ? (c.made?.every((t) => SETS_UP.test(t)) ? null : "unknown") : null;
  const stdin = file === undefined || w.includes("-") || /^\/dev\/(stdin|fd\/)/.test(file) || (SHELL.test(n) && has(w, /^-[a-z]*s$/));
  if (!stdin || !(SHELL.test(n) || n === "source" || n === "." || codeFlag(n) !== "")) return null;
  return c.heredoc ?? "unknown";
}

/** A line of code: does it delete, or start a program that asks. */
function code(text: string, long: boolean, at: At): CommandAsk | null {
  if (CODE_DELETES.test(text)) return ask("delete", "delete files from a line of code");
  if (!/\b(system|exec\w*|spawn\w*|popen|Popen|subprocess|Bun\.\$|do shell script|Deno\.Command|shell_exec|passthru)\b|`/.test(text)) return null;
  const texts = [...text.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]!);
  // which of them is the program is not known (a module's name may stand first), so the line is read from each
  const found = first(texts, (x) => first([[x, ...texts.slice(texts.indexOf(x) + 1, texts.indexOf(x) + 12)].join(" "), x], (t) => asksAt(t, at)));
  return found?.kind === "unread" && (long || texts.length > 0) ? null : found;
}

const SSH_OK = /^(ConnectTimeout|BatchMode|StrictHostKeyChecking|ServerAliveInterval|ServerAliveCountMax|LogLevel)=[\w.]+$/i;
const LOOKS = /^(ls|cat|pwd|echo|head|tail|wc|grep|egrep|fgrep|df|du|ps|uname|hostname|uptime|free|stat|date|whoami|id|cd|true|which|readlink|realpath|nproc|lsblk|ss)$/;
const LOOKS_WITH: Readonly<Record<string, RegExp>> = {
  docker: /^(ps|images|logs|inspect|version|info|port|top|stats|compose\s+(ps|logs|config|ls))\b/, git: /^(status|log|diff|show|rev-parse|ls-files|describe)\b/, systemctl: /^(status|is-active|is-enabled|list-units|show)\b/, kubectl: /^(get|describe|logs|top|version)\b/, journalctl: /^(?!.*--(vacuum|rotate|flush|sync|relinquish|update|setup))/, pm2: /^(ls|list|status|describe)\b/, find: /^(?!.*\s-(exec|execdir|ok|okdir|delete|fprint\w*|fls)\b)/,
};
/** Only a command that is plainly a look: known by name, nothing written to a file, nothing filled in. */
function onlyLooks(text: string): boolean {
  if (/[$`<>\\]/.test(text.replace(/\s2>(&1|\s?\/dev\/null)/g, ""))) return false;
  const list = commandsOf(text);
  return list !== null && list.length > 0 && list.every(({ words }) => {
    const n = words[0] ?? "";
    const w = Object.hasOwn(SQL_FLAG, n) ? words : n === "git" && words[1] === "-C" ? ["git", ...words.slice(3)] : readings(words, n)[0]!;
    if (n === "hostname" || n === "date") return w.length === 1 || (n === "date" && /^(\+|-u$)/.test(w[1]!) && w.length === 2);
    if (n === "git" && has(w, /^(--output|--ext-diff|--textconv|-c)/)) return false;
    if (Object.hasOwn(SQL_FLAG, n)) return !has(w, /^(-[a-zA-Z]*[oLf].*|--(o|l|f|t)\w*(-\w+)*(=.*)?)$/) && sqlOf(w, n).length > 0 && database(w, n, { words: w, input: false }) === null;
    return LOOKS.test(n) || (Object.hasOwn(LOOKS_WITH, n) && LOOKS_WITH[n]!.test(w.slice(1).join(" ")));
  });
}

function remote(w: readonly string[], n: string, at: At, fed: boolean): CommandAsk | null {
  if (n === "scp" || n === "rsync") {
    const to = bare(w.slice(1)).find((x) => /^[^/]*:/.test(x));
    return to === undefined ? null : ask("remote", `copy files to or from ${short(to.replace(/:.*$/s, "").replace(/^.*@/, ""))}: ${short(w.join(" "))}`);
  }
  if (n === "sftp" || n === "ssh-copy-id") return ask("remote", `connect to another computer: ${short(w.join(" "))}`);
  if (/^(autossh|mosh|telnet|ftp|lftp)$/.test(n) || (n === "nc" && !has(w, /^(-[a-z]*[zl][a-z]*|localhost|127\.0\.0\.1|::1)$/))) return ask("remote", `connect to another computer: ${short(w.join(" "))}`);
  if (/^(tsh (ssh|scp)|gcloud (\w+ )?compute (ssh|scp)|fly (ssh|sftp)|fly (postgres|pg|mpg) connect|heroku ps:exec|railway (ssh|connect)|https? (DELETE|POST|PUT|PATCH)|rclone (copy|copyto|mount|serve))\b/.test([n, ...bare(w.slice(1))].join(" "))) return ask("remote", `work on another computer: ${short(w.join(" "))}`);
  if (n !== "ssh") return null;
  let i = 1;
  let known = true;
  for (; (w[i] ?? "").startsWith("-"); i++) {
    const f = w[i]!;
    if (/^-[TqnvC46]+$/.test(f)) continue;
    const takes = /^-[iplo]$/.test(f);
    if (takes ? f === "-o" && !SSH_OK.test(w[i + 1] ?? "") : f !== "-V" && !(f.startsWith("-o") && SSH_OK.test(f.slice(2)))) known = false;
    if (takes || /^-[bcDEeFIJLmOQRSWw]$/.test(f)) i++;
  }
  const host = (w[i] ?? "").replace(/^.*@/, "");
  if (host === "") return w.includes("-V") ? null : ask("remote", "connect to another computer");
  const text = w.slice(w[i + 1] === "--" ? i + 2 : i + 1).join(" ");
  const there = asksAt(text, deeper(at));
  if (there !== null && there.kind !== "unread") return { kind: there.kind, says: `on ${short(host)}, ${there.says}` };
  // what is fed into it from here is sent there, whatever it runs
  if (known && !fed && text.trim() !== "" && onlyLooks(text)) return null;
  return ask("remote", text.trim() === "" ? `open a session on ${short(host)}` : `run this on ${short(host)}: ${short(text)}`);
}

/** AWS has hundreds of verbs: the ones that look are known, the rest asks. */
function cloud(w: readonly string[], n: string): CommandAsk | null {
  if (n !== "aws" || has(w, /^(--version|--dry-run|--dryrun|help)$/)) return null;
  const b = bare(w.slice(1));
  const verb = b.find((x, i) => i > 0 && /^(ls|cp|mv|sync|rm|mb|rb|wait|tail|presign|deploy|package|login|[a-z]+-[a-z-]+)$/.test(x)) ?? b[1] ?? "";
  return verb === "" || b[0] === "configure" || b[0] === "sso" || /^(ls|wait|tail|login|package|help|(get|list|describe|head|lookup|search|filter|batch-get)-.*)$/.test(verb) ? null : ask("deploy", `change something on AWS: ${short(b.join(" "))}`);
}

/** git, with the settings before its first word: a push has many names, and an alias can be any of them. */
function git(w: readonly string[], at: At): CommandAsk | null {
  let i = 1;
  let set: CommandAsk | null = null;
  for (; (w[i] ?? "").startsWith("-"); i++) {
    const glued = /^--(git-dir|work-tree|namespace|exec-path|config-env|super-prefix|attr-source)$/.test(w[i]!) || w[i] === "-C";
    if (w[i] === "-c") {
      const [, key, value] = /^([^=]*)=?([\s\S]*)$/.exec(w[i + 1] ?? "")!;
      if (/^alias\./i.test(key!)) set ??= UNREAD;
      else if (/command|pager|editor|helper|external|textconv|fsmonitor|cmd$/i.test(key!)) set ??= asksAt(value!.replace(/^!/, ""), deeper(at));
    }
    if (glued || w[i] === "-c") i++;
  }
  const sub = w[i] ?? "";
  const rest = w.slice(i + 1);
  const line = [sub, ...bare(rest)].join(" ");
  if (/^(push|send-pack|(subtree|lfs|stash)\s+push|svn\s+dcommit|p4\s+submit)\b/.test(line) && !/^stash/.test(line)) {
    const end = rest.indexOf("--");
    if ((end < 0 ? rest : rest.slice(0, end)).some((x, k) => /^(--dry-run|-n)$/.test(x) && !/^(-o|--push-option|--repo|--receive-pack|--exec)$/.test(rest[k - 1] ?? ""))) return set;
    const to = bare(sub === "push" || sub === "send-pack" ? rest : rest.slice(rest.findIndex((x) => /^(push|dcommit|submit)$/.test(x)) + 1));
    return ask("push", `push to ${to.length > 0 ? short(to.join(" ")) : "the shared copy of this project"}${has(rest, /^(--force|-f|--force-with-lease.*)$/) ? ", over what is there" : ""}`);
  }
  if (sub === "clean" && (has(rest, /^(-[a-zA-Z]*f[a-zA-Z]*|--f[a-z]*)$/) || has(w, /^clean\.requireforce=(false|no|off|0)$/i)) && !has(rest, /^(-[a-zA-Z]*n[a-zA-Z]*|--dry-run)$/)) return ask("delete", "delete every file git does not know");
  if (/^(stash (drop|clear)|filter-branch|filter-repo|reflog (expire|delete))\b/.test(line) || (sub === "update-ref" && has(rest, /^(-d|--stdin)$/)) || (sub === "branch" && has(rest, /^-[a-zA-Z]*D/)) || (/^worktree remove/.test(line) && has(rest, /^(-f|--force)$/))) return ask("delete", `delete work git keeps: ${short(w.join(" "))}`);
  const run = sub === "submodule" && rest.includes("foreach") ? rest.slice(rest.indexOf("foreach") + 1).filter((x) => !/^(--recursive|--quiet|-q)$/.test(x)) : sub === "bisect" && rest[0] === "run" ? rest.slice(1) : null;
  const texts = sub === "rebase" ? rest.flatMap((x, k) => (/^(-x|--exec)$/.test(x) ? [rest[k + 1] ?? ""] : /^(-x|--exec=)./.test(x) ? [x.replace(/^(-x|--exec=)/, "")] : [])) : run ? [run.join(" ")] : [];
  const found = first(texts, (x) => asksAt(x, deeper(at)));
  if (found !== null) return found;
  // an alias that is set may be a push under another name, and a first word that is not known may be one too
  if (sub === "config" && /^config (set )?alias\.\S+ ./i.test(line) && !has(rest, /^(--get.*|--unset.*)$/)) return UNREAD;
  return UNSURE.test(sub) ? UNREAD : set;
}

const deeper = (at: At): At => ({ ...at, depth: at.depth + 1 });
/** A name that is only known while the line runs: a value, a star, a choice in braces. */
const UNSURE = /[$*?`]|\[.+\]|\{.*\}|\(…\)/;

function one(c: Simple, at: At): CommandAsk | null {
  // a long command costs more of what may be read, so a line made to be read over and over ends soon and asks
  if (at.depth > MAX_DEPTH || (at.left.n -= 1 + (c.words.length >> 5)) < 0) return UNREAD;
  const w = core(c.words);
  const name = nameOf(w[0]);
  if (name === "" || name === "$?") return null;
  if (UNSURE.test(name)) return UNREAD;
  const n = own(ALIAS, name) ?? name;
  if (n === "git") return git(w, at);
  if (n === "gt" || n === "jj") return /^(submit|ss|stack submit|git push)\b/.test(bare(w.slice(1)).join(" ")) ? ask("push", `push with ${short(w.join(" "))}`) : null;
  if (n === "eval") {
    const text = w.slice(1).join(" ");
    return text === "$(…)" && c.made?.length === 1 && SETS_UP.test(c.made[0]!) ? null : asksAt(text, deeper(at));
  }
  const inside = first(insideOf(w, n, c), (x) => (typeof x === "string" ? asksAt(x, deeper(at)) : one({ ...c, words: [...x] }, deeper(at))));
  if (inside !== null && inside.kind !== "unread") return inside;
  const text = fed(w, n, c);
  const letters = codeFlag(n);
  const codes = letters === "" ? [] : w.flatMap((x, i) => {
    const m = i > 0 ? new RegExp(`^-[a-zA-Z0-9]*?[${letters}]([\\s\\S]*)$`).exec(x) : null;
    return m ? [m[1] || (w[i + 1] ?? "")] : /^--(eval|print|run)$/.test(x) || (n === "deno" && i === 1 && x === "eval") ? [w[i + 1] ?? ""] : /^--(eval|print)=/.test(x) ? [x.slice(x.indexOf("=") + 1)] : [];
  });
  const ran = first(codes, (x) => code(x, false, deeper(at)));
  if (ran !== null) return ran;
  if (text !== null && codes.length === 0 && !(SHELL.test(n) && inside !== null)) {
    const found = text === "unknown" ? UNREAD : letters === "" ? asksAt(text, deeper(at)) : code(text, true, deeper(at));
    if (found !== null && !(SHELL.test(n) && has(w, /^-[a-zA-Z]*c$/))) return found;
  }
  // flags of these are read where they stand; in others what counts is the first word after them
  const each = /^(rm|srm|grm|unlink|shred|find|fd|rsync|scp|sftp|ssh|ssh-copy-id|tar|nc|sqlite3|redis-cli|mongosh)$/.test(n) || Object.hasOwn(SQL_FLAG, n) || SHELL.test(n) || letters !== "" ? [w] : readings(w, n);
  if (each.length > 40) return UNREAD;
  return first(each, (r) => remote(r, n, at, c.input) ?? containers(r, n) ?? deletes(r, n, at) ?? database(r, n, c) ?? (/^(vercel|semantic-release|np|release-it)$/.test(n) && has(w, /^(--help|-h|--version|-v|--dry-run)$/) ? null : deploys(r, n)) ?? cloud(r, n)) ?? inside;
}

/** The name a loop gives to each of many files: `for f in *`, `while read f`. */
function loops(words: readonly string[], names: Set<string>): void {
  const w = core(words);
  if (w[0] === "for" && w[2] === "in" && (w.length > 23 || w.slice(3).some((x) => UNSURE.test(x)))) names.add(w[1]!);
  if (w[0] === "read") for (const x of bare(w.slice(1))) names.add(x);
}

function asksAt(command: string, at: At): CommandAsk | null {
  if (at.depth > MAX_DEPTH || --at.left.n < 0) return UNREAD;
  const list = commandsOf(command);
  if (list === null) return UNREAD;
  const names = new Set(at.many);
  for (const c of list) loops(c.words, names);
  return first(list, (c) => one(c, { ...at, many: names }));
}

/**
 * Is the only thing this command would be asked about a plain delete of files (rm -rf and its like, written out, not inside another shell or on another computer)? What else a line does keeps its own card.
 */
export function onlyDeletes(command: string): boolean {
  const list = commandsOf(command);
  if (list === null) return false;
  const at = start();
  const many = new Set(at.many);
  for (const c of list) loops(c.words, many);
  let found = false;
  for (const c of list) {
    const got = one(c, { ...at, many });
    if (got === null) continue;
    if (got.kind !== "delete" || !/^(rm|srm|grm|unlink|shred|find)$/.test(nameOf(core(c.words)[0])) || (nameOf(core(c.words)[0]) === "find" && c.words.some((w) => /^-(exec|execdir|ok|okdir)$/.test(w)))) return false;
    found = true;
  }
  return found;
}

/** What this command would do that a person is asked about first, or null when it may simply run. */
export const commandAsks = (command: string): CommandAsk | null => asksAt(command, start());

/**
 * Every ssh, scp or rsync in the line is plainly a look at another computer, and nothing from here is fed into one. `named` is how often such a program is named in it at all: a name this does not understand is never a look.
 */
export function onlyLooksRemotely(command: string, named: number): boolean {
  // a file read into the line, or a program that is written to, may end up in it from outside its own words: ( ssh h cat ) < file
  if (/<|>\s*\(/.test(command)) return false;
  const list = commandsOf(command);
  if (list === null) return false;
  const at = list.flatMap((c, i) => (nameOf(core(c.words)[0]) === "ssh" ? [i] : []));
  if (at.length !== named || list.slice(0, (at.at(-1) ?? -1) + 1).some((c) => c.input)) return false;
  return at.every((i) => remote(core(list[i]!.words), "ssh", start(), false) === null);
}
