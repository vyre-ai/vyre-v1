// The conversation's logic, with no renderer (spec 3.2 Chats, 2.5 Chat, 4.13 Agents lead and listen): which messages are on the page (the last 50, older ones stream in),
// how they group into a timeline, how an agent's work folds into "Worked 14s · 3 steps", who leads and who listens, what a send does while an agent works (queue it, or
// interrupt), and the optimistic message that shows in the same frame as the send.
import { stepLabel } from "./activity.ts";
import { MONTHS, WEEKDAYS, dayNumber, local, timeLabel, timeTitle } from "./chat-time.ts";
import type { Clock } from "./chat-time.ts";
export {
  DAY,
  MONTHS,
  WEEKDAYS,
  clockParts,
  dayNumber,
  local,
  timeLabel,
  timeTitle,
  weekdayShort,
  whenLabel,
} from "./chat-time.ts";
import type { CapMap } from "../../../../../../generated/types.ts";
import { partsIn } from "../../../../../../lib/zones.ts";
import { BLOCK_FALLBACKS, isNativeBlockType } from "../../../../../../ui/src/blocks/registry.ts";
import { applyFallback } from "../../../../../../ui/src/blocks/GenericBlock.tsx";
import { createIncrementalMarkdown } from "../../../../../../ui/src/stream/markdown.ts";
import type { Block as MdBlock } from "../../../../../../ui/src/stream/markdown.ts";
import { isTurnStatus } from "./status.ts";
import { route } from "../../../../../../lib/route.ts";
import { agentForPerson } from "../../../../../../lib/words/agent-name.ts";
import { chatName } from "../../../../../../lib/chat-name.ts";
import { withoutRawIds } from "../../../../../../lib/id-shapes.ts";

export type Thread = CapMap["threads.get"]["out"]["thread"];
export type Message = CapMap["chat.messages.list"]["out"]["messages"][number];
export type MessageBlock = Message["blocks"][number];
export type ThreadAgent = Thread["agents"][number];
export type Helper = CapMap["chat.helpers.list"]["out"]["helpers"][number];
export type AgentMode = ThreadAgent["mode"];

export type { Clock } from "./chat-time.ts";

/**
 * Two different counts, never swapped: `membersIn` is everyone in the chat, people AND agents (what the head's number shows); `peopleIn` is the people alone (what privacy and "shared" rules
 * count: a chat is shared when two or more PEOPLE read it, never because an agent is in it).
 */
export const membersIn = (t: { members: ReadonlyArray<{ kind: string }> }): number => t.members.length;
export const peopleIn = (t: { members: ReadonlyArray<{ kind: string }> }): number =>
  t.members.filter((p) => p.kind === "person").length;

/** Resume any chat: the last 50 messages paint first, older ones stream in as the person scrolls up (V1-SPEC speed budgets). */
export const WINDOW = 50;

/* ---------- which messages are on the page ---------- */

export function byOrder(messages: readonly Message[]): Message[] {
  return messages.slice().sort((a, b) => a.threadSeq - b.threadSeq);
}

export interface Windowed {
  rows: Message[];
  /** Messages the kept copy has that are not mounted. */
  hiddenLocal: number;
}

/** The last `shown` messages in order. `shown` grows by WINDOW each time the person asks for earlier ones. */
export function lastMessages(all: readonly Message[], shown: number): Windowed {
  const ordered = byOrder(all);
  const n = Math.max(1, shown);
  const rows = ordered.length > n ? ordered.slice(ordered.length - n) : ordered;
  return { rows, hiddenLocal: ordered.length - rows.length };
}

/** Merges an older page into what is already kept, dropping repeats (a message that arrived live and again in the page). */
export function mergePages(newer: readonly Message[], older: readonly Message[]): Message[] {
  const seen = new Set(newer.map((m) => m.messageId));
  return byOrder([...older.filter((m) => !seen.has(m.messageId)), ...newer]);
}

/** The cursor for the next older page: the oldest sequence number held. */
export function beforeCursor(all: readonly Message[]): number | null {
  let min = Number.POSITIVE_INFINITY;
  for (const m of all) if (m.threadSeq < min) min = m.threadSeq;
  return Number.isFinite(min) ? min : null;
}

/* ---------- time ---------- */

export function dayLabel(ts: number, c: Clock): string {
  const diff = dayNumber(c.now, c) - dayNumber(ts, c);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (c.zones) {
    const p = partsIn(ts, c.zones.space);
    return diff < 7 ? (WEEKDAYS[p.dow] ?? "") : `${p.day} ${MONTHS[p.month - 1] ?? ""}`;
  }
  const d = new Date(local(ts, c));
  if (diff < 7) return WEEKDAYS[d.getUTCDay()] ?? "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()] ?? ""}`;
}

export function dayKey(ts: number, c: Clock): string {
  return `d${dayNumber(ts, c)}`;
}

/* ---------- blocks: the work fold, cards and errors ---------- */

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const dataOf = (b: MessageBlock): Record<string, unknown> => (isRec(b.data) ? b.data : {});

/** A step of an agent's work (a tool call, a page opened, a record read). They fold into one line. */
export const isStep = (b: MessageBlock): boolean => b.type === "step";
/** The steps a turn took, as the host records them on its reply: a call and its result for each, or one summary when there were many. They fold into "Worked for 14s", they are not cards. */
export const isToolStep = (b: MessageBlock): boolean =>
  b.type === "tool_call" || b.type === "tool_result" || b.type === "tool_steps";
/** The shared error shape (V1-SPEC 4.18): what, why, next, trace id. */
export const isErrorBlock = (b: MessageBlock): boolean => b.type === "error";
/** Everything else is a native card: terminal, changeset, question, plan, deploy, file, and so on. */
/** Blocks that are data for the page, not a card: the links of a message (drawn inside its text) and the line a fork starts with (drawn as a link). */
// on_behalf, relay and agent_dm say who an agent's message to a teammate speaks for and carry a reply back (lane l-agentdm): they shape the header and the line, never a card of their own
const QUIET_BLOCKS = new Set([
  "refs",
  "fork_origin",
  "on_behalf",
  "relay",
  "agent_dm",
  "poke",
  "poked",
  "hook",
  "discussion_seed",
]);

