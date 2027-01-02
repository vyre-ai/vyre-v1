// What the tool calls of a person's job were, for two readers: the repeated-work detector (didOf) and the agent asked to keep a finished job as a skill or an automation (keepJob, read back by job_steps).
import { commandsOf } from "../../../lib/shell-words.ts";
import { shortHash } from "../tools/fill.ts";
import { scrubInput } from "./journal.ts";
import { LEFT, plain, repeatInput } from "./step-input.ts";
import type { JournalEntry, JournalStore } from "./journal.ts";

const bare = (name: string): string => name.replace(/^(mcp__vyre__|vyre\.)/, "");
const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** What an agent keeps for itself (its notes, its plan, looking a tool up, asking, writing down a skill): never a step of the job. */
const BOOKS = /^(memory|todo|plan|ask|tool|use_tool|tool_search|load_skill|job_steps|steps|skill|skills|update_plan|write_stdin|view_image|a tool|TodoWrite|ToolSearch|Skill|AskUserQuestion|ExitPlanMode|EnterPlanMode)([._ ]|$)/;
/** Also not work that repeats: talk in Vyre, and a program's own lookups and helpers. */
const NOT_WORK = /^(chat|engine|forum|web_search)([._ ]|$)/;
const SHELL = /^(Bash|shell|command|exec_command|run_terminal_command|terminal_run)$/;
const EDIT = /^(Edit|Write|MultiEdit|NotebookEdit|apply_patch|file_change)$/;

const READ_WORDS = new Set("get list search read query find view show describe count lookup".split(" "));
/** Does the name of another server's tool (or of a program's own call, whose effect Vyre was not told) say it only reads? */
const looksRead = (name: string): boolean => {
  const w = (name.split(/__|\./).pop() ?? "").split(/[_-]/);
  if (w.some((x) => /^(mark|set|create|update|delete|send|add|remove|post|save)$/.test(x))) return false;
  return [w[0], w.at(-1)].some((x) => READ_WORDS.has(x ?? ""));
};

