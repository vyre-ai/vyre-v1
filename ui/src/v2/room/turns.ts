// The turns being written in a thread, from the frames of the `session.turns` stream, and what the room shows of the one being written.
import { stepLabel } from "../../stream/step-words.ts";
import { plainSaid } from "../../../../lib/tool-said.ts";
import type { FlowItem, LiveNow } from "./queries.ts";
import { foldSame, isHelperLine, joined } from "./same-steps.ts";

export interface TurnNow {
  by: string;
  text: string;
  /** `say` is the server's plain sentence, shown as it is; `name` and `detail` are what there is without it */
  steps: { name: string; state: "live" | "done" | "failed" | "waiting" | "stopped"; detail?: string; say?: string; more?: string; at?: number; id?: string; ms?: number; /** a command that can go on without its agent */ cmd?: true; /** set on a helper's row */ by?: unknown }[];
  thought?: string;
  /** all of the thinking, paragraph by paragraph */
  thoughts?: readonly { at: number; text: string }[];
  /** when it started, on this device's clock */
  began?: number;
}

/** One frame: start, text (everything so far), step, end. Returns "ended" when a turn has finished (the saved message is then read), "changed" when the turns changed, "ignored" otherwise. */
export function applyTurn(turns: Map<string, TurnNow>, f: unknown): "ended" | "changed" | "ignored" {
  if (!f || typeof f !== "object") return "ignored";
  const m = f as { type?: string; turnId?: string; agentId?: string; text?: string; steps?: TurnNow["steps"]; thoughts?: TurnNow["thoughts"]; began?: number };
  const id = String(m.turnId ?? "");
  if (!id) return "ignored";
  if (m.type === "start") turns.set(id, { by: String(m.agentId ?? ""), text: "", steps: [], ...(typeof m.began === "number" ? { began: m.began } : {}) });
  else if (m.type === "began") {
    const t = turns.get(id);
    if (t && typeof m.began === "number") t.began = m.began;
  }
  else if (m.type === "text") turns.set(id, { steps: [], ...turns.get(id), by: turns.get(id)?.by ?? String(m.agentId ?? ""), text: String(m.text ?? "") });
  else if (m.type === "thinking") {
    const t = turns.get(id);
    if (t) {
      t.thought = String(m.text ?? "");
      if (m.thoughts) t.thoughts = m.thoughts;
    }
  }
  else if (m.type === "step") {
    const t = turns.get(id);
    if (t) t.steps = m.steps ?? [];
  } else if (m.type === "end") {
    turns.delete(id);
    return "ended";
  } else return "ignored";
  return "changed";
}

/** The step it is on in normal words; several at once are counted. "" when none is running. */
function doing(steps: TurnNow["steps"]): string {
  const on = steps.filter((s) => s.state === "live");
  const last = on[on.length - 1];
  if (!last) return "";
  return on.length > 1 ? `Working on ${on.length} things` : sentence(last);
}

const sentence = (s: TurnNow["steps"][number]): string => plainSaid(s.say || stepLabel(s.name, s.detail));

/** Something a person wrote while the turn ran. */
export interface Said { id?: string; who: string; text: string; at: number }

/** Each thing a person wrote goes before the first step that began after it. */
function withSaid(steps: NonNullable<LiveNow["steps"]>, began: readonly (number | undefined)[], said: readonly Said[]): NonNullable<LiveNow["steps"]> {
  const first = began[0];
  if (first === undefined) return steps;
  const out: NonNullable<LiveNow["steps"]> = [];
  const waiting = said.filter((w) => w.at >= first).sort((a, b) => a.at - b.at);
  const put = (until: number): void => {
    while (waiting[0] && waiting[0].at < until) {
      const w = waiting.shift() as Said;
      out.push({ label: `${w.who}: ${w.text}`, state: "done", you: true });
    }
  };
  steps.forEach((s, i) => {
    put(began[i] ?? 0);
    out.push(s);
  });
  put(Infinity);
  return out;
}

/** When the turn first did something, on the server's clock, the one messages are dated by. */
const firstAt = (t: TurnNow): number | undefined => {
  const all = [...t.steps.map((s) => s.at), ...(t.thoughts ?? []).map((x) => x.at)].filter((x) => x !== undefined);
  return all.length ? Math.min(...all) : undefined;
};

