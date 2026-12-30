// The agent page's logic, with no renderer (spec 2.6 Agent, 3.2 Agent page): the five tabs, the status line, the role line and what may be saved, the strip of numbers, the
// routine label every routine post carries, and the settings rows. Nothing here reads the replica, so the tests drive every rule directly.
import type { CapMap } from "../../../../../../generated/types.ts";
import { agoLabel, cronWords, nextLabel, onceWords, routineShift } from "../rightpane/model.ts";
import type { Clock } from "../rightpane/model.ts";

export type { Clock } from "../rightpane/model.ts";

export type AgentRow = CapMap["agents.get"]["out"]["agent"];
export type Summary = CapMap["agents.summary"]["out"];
export type Routine = CapMap["agents.routines.list"]["out"]["routines"][number];
export type Suggestion = CapMap["agents.suggestions.list"]["out"]["suggestions"][number];
export type Config = CapMap["agents.config.get"]["out"];
export type Thread = CapMap["threads.list"]["out"]["threads"][number];

export type TabKey = "activity" | "chats" | "memory" | "files" | "computer" | "settings";
export const TABS: readonly { key: TabKey; title: string }[] = [
  { key: "chats", title: "Chats" },
  { key: "memory", title: "Memory" },
  { key: "files", title: "Files" },
  { key: "computer", title: "Computer" },
  { key: "settings", title: "Settings" },
];
export const DEFAULT_TAB: TabKey = "chats";
/** An agent that runs outside Vyre: what it did comes first. No computer of ours and no settings of ours: it has its own. */
export const OUTSIDE_TABS: readonly { key: TabKey; title: string }[] = [
  { key: "activity", title: "Activity" },
  { key: "chats", title: "Chats" },
  { key: "memory", title: "Memory" },
  { key: "files", title: "Files" },
];

export function isTabKey(v: string): v is TabKey {
  return v === "activity" || TABS.some((t) => t.key === v);
}

export const isOutside = (a: Pick<AgentRow, "runtime">): boolean => a.runtime === "outside";

/* ---------- status ---------- */

// The agent's own state (a turn in the last two minutes, or not), worded apart from its workspace's sleep, which the Computer tab says as Asleep (owner walk, 12 Nov: "Awake" over "Asleep" on one screen)
export const STATUS_WORDS: Record<AgentRow["status"], string> = {
  awake: "Active",
  working: "Working",
  asleep: "Idle",
  paused: "Paused",
};

/** An outside agent is not asleep: it is somewhere else, and may be off. */
const OUTSIDE_WORDS: Record<AgentRow["status"], string> = {
  awake: "Online",
  working: "Working",
  asleep: "Offline",
  paused: "Paused",
};

/** "Working", "Idle", or "Paused by Maya Chen: Waiting for the new retainer terms". */
export function statusLine(a: AgentRow, nameOf: (id: string) => string): string {
  if (isOutside(a)) return OUTSIDE_WORDS[a.status];
  if (a.status !== "paused") return STATUS_WORDS[a.status];
  const who = a.pausedBy ? ` by ${nameOf(a.pausedBy)}` : "";
  return a.pausedReason ? `Paused${who}: ${a.pausedReason}` : `Paused${who}`;
}

/** The plain line under the name of an outside agent. */
export const OUTSIDE_LINE =
  "Runs outside Vyre, on its own computer. Only you can use it. Vyre sees what it does here, not what it does there.";
/** Said where a person might wait for it. */
export const offlineLine = (name: string): string =>
  `${name} is offline. It will see new tasks and mentions the next time it checks in.`;

/* ---------- activity ---------- */

export type Activity = CapMap["mcp.activity.list"]["out"]["rows"][number];
export const OUTCOME_WORDS: Record<Activity["outcome"], string> = {
  ok: "Done",
  error: "Failed",
  held: "Waiting for your yes",
};
/** "records_query" reads "records query": a tool name is the only name a call has. */
export const toolWords = (tool: string): string => tool.replace(/_/g, " ");

/* ---------- the role line ---------- */

export const ROLE_MAX = 140;

/** What Enter would save: trimmed, one line, and not the same as before. Null means nothing to save. */
export function roleToSave(draft: string, current: string): string | null {
  const next = draft.replace(/\s+/g, " ").trim();
  if (next === "" || next === current.trim()) return null;
  return next.length > ROLE_MAX ? next.slice(0, ROLE_MAX).trimEnd() : next;
}

/** The hover note on a read-only role line. */
export const LOCKED_NOTE = "Only people who can change this agent can edit this line";

/* ---------- the strip ---------- */

export interface Stat {
  key: string;
  value: string;
  label: string;
}

