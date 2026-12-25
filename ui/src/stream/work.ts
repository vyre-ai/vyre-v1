// The steps a turn took, as the host records them on its reply, and how they fold into "Worked 14s". Pure, with no renderer, so both chats say the same.
import { stepLabel } from "./step-words.ts";
import { withoutRawIds } from "../../../lib/id-shapes.ts";

/** The little of a saved message this reads, so both chats can hand theirs over. */
export interface MessageBlock {
  id: string;
  type: string;
  state?: "live" | "done" | "error" | "failed" | "pending" | (string & {});
  data?: unknown;
}
export interface Message {
  blocks: readonly MessageBlock[];
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const dataOf = (b: MessageBlock): Record<string, unknown> => (isRec(b.data) ? b.data : {});

/** A step of an agent's work (a tool call, a page opened, a record read). They fold into one line. */
export const isStep = (b: Pick<MessageBlock, "type">): boolean => b.type === "step";

/** The steps a turn took, as the host records them on its reply: a call and its result for each, or one summary when there were many. They fold into "Worked for 14s", they are not cards. */
export const isToolStep = (b: Pick<MessageBlock, "type">): boolean =>
  b.type === "tool_call" || b.type === "tool_result" || b.type === "tool_steps";

export interface StepLine {
  id: string;
  title: string;
  sub: string;
  state: NonNullable<MessageBlock["state"]>;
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
    state: b.state ?? "done",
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
