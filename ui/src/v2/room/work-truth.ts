// What the log says about the work beside a chat (engine.work.view): the rows, the numbers and the one sentence that says whether it is done.
// Nothing here reads a live turn or a timer: the same answer draws the same picture after a reload.
import { contextMapFrom } from "./context-mountain.ts";
import type { Figures } from "./instruments.ts";
import type { RowState, WaitsFor, WorkRow } from "./rows.ts";

export type TruthState = RowState;
export interface TruthRow {
  kind: "agent" | "teammate" | "helper" | "command";
  id: string;
  agentId?: string;
  name: string;
  state: TruthState;
  step?: string;
  count?: { done: number; total: number };
  startedAt: number;
  endedAt?: number;
  /** what an agent that needs a person waits for */
  waitsFor?: WaitsFor;
  /** the answer it is on: ms worked, and what that used (tokensIn holds cachedIn) */
  answer?: TruthAnswer;
}
export interface TruthAnswer {
  workedMs: number;
  tokensIn?: number;
  tokensOut?: number;
  cachedIn?: number;
  costMicros?: number;
}
export interface TruthMissing {
  kind: "question" | "asked" | "step" | "working" | "waiting" | "failed" | "stopped" | "unknown";
  rowId?: string;
  agentId?: string;
  text?: string;
}
export interface TruthPlan {
  agentId: string;
  steps: { text: string; state: "open" | "done" | "waiting" }[];
}
export interface WorkTruth {
  at: number;
  now: boolean;
  startedAt?: number;
  done: boolean;
  missing: TruthMissing[];
  rows: TruthRow[];
  moreRows?: number;
  top?: { agentId: string; name: string; state: TruthState; step?: string };
  plan: TruthPlan[];
  numbers?: Figures;
}

const STATES: readonly string[] = ["working", "waiting", "needs_you", "done", "failed", "stopped"];
const KINDS: readonly string[] = ["agent", "teammate", "helper", "command"];
const MISSING: readonly string[] = ["question", "asked", "step", "working", "waiting", "failed", "stopped", "unknown"];
const o = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const s = (x: unknown): string => (typeof x === "string" ? x : "");
const n = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);

const nums = (x: unknown): number[] | undefined => (Array.isArray(x) ? (x as unknown[]).filter((v): v is number => typeof v === "number" && Number.isFinite(v)) : undefined);
const lim = (x: unknown): { pct: number; resetsAt?: number } | undefined => {
  const l = o(x);
  const pct = n(l["pct"]);
  const resetsAt = n(l["resetsAt"]);
  return pct === undefined ? undefined : { pct, ...(resetsAt !== undefined ? { resetsAt } : {}) };
};