/** The quiet line a poke leaves in the chat: "Sara poked Docs", with the note after it. The block carries the ids, so the words follow each reader's names. */
export function pokeLine(m: Pick<Message, "blocks">, nameOf: (id: string) => string): string | null {
  const b = m.blocks.find((x) => x.type === "poke");
  const d = b?.data as { by?: unknown; agentId?: unknown; note?: unknown } | null | undefined;
  if (!d || typeof d.by !== "string" || typeof d.agentId !== "string") return null;
  return `${nameOf(d.by)} poked ${nameOf(d.agentId)}${typeof d.note === "string" && d.note !== "" ? `: ${d.note}` : ""}`;
}

/** The line a discussion starts with: "Dex and Nova are talking it over". The message holds the agents' instruction too, which is for them and never drawn under a person's name. */
export function discussionLine(m: Pick<Message, "blocks">, nameOf: (id: string) => string): string | null {
  const b = m.blocks.find((x) => x.type === "discussion_seed");
  const d = b?.data as { agentIds?: unknown } | null | undefined;
  if (!d || !Array.isArray(d.agentIds) || d.agentIds.length === 0) return null;
  const names = d.agentIds.map((id) => nameOf(String(id)).split(" ")[0] ?? "").filter((n) => n !== "");
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]} ${names.length > 1 ? "are" : "is"} talking it over`;
}

/** The quiet line a hook leaves (lane l-hooks): its words, what happened to it, and the hook it is about, so the line can offer Details or Edit. */
export interface HookLine {
  line: string;
  kind: string;
  hookId?: string;
  reason?: string;
  by?: string;
  subject?: string;
  scope?: string;
  tool?: string;
  /** The stop was answered, for everyone in the chat: Allow (this time), Always allow or Deny */ resolved?:
    | "allowed"
    | "always"
    | "denied";
  /** For Always allow: the act and its target in plain words */ resolvedWhat?: string;
  agentId?: string;
  /** Up to two steps a check wrote: a button label and what pressing it says to the assistant */ next?: Array<{
    label: string;
    ask: string;
  }>;
}
export function hookLineOf(m: Pick<Message, "blocks">): HookLine | null {
  const d = m.blocks.find((x) => x.type === "hook")?.data as
    | { line?: unknown; kind?: unknown; hookId?: unknown; reason?: unknown }
    | null
    | undefined;
  if (!d || typeof d.line !== "string" || typeof d.kind !== "string") return null;
  return {
    line: d.line,
    kind: d.kind,
    ...(typeof d.hookId === "string" ? { hookId: d.hookId } : {}),
    ...(typeof d.reason === "string" ? { reason: d.reason } : {}),
    ...(typeof (d as { by?: unknown }).by === "string" ? { by: (d as { by: string }).by } : {}),
    ...(typeof (d as { subject?: unknown }).subject === "string"
      ? { subject: (d as { subject: string }).subject }
      : {}),
    ...(typeof (d as { scope?: unknown }).scope === "string" ? { scope: (d as { scope: string }).scope } : {}),
    ...(typeof (d as { agentId?: unknown }).agentId === "string"
      ? { agentId: (d as { agentId: string }).agentId }
      : {}),
    ...(typeof (d as { tool?: unknown }).tool === "string" ? { tool: (d as { tool: string }).tool } : {}),
    ...(typeof (d as { resolvedWhat?: unknown }).resolvedWhat === "string"
      ? { resolvedWhat: (d as { resolvedWhat: string }).resolvedWhat }
      : {}),
    ...(["allowed", "always", "denied"].includes(String((d as { resolved?: unknown }).resolved))
      ? { resolved: (d as { resolved: "allowed" | "always" | "denied" }).resolved }
      : {}),
    ...nextOf((d as { next?: unknown }).next),
  };
}
/** The steps a check offered, read from the block: at most two, each a short label and a plain sentence; anything else is dropped. */
function nextOf(v: unknown): { next?: Array<{ label: string; ask: string }> } {
  if (!Array.isArray(v)) return {};
  const next = v
    .filter(
      (x): x is { label: string; ask: string } =>
        !!x &&
        typeof (x as { label?: unknown }).label === "string" &&
        typeof (x as { ask?: unknown }).ask === "string" &&
        (x as { label: string }).label.length <= 40 &&
        (x as { ask: string }).ask.length <= 200,
    )
    .slice(0, 2);
  return next.length > 0 ? { next } : {};
}
/** The words of a line as this reader sees them: a line about a person names them as the reader does ("Maya Chen let a hook go by once: ..."), never "Someone". */
export function hookLineText(h: HookLine, nameOf: (id: string) => string): string {
  if (h.by && h.subject && h.kind === "allowed") return `${nameOf(h.by)} let a hook go by once: ${h.subject}`;
  if (h.by && h.subject && h.kind === "asked") return `${nameOf(h.by)} asked an admin about a hook: ${h.subject}`;
  return h.line;
}
/** The words that lead a hook line, in ink: "A hook stopped this:" or the name before "added a hook". The rest follows in the quieter colour. */
export function hookLead(text: string): [string, string] {
  if (text.startsWith("A hook stopped this:"))
    return ["A hook stopped this:", text.slice("A hook stopped this:".length)];
  const m = /^(.+?)( (?:added|set|changed|removed|paused|turned|let|asked) )/.exec(text);
  return m ? [m[1]!, text.slice(m[1]!.length)] : ["", text];
}
/** What a line offers beyond its words. A block shows Details (the hook, in the Hooks tab), Allow this once and Ask an admin; a hook that is still there shows Edit. */
/** The one approval vocabulary: Allow (this time only), Always allow (saves the rule through the hooks layer, for that hook's scope) and Deny (closes the line, the stop stands). A person who cannot decide is offered Ask an admin instead. */
export type HookLineAct = "details" | "edit" | "allow" | "always" | "deny" | "ask";
export function hookLineActs(h: HookLine, canDecide?: boolean): HookLineAct[] {
  if (h.hookId === undefined) return [];
  // an answered stop shows how it was answered and Details; nothing more to decide
  if (h.kind === "blocked" && h.resolved !== undefined) return ["details"];
  // until it is known whether this person may decide, only Details is shown, so the line never changes under the pointer
  if (h.kind === "blocked")
    return canDecide === undefined
      ? ["details"]
      : canDecide
        ? ["details", "allow", "always", "deny"]
        : ["details", "ask"];
  if (h.kind === "failed") return ["details"];
  return h.kind === "added" || h.kind === "changed" ? ["edit"] : [];
}
/** A line's side button: a block shows Details (it names the hook that stopped it), a hook that is still there shows Edit. */
export const hookLineAction = (h: HookLine): { label: string } | null =>
  h.hookId === undefined || h.kind === "removed"
    ? null
    : { label: h.kind === "blocked" || h.kind === "failed" ? "Details" : "Edit" };

/** "Poked by Sara": the quiet line under a reply an agent wrote because a person poked it. */
export function pokedBy(m: Pick<Message, "blocks">, nameOf: (id: string) => string): string | null {
  const d = m.blocks.find((x) => x.type === "poked")?.data as { by?: unknown } | null | undefined;
  return d && typeof d.by === "string" ? `Poked by ${nameOf(d.by)}` : null;
}
/** The line under a message an agent filled in through an automation: which agent, and in whose name it went out. */
export function filledLine(m: Pick<Message, "filledBy" | "author">, meId: string | undefined, nameOf: (id: string) => string): string | null {
  if (m.filledBy === undefined) return null;
  return `Filled in by ${nameOf(m.filledBy)} for ${m.author.id === meId ? "you" : nameOf(m.author.id)}, through an automation`;
}
export const isCard = (b: MessageBlock): boolean =>
  !isStep(b) && !isToolStep(b) && !isErrorBlock(b) && !isTurnStatus(b) && !QUIET_BLOCKS.has(b.type);
export { isSystemLine, isTurnStatus, statusView, withoutAnswered } from "./status.ts";
export type { StatusView } from "./status.ts";

export interface StepLine {
  id: string;
  title: string;
  sub: string;
  state: MessageBlock["state"];
  /** Which tool call of the turn this is (0 for the first), when it is one: the host's own record of it, read when the step is opened. */
  tool?: number;
  /** How the host recorded it ending, from the saved result: undefined when no result was saved. */
  ok?: boolean;
  /** Whole seconds it took, when the host measured it. */
  secs?: number;
}

/** A step's words with no id in them (a file's or a chat's id never shows); nothing left reads "A step". */
const plainStep = (text: string): string => withoutRawIds(text) || "A step";

/** What a step did, in a sentence a person reads when they open it: what it touched (the host's note of it, no ids), then how it ended and how long it took. */
export function stepDid(line: StepLine, tool?: { args?: string; ok?: boolean; durationMs?: number }): string {
  const ok = tool?.ok ?? line.ok;
  const ms = tool?.durationMs ?? (line.secs !== undefined ? line.secs * 1000 : undefined);
  const touched = withoutRawIds(tool?.args ?? line.sub).slice(0, 200);
  const took = ms === undefined ? "" : ms < 1000 ? " in under a second" : ` in ${workTime(Math.round(ms / 1000))}`;
  const end =
    ok === false ? "It did not work" : ok === undefined && line.state === "live" ? "Still running" : `Done${took}`;
  return touched ? `${touched}. ${end}.` : `${end}.`;
}

export function stepLine(b: MessageBlock): StepLine {
  const d = dataOf(b);
  return {
    id: b.id,
    title: plainStep(str(d.title) || b.type.replaceAll("_", " ")),
    sub: str(d.sub),
    state: b.state,
    ...(typeof d.ok === "boolean" ? { ok: d.ok } : {}),
    ...(typeof d.secs === "number" ? { secs: d.secs } : {}),
  };
}

export interface Work {
  steps: StepLine[];
  secs: number;
  live: boolean;
  summary: string;
  now: string;
  /** Quick work: under 30 s and under 5 steps. It stays out of the way until you hover the message. */ short: boolean;
}

/** How long, in words: "14s", "4m", "1h 12m". */
export function workTime(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
}

/** "Worked 14s · 3 steps" once done; "Working, 2 steps so far" while a step is live. */
export function workOf(m: Message): Work | null {
  const tools = m.blocks.filter(isToolStep);
  const steps = [...m.blocks.filter(isStep), ...tools.filter((b) => b.type === "tool_call" || b.type === "tool_steps")];
  if (steps.length === 0) return null;
  // the saved result of each call, by the call's id: how it ended and how long it took
  const ended = new Map<string, { ok?: boolean; secs?: number }>();
  for (const b of tools)
    if (b.type === "tool_result") {
      const d = dataOf(b);
      ended.set(str(d.id), {
        ...(typeof d.ok === "boolean" ? { ok: d.ok } : {}),
        ...(typeof d.secs === "number" ? { secs: d.secs } : {}),
      });
    }
  let calls = 0;
  const lines: StepLine[] = steps.map((b) => {
    if (b.type === "tool_call") {
      const done = ended.get(str(dataOf(b).id));
      return {
        id: b.id,
        title: plainStep(stepLabel(str(dataOf(b).name), str(dataOf(b).detail) || undefined)),
        sub: "",
        state: "done" as const,
        tool: calls++,
        ...(done ?? {}),
      };
    }
    return b.type === "tool_steps"
      ? { id: b.id, title: `${num(dataOf(b).calls)} steps`, sub: "", state: "done" as const }
      : stepLine(b);
  });
  steps.push(...tools.filter((b) => b.type === "tool_result")); // their times count, they are not lines of their own
  const live = lines.some((l) => l.state === "live");
  // the whole turn when the host said how long it took (thinking and writing too), else the time of the steps
  const secs = Math.max(
    steps.reduce((n, b) => n + num(dataOf(b).secs), 0),
    steps.reduce((n, b) => Math.max(n, num(dataOf(b).turnSecs)), 0),
  );
  const n = lines.length;
  const count = `${n} ${n === 1 ? "step" : "steps"}`;
  const summary = live
    ? `Working, ${count} so far`
    : secs > 0
      ? `Worked ${workTime(secs)} · ${count}`
      : // the host measured the whole turn and it took under a second: say that, rather than nothing
        steps.some((b) => typeof dataOf(b).turnSecs === "number")
        ? `Worked under a second · ${count}`
        : `Worked ${count}`;
  const current = [...lines].reverse().find((l) => l.state === "live");
  return { steps: lines, secs, live, summary, now: current ? current.title : "", short: !live && secs < 30 && n < 5 };
}

export interface CardLine {
  id: string;
  type: string;
  v: number;
  title: string;
  sub: string;
  state: MessageBlock["state"];
  data: Record<string, unknown>;
}

/** A card's title reads from the registry's fallback for a known type and from its own title for any other (a newer version of a known type too). */
export function cardLine(b: MessageBlock): CardLine {
  const d = dataOf(b);
  const fromTemplate = isNativeBlockType(b.type) ? applyFallback(BLOCK_FALLBACKS[b.type], b.data) : "";
  return {
    id: b.id,
    type: b.type,
    v: b.v,
    title: str(d.title) || fromTemplate || str(d.caption) || b.type.replaceAll("_", " "),
    sub: str(d.sub),
    state: b.state,
    data: d,
  };
}

export interface QuestionOption {
  id: string;
  label: string;
  /** What choosing it means, one line, shown on the right of its row. */
  detail?: string;
  /** The agent's own pick: its row says "Recommended" in place of the detail. */
  recommended?: boolean;
}

/** The options of a question card: single or multi choice, or free text when there are none. */
export function questionOptions(d: Record<string, unknown>): QuestionOption[] {
  const raw = d.options;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((o, i) =>
      isRec(o)
        ? {
            id: str(o.id) || str(o.key) || String(i),
            label: str(o.label) || str(o.id),
            ...(str(o.detail) ? { detail: str(o.detail) } : {}),
            ...(o.recommended === true ? { recommended: true } : {}),
          }
        : { id: String(o), label: String(o) },
    )
    .filter((o) => o.label !== "");
}

/** The terminal card a question carries (terminal.request): the command, its risk and the host, or null for an ordinary question. */
export function terminalAskOf(
  d: Record<string, unknown>,
): { command: string; risk: "read" | "change" | "danger"; host?: "agent_computer" | "space_server" | "device" } | null {
  const c = d.card;
  if (!isRec(c) || c.kind !== "terminal" || typeof c.command !== "string" || c.command === "") return null;
  const risk = c.risk === "read" || c.risk === "change" || c.risk === "danger" ? c.risk : "change";
  const host = c.host === "agent_computer" || c.host === "space_server" || c.host === "device" ? c.host : undefined;
  return { command: c.command, risk, ...(host ? { host } : {}) };
}

/** The sign-in card a question carries (terminal.ask_signin, computers.browser.ask_signin): where, whose computer, which terminal or site; null for any other question. */
export function signinAskOf(
  d: Record<string, unknown>,
): { surface: "terminal" | "browser"; agentId: string; terminalId?: string; site?: string; signer?: string } | null {
  const c = d.card;
  if (!isRec(c) || c.kind !== "signin") return null;
  const surface = c.surface === "terminal" || c.surface === "browser" ? c.surface : null;
  if (surface === null || typeof c.agentId !== "string" || c.agentId === "") return null;
  return {
    surface,
    agentId: c.agentId,
    ...(typeof c.terminalId === "string" && c.terminalId !== "" ? { terminalId: c.terminalId } : {}),
    ...(typeof c.site === "string" && c.site !== "" ? { site: c.site } : {}),
    // beside the card, not in it: the chat says whose sign-in it is, never the agent
    ...(typeof d.signer === "string" ? { signer: d.signer } : {}),
  };
}

export interface PlanStep {
  id: string;
  text: string;
  done: boolean;
}

export function planSteps(d: Record<string, unknown>): PlanStep[] {
  const raw = d.steps;
  if (!Array.isArray(raw)) return [];
  return raw.map((s, i) =>
    isRec(s)
      ? { id: str(s.id) || String(i), text: str(s.text), done: s.done === true }
      : { id: String(i), text: String(s), done: false },
  );
}

export interface ErrorRow {
  code: string;
  message: string;
  cause: string;
  next: { key: string; label: string }[];
  retryable: boolean;
  traceId: string;
  turnId: string;
  steps: [string, string][];
}

/** The inline error row: what, why, next, Copy trace id, and "What happened?" (steps, durations, machine, model, key used, denials). */
export function errorRow(b: MessageBlock): ErrorRow {
  const d = dataOf(b);
  const next = Array.isArray(d.next)
    ? d.next
        .map((n) =>
          Array.isArray(n)
            ? { key: str(n[0]), label: str(n[1]) }
            : isRec(n)
              ? { key: str(n.key), label: str(n.label) }
              : { key: "", label: "" },
        )
        .filter((n) => n.label !== "")
    : [];
  const steps = Array.isArray(d.steps)
    ? d.steps.filter((s): s is unknown[] => Array.isArray(s)).map((s): [string, string] => [str(s[0]), str(s[1])])
    : [];
  return {
    code: str(d.code),
    message: str(d.message) || "Something went wrong",
    cause: str(d.cause),
    next,
    retryable: d.retryable === true,
    traceId: str(d.traceId) || b.traceId,
    turnId: str(d.turnId),
    steps,
  };
}

/** What the report sheet is told about the error row it was opened from: the message and its trace id, so the report reaches the owner with the trace. */
export function reportLabel(message: string, traceId: string): string {
  return traceId === "" ? message : `${message} (trace ${traceId})`;
}

/* ---------- markdown for a message that is not streaming ---------- */

const mdCache = new Map<string, readonly MdBlock[]>();

/** The blocks of a finished body, parsed once per message text. */
export function bodyBlocks(messageId: string, body: string): readonly MdBlock[] {
  const key = `${messageId}\u0000${body.length}\u0000${body.slice(0, 64)}`;
  const hit = mdCache.get(key);
  if (hit) return hit;
  const md = createIncrementalMarkdown();
  md.append(body);
  md.finish();
  const blocks = md.view().blocks;
  if (mdCache.size > 2000) mdCache.clear();
  mdCache.set(key, blocks);
  return blocks;
}

/* ---------- the timeline ---------- */

/** `face`: the person whose face the row wears (an agent writing to a teammate for its person reads as "<Person> (Agent)"); `forPerson` is that person. */
export type Who = {
  id: string;
  name: string;
  kind: "person" | "agent";
  face?: string;
  forPerson?: string;
  gone?: boolean;
};

/** An agent's message to a teammate for its person (lane l-agentdm): who it speaks for and to whom. Null for any other message. Only the server writes the block. */
export function onBehalfOf(
  m: Pick<Message, "author" | "blocks">,
): { person: string; agentId: string; teammate: string } | null {
  if (m.author.kind !== "agent") return null;
  const b = m.blocks.find((x) => x.type === "on_behalf");
  const d = (b?.data ?? null) as { person?: unknown; agentId?: unknown; teammate?: unknown } | null;
  return d && typeof d.person === "string" && typeof d.teammate === "string"
    ? { person: d.person, agentId: typeof d.agentId === "string" ? d.agentId : m.author.id, teammate: d.teammate }
    : null;
}

/**
 * Where the one "Mute agent messages from <Person> for today" line goes in a chat (lane l-agentdm): under the newest agent message written for its person to the reader, and only until the reader has
 * seen it (`hidden`), muted that person, or written in the chat after it. Null when no line shows.
 */
export function muteOfferFor(
  messages: readonly Pick<Message, "messageId" | "author" | "blocks">[],
  me: string,
  hidden: (messageId: string, person: string) => boolean,
): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.author.kind === "person" && m.author.id === me) return null;
    const ob = onBehalfOf(m);
    if (ob && ob.teammate === me) return hidden(m.messageId, ob.person) ? null : m.messageId;
  }
  return null;
}

/** The header of a row: its author, or for an agent writing for its person, that person marked as their agent and wearing their face. */
export function whoOf(
  m: Pick<Message, "author" | "blocks">,
  ctx: Pick<TimelineCtx, "nameOf" | "kindOf" | "goneOf">,
): Who {
  const ob = onBehalfOf(m);
  // one name for an agent writing for its person (lead, 12 Nov): "Maya’s Assistant", or "Maya Lin (Agent)" for an outside agent; the directory names it
  if (ob)
    return {
      id: m.author.id,
      name: agentForPerson(ob.agentId, ob.person, { nameOf: ctx.nameOf, known: (id) => ctx.kindOf(id) === "agent" }),
      kind: "agent",
      face: ob.person,
      forPerson: ob.person,
    };
  return {
    id: m.author.id,
    name: ctx.nameOf(m.author.id),
    kind: ctx.kindOf(m.author.id),
    ...(ctx.goneOf?.(m.author.id) ? { gone: true } : {}),
  };
}

export interface TimelineCtx {
  meId: string;
  nameOf(id: string): string;
  kindOf(id: string): "person" | "agent";
  goneOf?(id: string): boolean;
  clock: Clock;
  /** More than one person is here, so whose turn each reply ran on is worth saying (hole 7). */
  shared?: boolean;
}

export type Item =
  | { kind: "day"; key: string; label: string }
  | {
      kind: "event";
      key: string;
      message: Message;
      text: string;
      time: string;
      timeTitle?: string;
      /** The check's steps ride on the agent's reply below, not on this line */ stepsBelow?: boolean;
    }
  | { kind: "me"; key: string; message: Message; time: string; timeTitle?: string; newgroup: boolean }
  | {
      kind: "other";
      key: string;
      message: Message;
      who: Who;
      time: string;
      timeTitle?: string;
      newgroup: boolean;
      /** "On Sara's account": set only where more than one person shares the chat. */ paidLine?: string;
      /** The steps a hook check wrote for the stop just above this reply: small buttons inside it */ hookSteps?: {
        key: string;
        agentId: string;
        next: Array<{ label: string; ask: string }>;
      };
    };

/** System and quiet messages are one-line events ("Switched to Codex, picked up from the summary and the last 20 turns"). */
export const isEvent = (m: Message): boolean => m.kind === "system" || m.kind === "quiet";

const paidLine = (person: string, ctx: Pick<TimelineCtx, "meId" | "nameOf">): string => {
  if (person === ctx.meId) return "On your account";
  const name = ctx.nameOf(person).split(" ")[0] ?? "";
  return `On ${/s$/i.test(name) ? `${name}’` : `${name}’s`} account`;
};

/** Day separators, then each message: a line for an event, a bubble for yours, a header-and-body for anyone else. A header shows when the author changes. */
export function timeline(messages: readonly Message[], ctx: TimelineCtx): Item[] {
  const out: Item[] = [];
  let lastDay = "";
  let prev: Message | null = null;
  // a stop that carries steps: the agent's next reply (the first message after the stop that is not an event) is where they sit
  const stepsFor = new Map<
    string,
    { key: string; agentId: string; next: Array<{ label: string; ask: string }>; line: number }
  >();
  messages.forEach((m, i) => {
    const h = isEvent(m) ? hookLineOf(m) : null;
    if (!h || h.kind !== "blocked" || !h.next || !h.agentId) return;
    const reply = messages.slice(i + 1).find((x) => !isEvent(x));
    if (reply && reply.author.kind === "agent" && reply.author.id === h.agentId)
      stepsFor.set(reply.messageId, { key: m.messageId, agentId: h.agentId, next: h.next, line: i });
  });
  const carried = new Set([...stepsFor.values()].map((v) => v.key));
  for (const m of messages) {
    const dk = dayKey(m.createdAt, ctx.clock);
    if (dk !== lastDay) {
      out.push({ kind: "day", key: dk, label: dayLabel(m.createdAt, ctx.clock) });
      lastDay = dk;
      prev = null;
    }
    const time = timeLabel(m.createdAt, ctx.clock);
    const tt = timeTitle(m.createdAt, ctx.clock);
    const titled = tt ? { timeTitle: tt } : {};
    if (isEvent(m)) {
      out.push({
        kind: "event",
        key: m.messageId,
        message: m,
        text: m.body,
        time,
        ...titled,
        ...(carried.has(m.messageId) ? { stepsBelow: true } : {}),
      });
      prev = null;
      continue;
    }
    const newgroup = prev === null || prev.author.id !== m.author.id || prev.author.kind !== m.author.kind;
    if (m.author.id === ctx.meId && m.author.kind === "person")
      out.push({ kind: "me", key: m.messageId, message: m, time, ...titled, newgroup });
    else
      out.push({
        kind: "other",
        key: m.messageId,
        message: m,
        who: whoOf(m, ctx),
        time,
        ...titled,
        newgroup,
        ...(ctx.shared && m.paidBy ? { paidLine: paidLine(m.paidBy, ctx) } : {}),
        ...(stepsFor.has(m.messageId)
          ? {
              hookSteps: {
                key: stepsFor.get(m.messageId)!.key,
                agentId: stepsFor.get(m.messageId)!.agentId,
                next: stepsFor.get(m.messageId)!.next,
              },
            }
          : {}),
      });
    prev = m;
  }
  return out;
}

/* ---------- who works, who leads ---------- */

/** Agents that have a live step, or a message still being written (`writing` holds those message ids): the ones the Stop buttons act on. */
export function workingAgents(messages: readonly Message[], writing: ReadonlySet<string> = new Set()): string[] {
  const ids = new Set<string>();
  // a crew teammate's line stays "live" in the chat that started it for as long as the job exists (nothing closes it): the Crew tab and the result card carry that state, so it is not the lead working
  const liveWork = (b: Message["blocks"][number]): boolean =>
    b.state === "live" && !(b.type === "helper" && (b.data as { crew?: unknown } | null)?.crew === true);
  for (const m of messages)
    if (m.author.kind === "agent" && (writing.has(m.messageId) || m.blocks.some(liveWork))) ids.add(m.author.id);
  return [...ids];
}

export const leadOf = (t: Thread): ThreadAgent | undefined => t.agents.find((a) => a.mode === "lead");

export interface Face {
  agentId: string;
  name: string;
  mode: AgentMode;
  watches: boolean;
  working: boolean;
  model: string;
}

/** The faces in the thread header, lead first, each with its mode mark. */
export function faces(t: Thread, nameOf: (id: string) => string, working: readonly string[]): Face[] {
  const list = t.agents.map((a) => ({
    agentId: a.agentId,
    name: nameOf(a.agentId),
    mode: a.mode,
    watches: a.watches === true,
    working: working.includes(a.agentId),
    model: a.model ?? "",
  }));
  return list.sort((a, b) => (a.mode === b.mode ? 0 : a.mode === "lead" ? -1 : 1));
}

export function modeTitle(f: Face): string {
  return `${f.name}: ${f.mode === "lead" ? "replies to everything" : "replies only when @mentioned"}`;
}

/** Making another agent the lead asks first: one lead per thread, and the old lead keeps listening. */
export function swapNeeded(t: Thread, agentId: string): ThreadAgent | null {
  const lead = leadOf(t);
  return lead && lead.agentId !== agentId ? lead : null;
}

export interface Strip {
  text: string;
  tone: "live" | "quiet";
}

/** The title for the header: the thread's own title, else the agent or person you talk with. */
/** A direct chat: no agents, no channel, and the reader plus exactly one other person. Its person is that other person, the one its title and face name. */
export function directWith(t: Thread, meId: string | undefined): string | null {
  if (meId === undefined || t.kind !== "chat" || t.agents.length > 0) return null;
  const others = t.members.filter((m) => m.kind === "person" && m.id !== meId);
  return others.length === 1 && t.members.some((m) => m.id === meId) ? others[0]!.id : null;
}

/** The other people in a chat (never the viewer): their faces sit in the header of a chat that is not a direct message. */
export function otherPeople(t: Pick<Thread, "members">, meId: string | undefined): string[] {
  return [...new Set(t.members.filter((m) => m.kind === "person" && m.id !== meId).map((m) => m.id))];
}

/** The one name of a chat (lib/chat-name.ts), the same as the list shows: a direct message is the person, any other chat its title, else who is in it. */
export function titleOf(t: Thread, nameOf: (id: string) => string, meId?: string): string {
  return chatName(
    {
      title: t.title,
      kind: t.kind,
      agents: t.agents.map((a) => a.agentId),
      people: [...new Set(t.members.filter((m) => m.kind === "person" && m.id !== meId).map((m) => m.id))],
    },
    nameOf,
  );
}

/** The label of the stop control: one agent working, its name; more than one, Stop all. */
export function stopLabel(working: readonly string[], nameOf: (id: string) => string): string {
  if (working.length === 0) return "";
  return working.length === 1 ? `Stop ${nameOf(working[0] ?? "")}` : "Stop all";
}

/* ---------- sending ---------- */

export interface Candidate {
  id: string;
  name: string;
  kind: "person" | "agent";
}

/** The people and agents @mentioned in the text, by the first word of their name, as the composer line counts them (askagent.ts, which the server's tests read too). */
export { mentionsIn } from "./askagent.ts";

/** The agents that will answer a message, from the same function the engine uses (lib/route.ts), so the line under the field never disagrees. */
export function respondersFor(
  t: Thread,
  mentions: readonly { kind: "person" | "agent"; id: string }[],
  meId: string,
  text?: string,
): string[] {
  return route(
    { agents: t.agents.map((a) => ({ id: a.agentId, mode: a.mode })) },
    { author: { kind: "person", id: meId }, mentions, ...(text === undefined ? {} : { text }) },
  ).responders;
}

export type SendKind = "queue" | "interrupt";

/** A plain send while an agent works queues for its next step; Interrupt sends it now. With nothing running both are an ordinary send. */
export function sendKind(mode: SendKind, working: boolean): SendKind {
  return working ? mode : "queue";
}

export interface Pending {
  /** Idempotency key of the post; also the key of the row until the server's message replaces it. */
  key: string;
  body: string;
  at: number;
  state: "sending" | "failed";
  /** Filled when chat.post answers; the row hides once the live list carries this message. */
  messageId?: string;
  kind: SendKind;
  mentions: { kind: "person" | "agent"; id: string }[];
  /** Whether an agent was working when it was sent: an interrupt only means something then. */
  working: boolean;
  /** Files in the tray when it was sent; stored in Files first, then attached by id. Kept so a retry sends the same files. */
  files?: readonly PendingFile[];
  /** Links picked for [[ ]] or # chips, sent as the message's refs. */
  refs?: readonly PendingRef[];
  /** From a thread: also post these words to the chat the thread hangs in. */
  alsoToChat?: boolean;
}

export interface PendingFile {
  name: string;
  file?: unknown;
  size?: number;
  mime?: string;
  fileId?: string;
}
export interface PendingRef {
  kind: string;
  id: string;
  title: string;
}

/** A file id before the file is stored: the chip shows the name the person picked. */
export const PENDING_FILE = "pending-file:";

export function pendingMessage(p: Pending, meId: string, threadId: string, seq: number): Message {
  return {
    messageId: `pending:${p.key}`,
    threadId,
    threadSeq: seq,
    author: { kind: "person", id: meId },
    kind: "text",
    body: p.body,
    blocks:
      p.refs && p.refs.length > 0
        ? ([
            { id: `pending-refs:${p.key}`, type: "refs", v: 1, state: "done", data: { refs: p.refs } },
          ] as unknown as Message["blocks"])
        : [],
    depth: 0,
    attachments: (p.files ?? []).map((f) => `${PENDING_FILE}${f.name}`),
    reactions: [],
    pinned: false,
    createdAt: p.at,
  };
}

/**
 * The rows for replies that are being written (or just finished and not yet saved). Each is a normal agent message with no words of its own: the words come from its stream. Once the host has said
 * which message the turn became, the row takes that id, so when the saved message arrives it lands on the same key and nothing remounts. A turn whose message is already in the list shows no row.
 */
export function ghostMessages(
  turns: readonly {
    turnId: string;
    agentId: string;
    messageId?: string | null | undefined;
    startedAt: number;
    triggerId?: string | undefined;
  }[],
  have: readonly Message[],
  threadId: string,
): Message[] {
  const ids = new Set(have.map((m) => m.messageId));
  const last = have.reduce((n, m) => Math.max(n, m.threadSeq), 0);
  const out: Message[] = [];
  for (const t of turns) {
    const id = t.messageId ?? `turn:${t.turnId}`;
    if (ids.has(id)) continue;
    // The reply being written sits after the message that started it and before those sent while it writes (they are queued behind it). The host names the message that started the turn.
    const trigger = t.triggerId === undefined ? undefined : have.find((m) => m.messageId === t.triggerId);
    const seq = trigger !== undefined ? trigger.threadSeq + 0.5 + out.length / 100 : last + 1 + out.length;
    out.push({
      messageId: id,
      threadId,
      threadSeq: seq,
      author: { kind: "agent", id: t.agentId },
      kind: "agent",
      body: "",
      blocks: [],
      depth: 0,
      attachments: [],
      reactions: [],
      pinned: false,
      createdAt: t.startedAt,
    } as Message);
  }
  return out;
}

/** Pending rows to show: those the live list does not carry yet. */
export function stillPending(pending: readonly Pending[], live: readonly Message[]): Pending[] {
  const have = new Set(live.map((m) => m.messageId));
  return pending.filter((p) => p.messageId === undefined || !have.has(p.messageId));
}

/** Queued messages: yours that came after the newest agent step and wait for the agent's next turn. */
export function queuedCount(messages: readonly Message[], meId: string, working: boolean): number {
  if (!working) return 0;
  let n = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m) break;
    if (m.author.kind === "person" && m.author.id === meId) n++;
    else if (m.author.kind === "agent") break;
  }
  return n;
}

/** The ids of the messages queued behind a running agent, oldest first (the same run as queuedCount counts). */
export function queuedIds(messages: readonly Message[], meId: string, working: boolean): string[] {
  if (!working) return [];
  const ids: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m) break;
    if (m.author.kind === "person" && m.author.id === meId) ids.unshift(m.messageId);
    else if (m.author.kind === "agent") break;
  }
  return ids;
}

/** The post for a send: mentions, a retry-safe key, the composer's folder and links. */
export function postInput(
  threadId: string,
  body: string,
  mentions: readonly { kind: "person" | "agent"; id: string }[],
  key: string,
  replyTo?: string,
): CapMap["chat.post"]["in"] {
  return {
    threadId,
    body,
    idempotencyKey: key,
    ...(mentions.length > 0 ? { mentions: mentions.map((x) => ({ kind: x.kind, id: x.id })) } : {}),
    ...(replyTo ? { replyTo } : {}),
  };
}

/** The line under the header while a send waits for the agent's next step. */
export function queueNote(n: number, leadName: string, steers = false, ownTurn = true): string {
  if (n <= 0) return "";
  if (!ownTurn) return "After this: it goes in when this turn ends";
  if (steers) return "At the next step";
  return `${n} ${n === 1 ? "message" : "messages"} queued for ${leadName || "the agent"}'s next step`;
}