/** Everything of the turn as one list, in the order it happened. A step that has no time stays behind the one before it. */
function flowOf(t: TurnNow, said: readonly Said[]): FlowItem[] {
  let last = 0;
  const helpers = new Set<string>();
  const steps = t.steps.map((s, i) => {
    if (s.by) helpers.add(s.id ?? `s${i}`);
    last = s.at ?? last;
    const item: FlowItem = { k: "step", id: s.id ?? `s${i}`, label: sentence(s), state: s.state, ...(s.at !== undefined ? { at: s.at } : {}), ...(s.ms !== undefined ? { ms: s.ms } : {}), ...(s.more ? { more: s.more } : {}), ...(s.cmd ? { cmd: true } : {}) };
    return { at: last, item };
  });
  const thoughts = (t.thoughts ?? []).flatMap((x) => (x.text.trim() ? [{ at: x.at, item: { k: "thought", id: `t${x.at}`, at: x.at, text: x.text.trim() } satisfies FlowItem }] : []));
  const people = said.map((w) => ({ at: w.at, item: { k: "you", id: w.id ?? `y${w.at}`, at: w.at, who: w.who, text: w.text } satisfies FlowItem }));
    const flow: FlowItem[] = [...thoughts, ...steps, ...people].sort((a, b) => a.at - b.at).map((x) => x.item);
  const say = (e: FlowItem): string | null => (e.k === "step" && e.state === "done" && !e.cmd && !helpers.has(e.id) && !isHelperLine(e.label) ? e.label : null);
  return foldSame(flow, say, (run, label) => {
    const all = run as readonly Extract<FlowItem, { k: "step" }>[];
    const times = all.flatMap((e) => (e.ms !== undefined ? [e.ms] : []));
    const more = joined(all.map((e) => e.more));
    return { ...(all[0] as (typeof all)[number]), label, ...(times.length ? { ms: times.reduce((a, b) => a + b, 0) } : {}), ...(more ? { more } : {}) };
  });
}

export function liveNow(t: TurnNow, nameOf: (id: string) => string, said: readonly Said[] = []): LiveNow {
  const step = doing(t.steps);
  const steps = t.steps.map((s) => ({ label: sentence(s), state: s.state, ...(s.more ? { more: s.more } : {}) }));
  // a step that failed or was stopped is in the list with its mark; here it would read as done
  const last = steps[steps.length - 1];
  const now = step || (last && last.state !== "failed" && last.state !== "stopped" ? last.label : "");
  const flow = flowOf(t, said);
  // a thought between two steps keeps them apart here too, though the thought itself is not a line
  const after = new Set(steps.filter((_, i) => i > 0 && (t.thoughts ?? []).some((x) => x.text.trim() && x.at > (t.steps[i - 1]?.at ?? Infinity) && x.at <= (t.steps[i]?.at ?? -Infinity))));
  const helpers = new Set(steps.filter((_, i) => t.steps[i]?.by));
  type Line = NonNullable<LiveNow["steps"]>[number];
  const say = (s: Line): string | null => (s.state === "done" && !s.you && !helpers.has(s) && !isHelperLine(s.label) ? s.label : null);
  const line = foldSame<Line>(withSaid(steps, t.steps.map((s) => s.at), said), say, (run, label) => {
    const more = joined(run.map((s) => s.more));
    return { ...(run[0] as Line), label, ...(more ? { more } : {}) };
  }, (s) => after.has(s as (typeof steps)[number]));
  // once words are coming they are the news: the line under them says only a step that is running
  const text = t.text ? step : nameOf(t.by) + " is writing" + (step ? ": " + step : "");
  return { by: t.by, text, ...(t.text ? { words: t.text } : {}), ...(t.thought ? { thought: t.thought } : {}), ...(line.length ? { steps: line } : {}), ...(now ? { now } : {}), ...(t.began !== undefined ? { began: t.began } : {}), ...(flow.length ? { flow } : {}) };
}

/** Everyone at work, in the order they are shown. */
export const rowsOf = (l: LiveNow | null | undefined): LiveNow[] => (l ? [l, ...(l.also ?? [])] : []);
/** The same rows as one value: the first, with the others beside it. */
export function asOne(rows: readonly LiveNow[]): LiveNow | null {
  const [first, ...also] = rows;
  if (!first) return null;
  const { also: _old, ...own } = first;
  return also.length ? { ...own, also } : own;
}

/** A message of the chat as it was last read, as far as the live line needs it. */
export interface SavedRow {
  id: string;
  by?: string;
  text?: string;
  /** when it was written */
  ts?: number;
  /** the agents it calls by name */
  calls?: readonly string[];
}

/** A saved message that never shows (deleted, or not this person to read) stops holding the typed words after this long. */
const HOLD_MS = 10_000;

interface Held { turn: TurnNow; message: string; said: Said[] }