/** The measured numbers, read field by field; one that is not the shape the room knows is left out whole. */
function figuresFrom(raw: unknown): Figures | undefined {
  const f = o(raw);
  if (!Array.isArray(f["agents"]) || !Array.isArray(f["accounts"]) || !Array.isArray(f["computers"])) return undefined;
  const agents: Figures["agents"] = (f["agents"] as unknown[]).flatMap((x) => {
    const a = o(x);
    const agentId = s(a["agentId"]);
    if (!agentId) return [];
    const speed = n(a["speed"]);
    const firstWordMs = n(a["firstWordMs"]);
    const model = s(a["model"]);
    const c = o(a["context"]);
    const used = n(c["used"]);
    const window = n(c["window"]);
    const trail = nums(a["contextTrail"]);
    const shape = contextMapFrom(a["contextMap"]);
    return [{ agentId, ...(speed !== undefined ? { speed } : {}), ...(used !== undefined && window !== undefined ? { context: { used, window, ...(c["approximate"] === true ? { approximate: true } : {}) } } : {}), ...(model ? { model } : {}), ...(firstWordMs !== undefined ? { firstWordMs } : {}), ...(trail ? { contextTrail: trail } : {}), ...(shape ? { contextMap: shape } : {}) }];
  });
  const accounts: Figures["accounts"] = (f["accounts"] as unknown[]).flatMap((x) => {
    const a = o(x);
    const name = s(a["name"]);
    const provider = s(a["provider"]);
    if (!name && !provider) return [];
    const ids = Array.isArray(a["agentIds"]) ? (a["agentIds"] as unknown[]).filter((v): v is string => typeof v === "string") : [];
    const session = lim(a["session"]);
    const week = lim(a["week"]);
    const costMicros = n(a["costMicros"]);
    return [{ name, provider, agentIds: ids, ...(session ? { session } : {}), ...(week ? { week } : {}), ...(costMicros !== undefined ? { costMicros } : {}) }];
  });
  const othersBusy = Array.isArray(f["othersBusy"]) ? (f["othersBusy"] as unknown[]).filter((v): v is string => typeof v === "string") : [];
  const computers: Figures["computers"] = (f["computers"] as unknown[]).flatMap((x) => {
    const c = o(x);
    const machineId = s(c["machineId"]);
    const cpuPct = n(c["cpuPct"]);
    const memUsedBytes = n(c["memUsedBytes"]);
    const memBytes = n(c["memBytes"]);
    if (!machineId || cpuPct === undefined || memUsedBytes === undefined || memBytes === undefined) return [];
    const diskPct = n(c["diskPct"]);
    const trail = nums(c["cpuTrail"]);
    return [{ machineId, name: s(c["name"]), cpuPct, memUsedBytes, memBytes, ...(diskPct !== undefined ? { diskPct } : {}), ...(trail ? { cpuTrail: trail } : {}) }];
  });
  const speeds = nums(f["speeds"]);
  return { agents, ...(speeds ? { speeds } : {}), accounts, othersBusy, computers };
}

const WAITS: readonly string[] = ["signin", "answer", "approval"];
function waitsFrom(raw: unknown): WaitsFor | undefined {
  const w = o(raw);
  const kind = s(w["kind"]);
  return WAITS.includes(kind) ? { kind: kind as WaitsFor["kind"], ...(s(w["site"]) ? { site: s(w["site"]) } : {}) } : undefined;
}

function answerFrom(raw: unknown): TruthAnswer | undefined {
  const a = o(raw);
  const workedMs = n(a["workedMs"]);
  if (workedMs === undefined) return undefined;
  const got = { tokensIn: n(a["tokensIn"]), tokensOut: n(a["tokensOut"]), cachedIn: n(a["cachedIn"]), costMicros: n(a["costMicros"]) };
  return { workedMs, ...(Object.fromEntries(Object.entries(got).filter(([, v]) => v !== undefined)) as Partial<Record<keyof typeof got, number>>) };
}

