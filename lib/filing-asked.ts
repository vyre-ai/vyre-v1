// "Put it in the Garden project", "put the fence task in Garden": the words with which a person asks for one task to go into one project (lead, 22 Dec 2026). It opens the task to more people, so the WHOLE message must
// be that request: whom, where, and at most a yes before it and a thanks after it. One more word (a condition, "wait", a pasted mail) makes it a miss, and a miss is safe: the agent asks first.
const MOST = 500;
const LEADS: ReadonlySet<string> = new Set(["yes", "yep", "ok", "okay", "sure", "please", "now", "just"]);
const ASKING: ReadonlySet<string> = new Set(["can", "could", "would", "will"]);
const VERBS: ReadonlySet<string> = new Set(["put", "add", "move", "file", "link", "place"]);
const INTO: ReadonlySet<string> = new Set(["in", "into", "to", "under"]);
const TAILS: ReadonlySet<string> = new Set(["please", "now", "thanks", "thank you"]);
/** the task whose own chat this is */
const HERE: ReadonlySet<string> = new Set(["it", "this", "this task"]);
const ARTICLE = /^(?:the|my|our) /;

/** One way to read the message: what to move, and where to. */
export interface Reading {
  what: string;
  where: string;
}
interface Named {
  id: string;
  title: string;
}

const plain = (s: string): string =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[,\s]+/g, " ")
    .trim();

/** A name with and without its article and the word that says what it is: two things that differ only there are not told apart, so the agent asks which one. */
function forms(name: string, kind: "project" | "task"): Set<string> {
  const out = new Set([name]);
  for (const f of out) {
    out.add(f.replace(ARTICLE, ""));
    if (f.startsWith(`${kind} `)) out.add(f.slice(kind.length + 1));
    if (f.endsWith(` ${kind}`)) out.add(f.slice(0, -kind.length - 1));
  }
  for (const empty of ["", "the", "my", "our", kind]) out.delete(empty);
  return out;
}

/** Every way to read the message as this request. None when it is anything else. */
export function filingAsked(body: string): Reading[] {
  if (body.length > MOST) return [];
  let said = plain(body);
  const end = said.slice(-1);
  if (end === "." || end === "!" || end === "?") said = said.slice(0, -1).trimEnd();
  const words = said.split(" ");
  let at = 0;
  let asks = false;
  for (;;) {
    if (LEADS.has(words[at] ?? "")) at += 1;
    else if (ASKING.has(words[at] ?? "") && words[at + 1] === "you") {
      at += 2;
      asks = true;
    } else break;
  }
  if ((end === "?" && !asks) || !VERBS.has(words[at] ?? "")) return [];
  const rest = words.slice(at + 1);
  const out: Reading[] = [];
  for (let i = 1; i < rest.length - 1; i++) {
    if (!INTO.has(rest[i]!)) continue;
    const what = rest.slice(0, i).join(" ");
    const where = rest.slice(i + 1);
    out.push({ what, where: where.join(" ") });
    for (const n of [1, 2]) if (where.length > n && TAILS.has(where.slice(-n).join(" "))) out.push({ what, where: where.slice(0, -n).join(" ") });
  }
  return out;
}

const saysTask = (what: string): boolean => /^(?:(?:the|my|our) )?task /.test(what) || what.endsWith(" task");

/** The one task and the one project the message names, by their whole titles. Null when it names none, or when more than one fits. */
export function filingMeant(readings: readonly Reading[], known: { tasks: readonly Named[]; projects: readonly Named[]; here: string | null }): { taskId: string; recordId: string } | null {
  const fitting = (named: readonly Named[], kind: "project" | "task") => {
    const titled = named.map((n) => ({ id: n.id, forms: forms(plain(n.title), kind) }));
    return (words: string): string[] => {
      const said = forms(words, kind);
      return titled.filter((t) => [...said].some((f) => t.forms.has(f))).map((t) => t.id);
    };
  };
  const [taskOf, projectOf] = [fitting(known.tasks, "task"), fitting(known.projects, "project")];
  const found = new Map<string, { taskId: string; recordId: string }>();
  for (const { what, where } of readings) {
    const tasks = [...(HERE.has(what) && known.here !== null ? [known.here] : []), ...(saysTask(what) ? taskOf(what) : [])];
    if (tasks.length === 0) continue;
    for (const recordId of projectOf(where)) for (const taskId of tasks) found.set(`${taskId} ${recordId}`, { taskId, recordId });
  }
  return found.size === 1 ? [...found.values()][0]! : null;
}

/** The yes the Gate keeps for it, and what a call that would do it asks for: this task into this project. */
export const filingTarget = (taskId: string, recordId: string): string => `task:${taskId}:project:${recordId}`;