/** The turns being written (from the stream), one row for each agent, and what the live turns read last said. `onLine` hears every change; `onEnded` hears a turn finish and reads the chat again. The words stay until the chat read holds the saved message (`saved`). */
export function createLive(nameOf: (id: string) => string, onLine: (l: LiveNow | null) => void, onEnded: (thread: string) => Promise<unknown>, later: (ms: number, fn: () => void) => unknown, /** a person's name as the line says it, "" for an agent */ person: (id: string) => string = () => "", /** is what a person wrote for this agent */ meant: (m: SavedRow, by: string) => boolean = () => true) {
  const turns = new Map<string, TurnNow>();
  let read: readonly LiveNow[] = [];
  /** the turns that were there when the server last said their agent was writing */
  let known: string[] = [];
  /** by agent: a turn that just ended stays drawn until its saved message is in the chat, so nothing vanishes and nothing jumps */
  const held = new Map<string, Held>();
  let rows: readonly SavedRow[] = [];
  /** the messages that were there when a turn started: only a newer one can be its answer */
  const before = new Map<string, Set<string>>();
  let shown = "";
  /** the running turns whose words are on screen: only those need holding when they end */
  const drawn = new Set<string>();
  /** the agents on screen: each keeps its place while others come and go */
  let order: string[] = [];
  /** The answer is saved and on screen already, its turn not yet ended: it is not drawn a second time. */
  const twin = (id: string, t: TurnNow): boolean => {
    const had = before.get(id);
    return !!had && !!t.text && rows.some((m) => !had.has(m.id) && m.by === t.by && m.text?.trim() === t.text.trim());
  };
  /** What people wrote since this turn started. */
  const saidIn = (id: string, agent: string): Said[] => {
    const had = before.get(id);
    if (!had) return [];
    // in a chat opened in the middle of the turn, what was written since it began was there before this device heard of the turn
    const turn = turns.get(id);
    const first = firstAt(turn ?? { by: "", text: "", steps: [] }) ?? Infinity;
    // what was written before the answer began is what it answers: it stands above already
    const cut = turn?.began ?? -Infinity;
    return rows.flatMap((m) => {
      const who = m.ts === undefined || m.ts <= cut || (had.has(m.id) && m.ts <= first) ? "" : person(m.by ?? "");
      if (who && !meant(m, agent)) return [];
      return who && m.text ? [{ id: m.id, who, text: m.text, at: m.ts as number }] : [];
    });
  };
  /** What one agent's row says. Its ended answer keeps the place until it is saved; its next turn is drawn after that, never instead of it. */
  const rowFor = (by: string): LiveNow | null => {
    const over = held.get(by);
    if (over) return liveNow(over.turn, nameOf, over.said);
    const own = [...turns].filter(([, t]) => t.by === by);
    const on = own.find(([id, t]) => !twin(id, t));
    if (on) {
      drawn.add(on[0]);
      return liveNow(on[1], nameOf, saidIn(on[0], by));
    }
    return own.length ? null : (read.find((r) => r.by === by) ?? null);
  };
  /** Tells `onLine` only when what is shown is different from before. */
  const line = (): void => {
    drawn.clear();
    const agents = new Set([...order, ...held.keys(), ...[...turns.values()].map((t) => t.by), ...read.map((r) => r.by)]);
    const now = [...agents].flatMap((by) => rowFor(by) ?? []);
    order = now.map((r) => r.by);
    const l = asOne(now);
    if (JSON.stringify(l) === shown) return;
    shown = JSON.stringify(l);
    onLine(l);
  };
  const unread = (by: string): void => void (read = read.filter((r) => r.by !== by));
  return {
    frame(f: unknown, thread: string): void {
      const m = f as { turnId?: unknown; messageId?: unknown } | null;
      const id = String(m?.turnId ?? "");
      const was = turns.get(id);
      const r = applyTurn(turns, f);
      if (r === "ignored") return;
      const fresh = was ? undefined : turns.get(id);
      if (fresh) {
        before.set(id, new Set(rows.map((x) => x.id)));
        // the server named this agent before the first piece came: it meant this turn
        if (read.some((x) => x.by === fresh.by) && !known.some((x) => turns.get(x)?.by === fresh.by)) known.push(id);
      }
      if (r === "ended") {
        const said = was ? saidIn(id, was.by) : [];
        before.delete(id);
        const message = typeof m?.messageId === "string" ? m.messageId : "";
        const mine = drawn.has(id) && was?.text && !rows.some((x) => x.id === message) ? { turn: was, message, said } : null;
        if (mine) held.set(mine.turn.by, mine);
        // what was read before this end is older than it
        if (was) unread(was.by);
        const drop = (): void => {
          if (mine && held.get(mine.turn.by) === mine) held.delete(mine.turn.by);
          line();
        };
        // a turn that made no message has nothing to wait for
        const over = (): void => void (message ? later(HOLD_MS, drop) : drop());
        void onEnded(thread).then(over, over);
      }
      line();
    },
    /** What the chat holds, each time it is read: the typed words give way to the saved message in the same drawing. */
    saved(now: readonly SavedRow[]): void {
      rows = now;
      for (const [by, h] of held) {
        if (!now.some((m) => m.id === h.message)) continue;
        unread(by);
        held.delete(by);
      }
      line();
    },
    /** Everyone the server says is writing. */
    read(now: readonly LiveNow[]): void {
      // the server said an agent was writing and now does not: its turn is over, whether or not the end was ever heard (no live link)
      const writes = (id: string): boolean => now.some((n) => n.by === turns.get(id)?.by);
      for (const id of known) if (!writes(id)) (turns.delete(id), before.delete(id));
      known = [...turns.keys()].filter(writes);
      read = now;
      line();
    },
    reset(): void {
      turns.clear();
      before.clear();
      held.clear();
      drawn.clear();
      [rows, read, order, known] = [[], [], [], []];
      shown = "null";
    },
    line,
  };
}