/** Reads what the server answered, and nothing at all when it is not the shape the room knows. */
export function truthOf(raw: unknown): WorkTruth | null {
  const w = o(raw);
  if (typeof w["done"] !== "boolean" || !Array.isArray(w["rows"]) || !Array.isArray(w["missing"])) return null;
  const rawRows = w["rows"] as unknown[];
  // a row the room can not read makes the whole answer unusable: no row is silently left out
  const shaped = rawRows.every((x) => {
    const r = o(x);
    return KINDS.includes(s(r["kind"])) && STATES.includes(s(r["state"])) && !!s(r["id"]) && n(r["startedAt"]) !== undefined;
  });
  if (!shaped) return null;
  const rows: TruthRow[] = rawRows.map((x) => {
    const r = o(x);
    const kind = s(r["kind"]);
    const state = s(r["state"]);
    const count = o(r["count"]);
    const done = n(count["done"]);
    const total = n(count["total"]);
    const endedAt = n(r["endedAt"]);
    const waitsFor = waitsFrom(r["waitsFor"]);
    const answer = answerFrom(r["answer"]);
    return {
      kind: kind as TruthRow["kind"],
      id: s(r["id"]),
      ...(s(r["agentId"]) ? { agentId: s(r["agentId"]) } : {}),
      name: s(r["name"]),
      state: state as TruthState,
      ...(s(r["step"]) ? { step: s(r["step"]) } : {}),
      ...(done !== undefined && total !== undefined ? { count: { done, total } } : {}),
      startedAt: n(r["startedAt"]) ?? 0,
      ...(endedAt !== undefined ? { endedAt } : {}),
      ...(waitsFor ? { waitsFor } : {}),
      ...(answer ? { answer } : {}),
    };
  });
  const missing: TruthMissing[] = (w["missing"] as unknown[]).flatMap((x) => {
    const m = o(x);
    const kind = s(m["kind"]);
    if (!MISSING.includes(kind)) return [];
    return [
      {
        kind: kind as TruthMissing["kind"],
        ...(s(m["rowId"]) ? { rowId: s(m["rowId"]) } : {}),
        ...(s(m["agentId"]) ? { agentId: s(m["agentId"]) } : {}),
        ...(s(m["text"]) ? { text: s(m["text"]) } : {}),
      },
    ];
  });
  const plan: TruthPlan[] = Array.isArray(w["plan"])
    ? (w["plan"] as unknown[]).flatMap((x) => {
        const p = o(x);
        const agentId = s(p["agentId"]);
        if (!agentId || !Array.isArray(p["steps"])) return [];
        const steps = (p["steps"] as unknown[]).flatMap((y) => {
          const st = o(y);
          const state = s(st["state"]);
          return (state === "open" || state === "done" || state === "waiting") && s(st["text"]) ? [{ text: s(st["text"]), state: state as "open" | "done" | "waiting" }] : [];
        });
        return [{ agentId, steps }];
      })
    : [];
  const numbers = figuresFrom(w["numbers"]);
  const top = o(w["top"]);
  const startedAt = n(w["startedAt"]);
  const moreRows = n(w["moreRows"]);
  const topState = s(top["state"]);
  return {
    at: n(w["at"]) ?? 0,
    now: w["now"] !== false,
    ...(startedAt !== undefined ? { startedAt } : {}),
    done: w["done"],
    missing,
    rows,
    ...(moreRows !== undefined ? { moreRows } : {}),
    ...(s(top["agentId"]) && STATES.includes(topState) ? { top: { agentId: s(top["agentId"]), name: s(top["name"]), state: topState as TruthState, ...(s(top["step"]) ? { step: s(top["step"]) } : {}) } } : {}),
    plan,
    ...(numbers ? { numbers } : {}),
  };
}

/** The rows of the work as the room draws them. A helper keeps its own face and the name "Helper"; its job is its title. */
export function rowsOfTruth(w: WorkTruth, chatOf: (id: string) => string | undefined = () => undefined, colourOf: (agentId: string) => string | undefined = () => undefined): WorkRow[] {
  return w.rows.map((r): WorkRow => {
    const a = r.answer;
    const base: WorkRow = {
      id: r.id,
      kind: r.kind,
      agentId: r.agentId ?? "",
      name: r.name,
      title: r.name,
      state: r.state,
      // while it works the clock runs on from what it has worked, so no wait is ever in it
      startedAt: a && r.state === "working" ? w.at - a.workedMs : r.startedAt,
      ...(r.endedAt !== undefined ? { endedAt: r.endedAt } : {}),
      ...(r.count ? { count: r.count } : {}),
      ...(r.waitsFor ? { waitsFor: r.waitsFor } : {}),
      ...(a ? { worked: a.workedMs } : {}),
      ...(a?.tokensOut ? { tokens: a.tokensOut } : {}),
      ...(a?.tokensIn !== undefined ? { use: { read: a.tokensIn, ...(a.cachedIn !== undefined ? { cached: a.cachedIn } : {}), ...(a.costMicros !== undefined ? { costMicros: a.costMicros } : {}) } } : {}),
    };
    if (r.kind === "command") {
      base.title = r.name;
      base.name = r.name;
      if (r.state === "working" && !r.step) base.doing = "Running in the background";
      else if (r.step) base.doing = r.step;
      return base;
    }
    if (r.kind === "helper") {
      // called by the job it was given; "Helper" only when nothing says what that was
      const unnamed = /^Helper( \d+)?$/.test(r.name);
      base.name = unnamed ? "Helper" : r.name;
      base.title = r.name;
      if (r.step) base.doing = r.step;
      const chat = chatOf(r.id);
      if (chat) base.threadId = chat;
      return base;
    }
    if (r.kind === "teammate") {
      base.mate = true;
      if (r.step) base.doing = r.step;
      const chat = chatOf(r.id);
      if (chat) base.threadId = chat;
      return base;
    }
    const colour = colourOf(r.agentId ?? r.id);
    if (colour) base.colour = colour;
    if (r.step) base.doing = r.step;
    const chat = chatOf(r.id);
    if (chat) base.threadId = chat;
    return base;
  });
}

