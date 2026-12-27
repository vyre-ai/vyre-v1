// The crew as a person reads it (owner, 4 Nov 2026, prototype p-crew): one pure model over engine.crew.status. Every number here comes from the read; the words are said once, in one place, so the strip in the chat,
// the Crew pane, the Island and the header agree. Nothing here names a tool.
import type { CapMap } from "../../../../../../generated/types.ts";
import { accountName, modelName } from "../../../../../../lib/model-names.ts";

export type CrewStatusOut = CapMap["engine.crew.status"]["out"];
export type CrewMember = CrewStatusOut["members"][number];
export type CrewTotals = CrewStatusOut["totals"];
export type MemberState = CrewMember["state"];
export type Show = "all" | "working" | "needs_you" | "done" | "failed";

/** 0:12, 1:05, 1:02:03. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    r = s % 60;
  const two = (n: number): string => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

/** 41 s, 1 min 20 s, 2 h 5 min. */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) {
    const m = Math.floor(s / 60),
      r = s % 60;
    return r === 0 ? `${m} min` : `${m} min ${r} s`;
  }
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60);
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** $0.12; under a cent says so, and a flat plan that reports nothing says nothing. */
export function money(micros: number): string {
  if (micros <= 0) return "$0.00";
  if (micros < 10_000) return "under $0.01";
  return `$${(micros / 1_000_000).toFixed(2)}`;
}