const ONLY_LOOKS = /^(ls|cat|head|tail|grep|egrep|rg|find|wc|pwd|echo|printf|cd|which|type|stat|du|df|env|date|sort|uniq|cut|jq|awk|less|more|tree|file|sleep|true|test|\[)$/;
const commandText = (input: unknown): string => {
  const c = rec(input)["command"];
  return Array.isArray(c) ? c.map(String).join(" ") : str(c);
};
/** Which programs a command line runs that may change something ("git pull && python3 invoice.py"); "" when it only looks, or cannot be read. */
export function commandKind(line: string, depth = 0): string {
  const writes = /(^|[^0-9&>=-])>{1,2}\s*(?!\/dev\/null\b|&)["']?[\w./~$]/.test(line);
  const out: string[] = [];
  for (const { words } of commandsOf(line) ?? []) {
    const w = words.filter((x) => !/^\w+=/.test(x));
    const prog = (w[0] ?? "").split("/").pop() ?? "";
    if (prog === "") continue;
    const inner = /^(ba|z|da)?sh$/.test(prog) ? w[w.findIndex((x) => /^-[a-z]*c$/.test(x)) + 1] : undefined;
    if (inner !== undefined && inner !== w[0] && depth < 3) {
      const k = commandKind(inner, depth + 1);
      if (k) out.push(k);
      continue;
    }
    const sub = w.slice(1).find((x) => !x.startsWith("-")) ?? "";
    if (!writes && (ONLY_LOOKS.test(prog) || (prog === "git" && /^(status|log|diff|show|branch|remote|rev-parse|blame)$/.test(sub)))) continue;
    const what = /^[a-z][a-z:_-]{1,30}$/.test(sub) ? sub : /\.(py|js|ts|mjs|sh|rb)$/.test(sub) ? sub.split("/").pop()! : "";
    out.push(what ? `${prog} ${what}` : prog);
  }
  return out.join(" && ");
}

const extensions = (input: unknown): string => {
  const i = rec(input);
  const changes = Array.isArray(i["changes"]) ? (i["changes"] as unknown[]) : [];
  const paths = [i["file_path"], i["notebook_path"], i["path"], ...changes.map((c) => rec(c)["path"])].map(str).filter(Boolean);
  return [...new Set(paths.map((p) => /\.[A-Za-z0-9]{1,8}$/.exec(p)?.[0] ?? ""))].sort().join(",");
};
/** What kind of thing a call was on (a list, a record type, another server's tool), which tells two jobs with the same tool names apart. Never a title, an address or any words. */
const onWhat = (input: unknown): string =>
  ["type", "typeId", "recordType", "list", "listId", "table", "collection", "kind", "template", "templateId", "server", "tool", "connection", "provider", "repo"]
    .flatMap((k) => {
      const v = str(rec(input)[k]);
      return v !== "" && v.length <= 100 ? [`${k}=${v}`] : [];
    })
    .join(" ");
// only a mark of it goes on the event and into the table: everyone in the chat can read the event
const marked = (name: string, what: string): string => (what === "" ? name : `${name}#${shortHash(what)}`);

/**
 * The things a turn changed, in the order it did them: what Vyre compares to notice the same work done again. A step is the tool's name, with a mark of what it was on (the kind of record, the
 * programs of a command, the kind of file, another server's tool), never the words it was given or answered. A read is not work (the same job looks up different things each time), a call that failed
 * did nothing, and the same step several times in a row is one step (two mails or three are the same routine).
 */
export function didOf(entries: readonly JournalEntry[]): string[] {
  const did: string[] = [];
  for (const e of entries) {
    if (e.state !== "done" || e.safety === "read") continue;
    const name = bare(e.name);
    if (BOOKS.test(name) || NOT_WORK.test(name)) continue;
    let step: string;
    if (SHELL.test(name)) {
      const kind = commandKind(commandText(e.input));
      if (kind === "") continue;
      step = marked("shell", kind);
    } else if (EDIT.test(name)) step = marked("edit", extensions(e.input));
    // a program's own lookups and helpers (Read, Grep, Task) start with a capital letter
    else if (/^[A-Z]/.test(name)) continue;
    else if ((e.own === true || name.startsWith("mcp__") || name.includes(".")) && looksRead(name)) continue;
    else step = marked(name, onWhat(e.input));
    if (did.at(-1) !== step) did.push(step);
  }
  return did;
}

// ---- the finished jobs, kept so a person can say "keep this"

const JOB = "job:";
/** SQL LIKE for the kept jobs: they outlast the day a turn's own list is kept. */
export const JOB_LIKE = `${JOB}%`;
export const JOB_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_JOBS = 8;
const MAX_STEPS = 40;
/** One list for each chat, agent and person: a job's inputs are its asker's alone. */
export const jobKey = (threadId: string, agentId: string, asker: string): string => `${JOB}${threadId}:${agentId}:${asker}`;

export interface Job {
  turnId: string;
  at: number;
  /** the start of what the person asked */
  asked: string;
  steps: Array<{ tool: string; ok: boolean; input?: unknown }>;
}

const turnOf = (callId: string): string => callId.slice(0, callId.indexOf("|"));
/** Keep the steps of a finished turn. A turn that did nothing but its own books keeps nothing; with too many jobs, those that only looked things up go first, then the oldest. */
export function keepJob(log: JournalStore, key: string, job: { threadId: string; turnId: string; asked: string }, entries: readonly JournalEntry[]): void {
  const steps = entries.filter((e) => (e.state === "done" || e.state === "failed") && !BOOKS.test(bare(e.name))).slice(0, MAX_STEPS);
  if (steps.length === 0) return;
  const row = (n: number, e: JournalEntry): JournalEntry => ({
    threadId: job.threadId,
    turnId: key,
    callId: `${job.turnId}|${String(n).padStart(3, "0")}`,
    name: e.name,
    input: repeatInput(scrubInput(e.input).value),
    safety: e.safety,
    state: e.state,
    at: e.at,
  });
  const said = job.asked.replace(/\s+/g, " ").trim();
  // a request that names a password or reads like it holds one is not kept at all
  const asked = plain(said, Number.MAX_SAFE_INTEGER) ? said.slice(0, 200) : LEFT;
  const head: JournalEntry = { ...row(0, steps[0]!), name: "asked", input: { asked }, safety: "read", state: "done" };
  const all = [...log.list(key).filter((e) => turnOf(e.callId) !== job.turnId), head, ...steps.map((e, i) => row(i + 1, e))];
  const turns = [...new Set(all.map((e) => turnOf(e.callId)))];
  const changed = new Set(turns.filter((t) => didOf(all.filter((e) => turnOf(e.callId) === t && !e.callId.endsWith("|000"))).length > 0));
  const keep = new Set([...turns].reverse().sort((a, b) => Number(changed.has(b)) - Number(changed.has(a))).slice(0, MAX_JOBS));
  log.drop(key);
  for (const e of all) if (keep.has(turnOf(e.callId))) log.put(e);
}

/** The kept jobs, newest first. */
export function readJobs(log: JournalStore, key: string): Job[] {
  const jobs = new Map<string, Job>();
  for (const e of log.list(key)) {
    const turnId = turnOf(e.callId);
    const job = jobs.get(turnId) ?? jobs.set(turnId, { turnId, at: e.at, asked: "", steps: [] }).get(turnId)!;
    if (e.callId.endsWith("|000")) job.asked = str(rec(e.input)["asked"]);
    else job.steps.push({ tool: bare(e.name), ok: e.state === "done", ...(e.input === null || e.input === undefined ? {} : { input: e.input }) });
  }
  return [...jobs.values()].sort((a, b) => b.at - a.at);
}