const item = (m: TruthMissing): string => {
  const who = m.text ?? "";
  switch (m.kind) {
    case "question":
      return who ? `a question is still open: ${who}` : "a question is still open";
    case "asked":
      return who ? `waiting for an answer: ${who}` : "something waits for an answer";
    case "step":
      return who ? `a step is not finished: ${who}` : "a step is not finished";
    case "working":
      return who ? `${who} is still working` : "work is still going on";
    case "waiting":
      return who ? `${who} is still waiting` : "something is still waiting";
    case "failed":
      return who ? `${who} failed` : "a part failed";
    case "stopped":
      return who ? `${who} was stopped` : "a part was stopped";
    case "unknown":
      return who ? `some of the work could not be read (${who})` : "some of the work could not be read";
  }
};

/** What is still open, in one sentence, each thing once. */
export function missingSentence(missing: readonly TruthMissing[]): string {
  const said = [...new Set(missing.map(item))];
  const shown = said.slice(0, 4);
  const rest = said.length - shown.length;
  return shown.join("; ") + (rest > 0 ? `; and ${rest} more` : "");
}

export const DONE_WORD = "All done";

/** What really ended, by name: the steps of a plan that are ticked off, else the helpers, teammates and commands that finished. An agent's own reply is not work: a plan it wrote is not done. */
function ended(w: WorkTruth): string[] {
  const steps = w.plan.flatMap((p) => p.steps.filter((x) => x.state === "done").map((x) => x.text));
  const rows = w.rows.filter((r) => r.kind !== "agent" && r.state === "done").map((r) => r.name);
  return [...new Set(steps.length ? steps : rows)].map((t) => t.replace(/[.!?]+$/, "")).filter(Boolean);
}
const NAMED = 2;

/** The one line the room says when the work is over: "All done" and what it was, only when the log agrees and something real ended; otherwise what is missing. */
export function doneLine(w: WorkTruth | null | undefined, away = false): string | null {
  if (!w || away) return null;
  if (w.done) {
    const names = ended(w);
    if (!names.length) return null;
    const shown = names.slice(0, NAMED);
    const more = names.length - shown.length;
    const list = more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
    return `${DONE_WORD}: ${list}.`;
  }
  const said = missingSentence(w.missing).replace(/[.!?]+$/, "");
  if (!said) return w.rows.length > 0 ? "Not done." : null;
  return `Not done: ${said}.`;
}

/** A row that still says it is working. While it does, the work is not over and no "Done" is said. */
export const hasWorking = (w: WorkTruth): boolean => w.rows.some((r) => r.state === "working");

/** A row that is still at it or still waits: the chat asks again for the work at every tick while one stands. */
export const hasOpenWork = (w: WorkTruth): boolean => w.rows.some((r) => r.state === "working" || r.state === "waiting" || r.state === "needs_you");

/** Rows the reader can stop or open in a way the server would allow: while unreachable nothing here is known to be running. */
export const AWAY_WORD = "Can't reach the server. Nothing here is known to be running.";