/** Dollars from micros: "$0.42", "$5", "$12", "$1.5k". Whole amounts drop the cents; nothing spent is "$0.00". */
export function dollars(micros: number): string {
  const d = micros / 1_000_000;
  if (d >= 1000) return `$${(d / 1000).toFixed(d >= 10_000 ? 0 : 1)}k`;
  if (d >= 10 || (d > 0 && Number.isInteger(d))) return `$${Math.round(d)}`;
  return `$${d.toFixed(2)}`;
}

/** "$0.42 of $5 today", or just the spend when no daily limit is set. */
export function spendLine(s: Summary): string {
  return s.spendLimitMicros !== undefined && s.spendLimitMicros > 0
    ? `${dollars(s.spendTodayMicros)} of ${dollars(s.spendLimitMicros)} today`
    : `${dollars(s.spendTodayMicros)} today`;
}

export function spendRatio(s: Summary): number {
  return s.spendLimitMicros !== undefined && s.spendLimitMicros > 0
    ? Math.min(1, s.spendTodayMicros / s.spendLimitMicros)
    : 0;
}

/** Does the strip have anything to say? A new agent shows no row of zeros: the strip waits for its first chat, task, run, spend or memory fact. */
export function hasActivity(s: Summary): boolean {
  return (
    s.chatsThisWeek > 0 ||
    s.openTasks > 0 ||
    s.runsToday > 0 ||
    s.spendTodayMicros > 0 ||
    s.memoryFacts > 0 ||
    s.proposedFacts > 0
  );
}

/** The numbers under the name: chats this week, open tasks, runs today, spend against limit, memory facts, proposed facts. */
export function stripOf(s: Summary): Stat[] {
  return [
    {
      key: "chats",
      value: String(s.chatsThisWeek),
      label: s.chatsThisWeek === 1 ? "chat this week" : "chats this week",
    },
    { key: "tasks", value: String(s.openTasks), label: s.openTasks === 1 ? "open task" : "open tasks" },
    { key: "runs", value: String(s.runsToday), label: s.runsToday === 1 ? "run today" : "runs today" },
    {
      key: "spend",
      value: dollars(s.spendTodayMicros),
      label:
        s.spendLimitMicros !== undefined && s.spendLimitMicros > 0
          ? `of ${dollars(s.spendLimitMicros)} today`
          : "spent today",
    },
    { key: "facts", value: String(s.memoryFacts), label: s.memoryFacts === 1 ? "memory fact" : "memory facts" },
    {
      key: "proposed",
      value: String(s.proposedFacts),
      label: s.proposedFacts === 1 ? "proposed fact" : "proposed facts",
    },
  ];
}

/* ---------- routines and their label ---------- */

/** The line every message or post an agent makes because of a routine carries. Nobody else sees or edits the routine. */
export function routineLabel(agentName: string, ownerName: string): string {
  return `Sent by ${agentName} on a routine ${ownerName} set`;
}

/** Only the routines you set are yours to see on this page: another person's routine stays theirs. */
export function mineOnly(routines: readonly Routine[], meId: string): Routine[] {
  return routines.filter((r) => r.ownerId === meId);
}

export function routineNote(r: Routine, c: Clock): string {
  if (r.at !== undefined) return `${r.enabled || r.at <= c.now ? "" : "Paused · "}${onceWords(r.at, c)}`;
  const words = r.kind === "watch" ? "On new messages" : cronWords(r.cron ?? "", routineShift(r, c));
  const when = r.enabled ? words : `Paused · ${words}`;
  if (r.enabled && r.nextRunAt !== undefined) return `${when} · next ${nextLabel(r.nextRunAt, c)}`;
  return when;
}

export function lastRun(r: Routine, c: Clock): string {
  return r.lastRunAt === undefined ? "Not run yet" : `Last run ${agoLabel(r.lastRunAt, c)}`;
}

/* ---------- settings rows ---------- */

export const AGENT_MD_LIMIT = 150;

/** "93 of 150 lines"; over 130 it says so. */
export function instructionsLine(lines: number): string {
  return lines > AGENT_MD_LIMIT
    ? `${lines} of ${AGENT_MD_LIMIT} lines, over the limit`
    : lines > 130
      ? `${lines} of ${AGENT_MD_LIMIT} lines, nearly full`
      : `${lines} of ${AGENT_MD_LIMIT} lines`;
}

export const CAPTURE_WORDS: Record<AgentRow["captureMode"], string> = {
  auto: "Learns on its own, you can undo",
  propose: "Proposes facts for you to accept",
  auto_low_risk: "Saves low-risk facts on its own",
  off: "Does not capture memory",
};

export function accountLine(a: AgentRow): string {
  return a.accountPolicy === "key"
    ? `Runs on the key ${a.accountKey ?? "set for it"}`
    : "Runs on the account of whoever asks";
}

/* ---------- AI accounts: the chat key, the ordered fallback list and the memory key ---------- */

export type AccountChoice = CapMap["engine.accounts.list"]["out"]["accounts"][number];