/* ---------- the composer line ---------- */

/** What the composer says when nothing is typed: the lead, or that nobody will answer. */
export function whoLine(t: Thread, nameOf: (id: string) => string): string {
  const lead = leadOf(t);
  return lead ? `${nameOf(lead.agentId)} will reply` : "No agent will reply. @mention one";
}

export function placeholderFor(t: Thread, nameOf: (id: string) => string, working = false, steers = false): string {
  const lead = leadOf(t);
  if (lead && working && steers) return `Steer ${nameOf(lead.agentId)}…`;
  if (lead && working) return `Queue a message for when ${nameOf(lead.agentId)} finishes…`;
  if (lead) return `Message ${nameOf(lead.agentId)}…`;
  return t.kind === "channel" ? `Message ${titleOf(t, nameOf)}…` : "Message…";
}

/** The model as people say it: "opus" is Opus. Unknown ids print as they are, capitalised. */
export function modelLabel(model: string): string {
  if (model === "") return "Model";
  return model.charAt(0).toUpperCase() + model.slice(1);
}

/** Find in chat: ids of the messages whose text contains the query, oldest first. Case and accents are ignored. */
export function findMatches(messages: readonly Message[], query: string): string[] {
  const q = fold(query.trim());
  if (q === "") return [];
  return collect(
    messages.filter((m) => !isEvent(m) && fold(m.body).includes(q)),
    (m) => m.messageId,
  );
}

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** "2 of 5" while stepping through matches, "No matches" when there are none. */
export function matchLine(n: number, at: number, query: string): string {
  if (query.trim() === "") return "";
  return n === 0 ? "No matches" : `${at + 1} of ${n}`;
}