/** 1,234 or 12.3k. */
export function tokens(n: number): string {
  return n < 10_000
    ? n.toLocaleString("en-US")
    : n < 1_000_000
      ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`
      : `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** The second line of a row: what it is on, what it found, or what went wrong, in plain words. */
export function lineOf(m: Pick<CrewMember, "state" | "step" | "found">): string {
  if (m.state === "working") return m.step ?? "Working";
  if (m.state === "needs_you") return m.step ?? "Needs you";
  if (m.state === "done") return m.found ?? "Done";
  if (m.state === "failed") return m.found ?? "Could not finish. Try again.";
  return "Stopped";
}

/** The word for a state, as the peek and the pane say it. */
export const stateWord = (s: MemberState): string =>
  s === "working"
    ? "Working"
    : s === "needs_you"
      ? "Needs you"
      : s === "done"
        ? "Done"
        : s === "failed"
          ? "Failed"
          : "Stopped";

/** The role next to the name: what the helper was asked to do, short. */
/** What it was asked, next to its name. A helper with no name of its own is called by what it was asked, so there is nothing to add. */
export const roleOf = (m: Pick<CrewMember, "title"> & { name?: string | undefined; kind?: string }): string =>
  m.kind === "teammate"
    ? (m.name ?? "")
    : m.name === undefined || m.name === m.title
      ? ""
      : m.title.length > 28
        ? `${m.title.slice(0, 27)}…`
        : m.title;

/** The name a row wears: the helper's own name, else its title. */
/** The bold name of a row: what it was asked, the same for a helper and a coder. */
export const nameOf = (m: Pick<CrewMember, "name" | "title"> & { kind?: string }): string =>
  m.kind === "teammate" ? m.title : (m.name ?? m.title);

/** The model tag of a row: the model that really ran, and where it came from when the person chose it. */
export function modelTag(m: Pick<CrewMember, "model" | "accountLabel" | "why" | "fellBackFrom">): string {
  if (!m.model) return "";
  const from = m.fellBackFrom ? ` (not ${modelName(m.fellBackFrom)})` : "";
  return `${modelName(m.model)}${from}`;
}

/** The strip's one line: how many, who needs you, how long. */
export function stripTitle(t: CrewTotals): string {
  if (t.members === 0) return "";
  const noun = t.members === 1 ? "1 helper" : `${t.members} helpers`;
  if (t.working === 0 && t.needsYou === 0) {
    if (t.failed > 0 || t.stopped > 0)
      return `${t.done} of ${t.members} done${t.failed > 0 ? ` · ${t.failed} failed` : ""}${t.stopped > 0 ? ` · ${t.stopped} stopped` : ""} · ${span(t.elapsedMs)}`;
    return `${t.done} of ${t.members} done · ${span(t.elapsedMs)}`;
  }
  const parts = [noun];
  if (t.needsYou > 0) parts.push(`${t.needsYou} needs you`);
  else parts.push("working");
  // "2 of 4 done" while the rest still work: the count of what is truly finished, never of what was only started
  if (t.done > 0) parts.push(`${t.done} of ${t.members} done`);
  parts.push(clock(t.elapsedMs));
  return parts.join(" · ");
}

/** The strip's light: needs you beats working beats finished. */
export const stripTone = (t: CrewTotals): "need" | "live" | "idle" =>
  t.needsYou > 0 ? "need" : t.working > 0 ? "live" : "idle";

const RANK: Record<MemberState, number> = { needs_you: 0, failed: 1, working: 2, stopped: 3, done: 4 };

/** What a row's Show menu keeps. */
export const shows = (m: Pick<CrewMember, "state">, show: Show): boolean => show === "all" || m.state === show;

/** Needs you first, then failed, then working, then the rest; the order they started in within each. */
export function sorted<T extends Pick<CrewMember, "state" | "startedAt">>(members: readonly T[]): T[] {
  return [...members].sort((a, b) => RANK[a.state] - RANK[b.state] || a.startedAt - b.startedAt);
}

/** The timeline: each member's bar as fractions of the whole span (start and width, 0 to 1). */
export function timeline(
  members: readonly Pick<CrewMember, "startedAt" | "endedAt" | "elapsedMs" | "state">[],
  now: number,
): Array<{ left: number; width: number }> {
  if (members.length === 0) return [];
  const start = Math.min(...members.map((m) => m.startedAt));
  const end = Math.max(...members.map((m) => m.endedAt ?? Math.max(now, m.startedAt + m.elapsedMs)));
  const whole = Math.max(1, end - start);
  return members.map((m) => {
    const to = m.endedAt ?? Math.max(now, m.startedAt + m.elapsedMs);
    return { left: (m.startedAt - start) / whole, width: Math.max(0.02, (to - m.startedAt) / whole) };
  });
}

/** "Ran together: 41 s instead of 1 min 20 s": only when they really overlapped and all of them have ended. */
export function ranTogether(
  members: readonly Pick<CrewMember, "startedAt" | "endedAt" | "elapsedMs" | "state">[],
): string | null {
  const ended = members.filter((m) => m.endedAt !== undefined && m.state !== "working");
  if (members.length < 2 || ended.length !== members.length) return null;
  const wall = Math.max(...ended.map((m) => m.endedAt!)) - Math.min(...ended.map((m) => m.startedAt));
  const sum = ended.reduce((n, m) => n + m.elapsedMs, 0);
  if (sum - wall < 1500) return null;
  return `Ran together: ${span(wall)} instead of ${span(sum)}`;
}

/** The one calm sentence of totals for the Crew pane: who is where, how long, how many tokens, what it cost. Only what is known. */
export function totalsLine(t: CrewTotals): string {
  if (t.members === 0) return "No helpers yet";
  const bits: string[] = [];
  if (t.working > 0) bits.push(`${t.working} working`);
  if (t.needsYou > 0) bits.push(`${t.needsYou} needs you`);
  if (t.done > 0) bits.push(`${t.done} done`);
  if (t.failed > 0) bits.push(`${t.failed} failed`);
  if (t.stopped > 0) bits.push(`${t.stopped} stopped`);
  bits.push(span(t.elapsedMs));
  if (t.tokensIn + t.tokensOut > 0) bits.push(`${tokens(t.tokensIn + t.tokensOut)} tokens`);
  if (t.costMicros > 0) bits.push(money(t.costMicros));
  return bits.join(" · ");
}

/** A long name cut in the middle, so two helpers with the same start can still be told apart. */
export function middle(text: string, max = 18): string {
  if (text.length <= max) return text;
  const keep = max - 1,
    head = Math.ceil(keep / 2),
    tail = Math.floor(keep / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** Input against output as fractions of the sum, for the token bar. */
export function tokenSplit(t: Pick<CrewTotals, "tokensIn" | "tokensOut">): { input: number; output: number } {
  const sum = t.tokensIn + t.tokensOut;
  return sum === 0 ? { input: 0, output: 0 } : { input: t.tokensIn / sum, output: t.tokensOut / sum };
}

/** Code work shows its branch and its change; plain research shows neither. */
export const isCode = (m: Pick<CrewMember, "branch">): boolean => m.branch !== undefined && m.branch !== "";

/** The Island and header counts: how many are on it, and how many wait for a person. */
export function counts(t: CrewTotals): { active: number; needsYou: number } {
  return { active: t.working + t.needsYou, needsYou: t.needsYou };
}

/** Keys in the Crew pane: Cmd or Ctrl and the full stop stops all; Alt and 1 to 9 jumps to that helper. */
export function keyAction(
  e: { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean },
  rows: readonly { id: string }[],
): { kind: "stop_all" } | { kind: "jump"; id: string } | null {
  if ((e.metaKey || e.ctrlKey) && (e.key === "." || e.code === "Period")) return { kind: "stop_all" };
  if (e.altKey) {
    const n = /^(?:Digit|Numpad)([1-9])$/.exec(e.code ?? "")?.[1] ?? (/^[1-9]$/.test(e.key) ? e.key : "");
    const row = n ? rows[Number(n) - 1] : undefined;
    if (row) return { kind: "jump", id: row.id };
  }
  return null;
}

/** The header chip: its badge counts the helpers on it (else all of them); while any is running it says "3 working" and who needs you. */
export function crewChipOf(t: CrewTotals): { active: number; total: number; label: string; text: string } {
  const c = counts(t);
  const noun = t.members === 1 ? "helper" : "helpers";
  const label =
    c.needsYou > 0
      ? `${t.members} ${noun}, ${c.needsYou} ${c.needsYou === 1 ? "needs" : "need"} you`
      : c.active > 0
        ? `${c.active} ${c.active === 1 ? "helper" : "helpers"} working`
        : `${t.members} ${noun}, all done`;
  const text =
    c.active === 0
      ? ""
      : [t.working > 0 ? `${t.working} working` : "", c.needsYou > 0 ? `${c.needsYou} needs you` : ""]
          .filter((x) => x !== "")
          .join(" · ");
  return { active: c.active, total: t.members, label, text };
}

/** What the last test run said: "Tests running", "Tests passing" (with the count when known), "3 failing". */
export function testsWords(t: CrewMember["tests"]): string {
  if (!t) return "";
  if (t.state === "running") return "Tests running";
  if (t.state === "passing") return t.passed !== undefined ? `${t.passed} tests passing` : "Tests passing";
  if (t.failed !== undefined)
    return t.passed !== undefined ? `${t.passed} passing, ${t.failed} failing` : `${t.failed} failing`;
  return "Tests failing";
}

/** The helpers that wait for a person's yes with a held request to answer: each one's request is drawn as an approval card under the strip. */
export const holdsOf = <T extends Pick<CrewMember, "state"> & { holdTaskId?: string }>(
  members: readonly T[],
): Array<T & { holdTaskId: string }> =>
  members.filter(
    (m): m is T & { holdTaskId: string } =>
      m.state === "needs_you" && typeof m.holdTaskId === "string" && m.holdTaskId !== "",
  );

/** The id a helper's face is drawn from: its own, so each helper has a stable face of its own, distinct within a crew and the same after a reload, even when they all run as the same agent. */
export const faceSeed = (m: Pick<CrewMember, "id">): string => m.id;

/** The muted part of a row's first line: what it was asked, then whose helper it is. A helper called by its title says only whose it is. */
export function jobLine(m: Pick<CrewMember, "title"> & { name?: string | undefined }, parentName?: string): string {
  const role = roleOf(m);
  const whose = parentName ? `${parentName}'s helper` : "";
  return [role, whose].filter((x) => x !== "").join(" · ");
}

/** The coders (teammates) of the chat join the first strip, so the whole crew reads in one place: they are on the strip that holds the earliest helper, or on the only strip there is. */
export function withTeammates<T extends Pick<CrewMember, "startedAt">>(
  rows: readonly T[],
  live: CrewStatusOut | null,
): Array<T | CrewMember> {
  if (!live) return [...rows];
  const mates = live.members.filter((m) => m.kind === "teammate");
  if (mates.length === 0) return [...rows];
  const have = new Set(rows.map((r) => (r as { id?: string }).id));
  if (rows.length === 0) return mates.filter((m) => !have.has(m.id));
  const earliest = Math.min(...live.members.filter((m) => m.kind === "helper").map((m) => m.startedAt));
  const here = Math.min(...rows.map((r) => r.startedAt));
  return here <= earliest ? [...rows, ...mates.filter((m) => !have.has(m.id))] : [...rows];
}

export type SortKey = "state" | "time" | "tokens" | "cost";

/** The totals sentence as parts a person can press: each figure sorts the helpers by it (who is where, longest, most tokens, dearest). Only the figures that are known. */
export function totalsParts(t: CrewTotals): Array<{ key: SortKey; text: string }> {
  if (t.members === 0) return [];
  const where = totalsLine({ ...t, elapsedMs: 0, tokensIn: 0, tokensOut: 0, costMicros: 0 })
    .split(" · ")
    .slice(0, -1)
    .join(" · ");
  const parts: Array<{ key: SortKey; text: string }> = [
    { key: "state", text: where },
    { key: "time", text: span(t.elapsedMs) },
  ];
  if (t.tokensIn + t.tokensOut > 0) parts.push({ key: "tokens", text: `${tokens(t.tokensIn + t.tokensOut)} tokens` });
  if (t.costMicros > 0) parts.push({ key: "cost", text: money(t.costMicros) });
  return parts;
}

/** Helpers in the order a figure asks for: state is the default (needs you first), the others put the most first. */
export function sortedBy<
  T extends Pick<CrewMember, "state" | "startedAt" | "elapsedMs" | "tokensIn" | "tokensOut" | "costMicros">,
>(members: readonly T[], key: SortKey): T[] {
  if (key === "state") return sorted(members);
  const by = (m: T): number =>
    key === "time" ? m.elapsedMs : key === "tokens" ? m.tokensIn + m.tokensOut : m.costMicros;
  return [...members].sort((a, b) => by(b) - by(a) || a.startedAt - b.startedAt);
}

/** The account a helper runs on, as a person reads it. */
export const accountWords = (m: Pick<CrewMember, "accountLabel">): string => accountName(m.accountLabel);

/** The Island's words: who needs what when one helper waits ("Read the Pine quote needs your OK to open pine-works.example"), how many when several do, else that they work. */
export function islandText(status: CrewStatusOut): string {
  const waiting = status.members.filter((m) => m.state === "needs_you");
  if (waiting.length === 1) {
    const m = waiting[0]!;
    return `${nameOf(m)} · ${lineOf(m)}`;
  }
  if (waiting.length > 1) return `${waiting.length} helpers need you`;
  return "Working";
}

/**
 * Where the coders' Review all and Merge stand: "working" while any helper of the strip still works or waits (the buttons are not offered, the header says why: it is still working), "ready" once every helper is done and
 * a coder has something to land, "merged" when every coder's branch has landed. A crew with no coder has none of it.
 */
export function mergeStateOf(
  members: ReadonlyArray<Pick<CrewMember, "state" | "kind"> & { merged?: boolean | undefined }>,
): "none" | "working" | "ready" | "merged" {
  const coders = members.filter((m) => m.kind === "teammate");
  if (coders.length === 0) return "none";
  if (coders.every((m) => m.merged === true)) return "merged";
  return members.every((m) => m.state === "done") ? "ready" : "working";
}

/** The id the crew read gives a subagent a command-line engine started in its turn: the engine's own call id, kept to letters and digits (modules/engine/own-subagents.ts, crew-status.ts). */
export const subagentId = (callId: string): string => `sub_${callId.replace(/[^A-Za-z0-9]/g, "")}`;

/** The subagents a reply's own blocks name: the calls that started them. */
export function subagentIdsOf(blocks: ReadonlyArray<{ type: string; data?: unknown }>): string[] {
  return blocks.flatMap((b) => {
    const d = (b.data && typeof b.data === "object" ? b.data : {}) as { id?: unknown; name?: unknown };
    return b.type === "tool_call" && /^(Agent|Task)$/.test(String(d.name)) && typeof d.id === "string"
      ? [subagentId(d.id)]
      : [];
  });
}

/** The subagents of a chat that no reply shows yet: they work now, or they finished and the reply that carries them is still being written. */
export function liveSubagents(status: CrewStatusOut | null, shown: ReadonlySet<string>): CrewMember[] {
  return (status?.members ?? []).filter((m) => m.kind === "subagent" && !shown.has(m.id));
}

/** The totals of a few rows, for a strip that shows only some of the crew. */
export function totalsOf(members: readonly CrewMember[]): CrewTotals {
  const by = (s: MemberState): number => members.filter((m) => m.state === s).length;
  return {
    members: members.length,
    working: by("working"),
    done: by("done"),
    needsYou: by("needs_you"),
    failed: by("failed"),
    stopped: by("stopped"),
    tokensIn: 0,
    tokensOut: 0,
    costMicros: 0,
    filesChanged: 0,
    added: 0,
    deleted: 0,
    elapsedMs: Math.max(0, ...members.map((m) => m.elapsedMs)),
  };
}

/** The subagents of a running turn, read from its live activity: the Agent calls are rows (task, state, clock), and what each is on is the asker's own live words. No read, no timer. */
export function subagentsOfActivity(
  turn: { threadId: string; agentId: string },
  snap: {
    steps: ReadonlyArray<{
      id: string;
      name: string;
      state: "live" | "done" | "failed" | "waiting" | "stopped";
      detail?: string;
      at?: number;
      endedAt?: number;
    }>;
    subs?: Readonly<Record<string, ReadonlyArray<{ name: string; detail?: string }>>>;
    titles?: Readonly<Record<string, string>>;
  },
  words: (name: string, detail?: string) => string,
  now: number,
  /** Whether the viewer is the person the turn runs for. Anyone else gets a plain "Helper N": no task line, no steps (they never receive them either). */
  asker = true,
): CrewMember[] {
  let nth = 0;
  return snap.steps
    .filter((x) => /^(Agent|Task)$/.test(x.name))
    .map((x) => {
      const own = asker ? (snap.subs?.[x.id] ?? []).map((y) => words(y.name, y.detail)) : [];
      nth += 1;
      const task = asker ? (snap.titles?.[x.id] ?? "") : "";
      const startedAt = x.at ?? now;
      return {
        kind: "subagent",
        id: subagentId(x.id),
        parentThreadId: turn.threadId,
        // the task line follows the call by up to a frame: the row is there at once and says "Starting" until it lands
        title: asker ? (task !== "" ? task : "Starting") : `Helper ${nth}`,
        agentId: turn.agentId,
        state: x.state === "live" || x.state === "waiting" ? "working" : x.state === "done" ? "done" : "failed",
        ...(x.state === "live" && own.length > 0 ? { step: own[own.length - 1]! } : {}),
        ...(own.length > 0 ? { steps: own } : {}),
        startedAt,
        ...(x.endedAt !== undefined ? { endedAt: x.endedAt } : {}),
        elapsedMs: Math.max(0, (x.endedAt ?? now) - startedAt),
        tokensIn: 0,
        tokensOut: 0,
        costMicros: 0,
      } as CrewMember;
    });
}

/** The crew read with the subagents of a running turn added (the live ones win for the same id): the strip, island, chip and pane all see one list. */
export function withLive(status: CrewStatusOut | null, live: readonly CrewMember[]): CrewStatusOut | null {
  if (live.length === 0) return status;
  // A subagent the live frames call done while the read still says it works is one that was only LAUNCHED (a helper in the background: its call's result says it started): the read knows, the frames do not
  const readOf = new Map((status?.members ?? []).map((m) => [m.id, m] as const));
  const kept = live.map((m) => {
    const r = readOf.get(m.id);
    return r !== undefined && r.kind === "subagent" && r.state === "working" && m.state !== "working" ? r : m;
  });
  const have = new Set(kept.map((m) => m.id));
  const members = [...(status?.members ?? []).filter((m) => !have.has(m.id)), ...kept];
  const t = totalsOf(members);
  return {
    members,
    totals: {
      ...t,
      tokensIn: status?.totals.tokensIn ?? 0,
      tokensOut: status?.totals.tokensOut ?? 0,
      costMicros: status?.totals.costMicros ?? 0,
    },
  } as CrewStatusOut;
}

/** The line above the composer while helpers or jobs work and nobody is writing: "3 helpers working, 1 of 4 done, 2 min". Only what is true: working now, done so far, the time since the first started. */
export function backgroundWords(t: CrewTotals): string {
  const noun = t.working === 1 ? "1 helper" : `${t.working} helpers`;
  const done = t.done > 0 ? `, ${t.done} of ${t.members} done` : "";
  return `${noun} working${done}, ${span(t.elapsedMs)}`;
}

/** "Side by side" (who ran when) means something only for two or more helpers that have each run long enough to compare: a second at least. */
export const sideBySide = (members: readonly Pick<CrewMember, "elapsedMs">[]): boolean =>
  members.filter((m) => m.elapsedMs >= 1000).length >= 2;