/** The words for an account in a list: its title, and "yours" or "shared" so two keys of one provider can be told apart. */
export function accountName(accounts: readonly AccountChoice[], ref: string): string {
  const a = accounts.find((x) => x.ref === ref);
  return a ? `${a.title}${a.mine ? " (yours)" : " (shared)"}` : `${ref} (not available)`;
}

/** Accounts an agent may be pinned to: every account that works or can be tried; one that is signed out says so in its name. */
export function accountOptions(accounts: readonly AccountChoice[], taken: readonly string[] = []): AccountChoice[] {
  return accounts.filter((a) => !taken.includes(a.ref));
}

export const STATUS_NOTE: Readonly<Record<AccountChoice["status"], string>> = {
  ok: "",
  untested: "",
  expired: "Sign in again",
  failed: "Failing",
};

/** One step in the ordered fallback list: move the entry at `i` up (-1) or down (+1). Out of range leaves the list as it was. */
export function moveRef(list: readonly string[], i: number, by: -1 | 1): string[] {
  const j = i + by;
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  const x = out[i] as string;
  out[i] = out[j] as string;
  out[j] = x;
  return out;
}

export function chatKeyNote(
  a: Pick<AgentRow, "accountPolicy" | "accountKey">,
  accounts: readonly AccountChoice[],
): string {
  return a.accountPolicy === "key" && a.accountKey
    ? `Always ${accountName(accounts, a.accountKey)}`
    : "The account of whoever asks, then the fallbacks below";
}

export function memoryKeyNote(a: Pick<AgentRow, "memoryKey">, accounts: readonly AccountChoice[]): string {
  return a.memoryKey
    ? `${accountName(accounts, a.memoryKey)} pays for this agent's memory upkeep`
    : "The Space memory key; with none, upkeep follows rules only";
}

export interface LimitRow {
  key: string;
  label: string;
  value: string;
}

/** Only the limits that are set. Money caps apply to API keys; subscriptions are capped in turns, time and tokens. */
export function limitRows(l: AgentRow["limits"]): LimitRow[] {
  const out: LimitRow[] = [];
  if (l.runCostMicros !== undefined) out.push({ key: "run", label: "Spend per run", value: dollars(l.runCostMicros) });
  if (l.dayCostMicros !== undefined) out.push({ key: "day", label: "Spend per day", value: dollars(l.dayCostMicros) });
  if (l.monthCostMicros !== undefined)
    out.push({ key: "month", label: "Spend per month", value: dollars(l.monthCostMicros) });
  if (l.turnsPerDay !== undefined) out.push({ key: "turns", label: "Turns per day", value: String(l.turnsPerDay) });
  if (l.minutesPerRun !== undefined)
    out.push({ key: "mins", label: "Minutes per run", value: String(l.minutesPerRun) });
  if (l.tokensPerDay !== undefined)
    out.push({ key: "tokens", label: "Tokens per day", value: l.tokensPerDay.toLocaleString("en-US") });
  return out;
}

/** The agent's chats: threads it leads or listens in, newest first. */
export function chatsOf(agentId: string, threads: readonly Thread[]): Thread[] {
  return threads
    .filter((t) => (t.kind === "chat" || t.kind === "channel") && t.agents.some((a) => a.agentId === agentId))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function chatNote(t: Thread, c: Clock): string {
  return agoLabel(t.createdAt, c);
}

/** The one-line result of a suggestion for its row. */
export function suggestionTitle(s: Suggestion): string {
  const first = s.diff.split("\n").find((l) => l.startsWith("+") && !l.startsWith("+++"));
  const added = first ? first.slice(1).trim() : "";
  return s.kind === "template"
    ? `Template change to ${s.file}`
    : added !== ""
      ? `${s.file}: ${added}`
      : `Change to ${s.file}`;
}

/** Builds a list from a list. Written as a function (not `.map`) so a list of JSX is plainly the composition of its parts. */
export function collect<T, U>(list: readonly T[], fn: (item: T, index: number) => U): U[] {
  const out: U[] = [];
  for (const [i, x] of list.entries()) out.push(fn(x, i));
  return out;
}

/** The AI account for the agent's own work (routines, watchers, helpers), in a line: Automatic, or the Space AI account by name. */
export function workKeyNote(a: Pick<AgentRow, "workKey">, accounts: readonly AccountChoice[]): string {
  return a.workKey
    ? `Its own work runs on ${accountName(accounts, a.workKey)}, where the Space keeps it for this agent`
    : "Its own work runs on the cheapest Space AI account kept for it. In a chat, the person's own account comes first";
}

/** The Settings row for an agent's computer: what the Computer tab knows. A bound workspace and Space browser say so; an older desktop alone is named as it is; when neither is known here the row is neutral, never a claim. */
export function computerRowNote(bound: boolean, hasOlderDesktop: boolean): string {
  if (bound) return "A terminal and a browser of its own";
  if (hasOlderDesktop) return "Has an older desktop";
  return "Its terminal and browser are on the Computer tab";
}