/** A thread that has closed takes no messages until it is reopened. */
export const isClosed = (t: Thread): boolean => t.closedAt !== undefined;

/** An agent's work thread shows a quiet line saying whose it is. */
export function threadKindNote(t: Thread, nameOf: (id: string) => string): string {
  if (t.kind === "helper") return "Helper chat";
  if (t.kind === "ask") return "Ask pane";
  // a thread opens on the message it hangs off, drawn as a plain message row (ThreadParent): no "started by" line over it
  void nameOf;
  return "";
}

/* ---------- the chat-open budget ---------- */

/** The budget: the last 50 messages of a resumed chat, rendered and laid out, in milliseconds (V1-SPEC speed budgets, chat_open). */
export const CHAT_OPEN_BUDGET_MS = 100;
/** Runs that count: one warm-up run is discarded before them (ruling 43). */
export const OPEN_RUNS = 5;

export interface OpenResult {
  runs: number[];
  median: number;
  worst: number;
  budget: number;
  ok: boolean;
  messages: number;
}

/** Median of the counted runs, the worst run, and whether the median is inside the budget with exactly the last 50 messages on the page. */
export function summarizeOpen(runs: readonly number[], messages: number, budget = CHAT_OPEN_BUDGET_MS): OpenResult {
  const sorted = [...runs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
  const worst = sorted[sorted.length - 1] ?? Number.POSITIVE_INFINITY;
  return {
    runs: [...runs],
    median,
    worst,
    budget,
    ok: messages === WINDOW && sorted.length >= OPEN_RUNS && median < budget,
    messages,
  };
}

/** What the probe line says: ok, over the budget, or not the last 50 rows (a wrong count is never reported as a slow open). */
export function openVerdict(r: OpenResult): string {
  if (r.messages !== WINDOW) return `WRONG ROW COUNT (${r.messages} of ${WINDOW})`;
  if (r.runs.length < OPEN_RUNS) return `TOO FEW RUNS (${r.runs.length} of ${OPEN_RUNS})`;
  return r.median < r.budget ? "ok" : "OVER BUDGET";
}

/** Builds a list from a list. Written as a function (not `.map`) so a list of JSX is plainly the composition of its parts. */
/** The server says this send's key was used before (with other input, such as a changed screen): the message is already in the thread, so the "Not sent" bubble is not true and goes. */
export function keyAlreadyUsed(e: unknown): boolean {
  const d = (e as { details?: { reason?: unknown; cap?: unknown } } | null)?.details;
  // only the post's own key says the message is in the thread: a file's create (an upload that ran again with a new blob) shares the send's key prefix and says nothing about the post
  return d?.reason === "idempotency_conflict" && d.cap === "chat.post";
}

/** What a failed try does to the pending list: the message is already in the thread (the post's own key was used) and its bubble goes; any other failure leaves the bubble as "Not sent." for Retry. */
export function afterFailure(list: readonly Pending[], key: string, e: unknown): Pending[] {
  if (keyAlreadyUsed(e)) return list.filter((x) => x.key !== key);
  return list.map((x) => (x.key === key ? { ...x, state: "failed" as const } : x));
}

/** The files of a send after their upload: each one that had no stored file gets the id the upload made, in order, so a retry attaches them again instead of uploading again. */
export function withUploaded(
  files: readonly PendingFile[] | undefined,
  ids: readonly string[],
): PendingFile[] | undefined {
  if (!files) return files as undefined;
  let i = 0;
  return files.map((f) => (f.fileId === undefined && i < ids.length ? { ...f, fileId: ids[i++]! } : f));
}

export function collect<T, U>(list: readonly T[], fn: (item: T, index: number) => U): U[] {
  const out: U[] = [];
  for (const [i, x] of list.entries()) out.push(fn(x, i));
  return out;
}

/** May the @ menu offer this agent? Everyone sees every agent offered to them; a guest only the agents this chat allows (the ones in it). */
export function mentionable(
  item: string | { t: string; ref?: string | undefined },
  guest: boolean,
  inThread: ReadonlyMap<string, unknown>,
): boolean {
  return !guest || (typeof item !== "string" && item.ref !== undefined && inThread.has(item.ref));
}

/** A face or name pressed in the chat: a helper's thread opens as the helper chat; anyone else goes to the host, which opens a person's profile or an agent's page. */
export function faceDoor(helperThreadIds: readonly string[], id: string): "helper" | "principal" {
  return helperThreadIds.includes(id) ? "helper" : "principal";
}

/** The words for a send that did not go and a turn that stopped: one wording for the same act. */
export const NOT_SENT = "Not sent";
export const TRY_AGAIN = "Try again";

/** The quiet line above the composer: "Mia is typing…" for people, "Helper is working…" for agents, both when both are true. Empty when nobody is. */
export function presenceLine(typing: readonly string[], working: readonly string[]): string {
  const list = (names: readonly string[]): string =>
    names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const first = (n: string): string => n;
  const parts: string[] = [];
  const t = typing.map(first);
  const w = working.map(first);
  if (t.length > 0) parts.push(`${list(t)} ${t.length === 1 ? "is" : "are"} typing`);
  if (w.length > 0) parts.push(`${list(w)} ${w.length === 1 ? "is" : "are"} working`);
  return parts.length === 0 ? "" : `${parts.join(", ")}\u2026`;
}

/** The decision a thread reached (G55): the words of the newest "Noted: decision" line posted in it (chat.noted writes it as a quiet card), or null while there is none. */
export function decisionOf(messages: readonly Message[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const b of messages[i]!.blocks) {
      if (b.type !== "link_card") continue;
      const d = dataOf(b);
      if (/^Noted: decision/.test(str(d.lead)) && str(d.title) !== "") return withoutRawIds(str(d.title)) || null;
    }
  }
  return null;
}

/** The line the agent is sent when a sign-in card is answered ("Answered: Done, I signed in (done)"): for the agent, not for people, since the card already says who signed in. A test holds these words to lib/signin-card.ts. */
export const SIGNIN_ANSWER_LINE = /^Answered: (Done, I signed in \(done\)|I can't sign in \(cannot\))$/;
export const isSigninAnswerLine = (m: { body: string; author: { kind: string } }): boolean =>
  m.author.kind !== "agent" && SIGNIN_ANSWER_LINE.test(m.body);
