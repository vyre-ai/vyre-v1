// The turns being written in a thread, from the frames of the `session.turns` stream, and what the room shows of the one being written.
import { stepLabel } from "../../stream/step-words.ts";
import type { LiveNow } from "./queries.ts";

export interface TurnNow {
  by: string;
  text: string;
  /** `say` is the server's plain sentence, shown as it is; `name` and `detail` are what there is without it */
  steps: { name: string; state: "live" | "done" | "failed" | "waiting" | "stopped"; detail?: string; say?: string; more?: string; at?: number }[];
  thought?: string;
}

/** One frame: start, text (everything so far), step, end. Returns "ended" when a turn has finished (the saved message is then read), "changed" when the turns changed, "ignored" otherwise. */
export function applyTurn(turns: Map<string, TurnNow>, f: unknown): "ended" | "changed" | "ignored" {
  if (!f || typeof f !== "object") return "ignored";
  const m = f as { type?: string; turnId?: string; agentId?: string; text?: string; steps?: TurnNow["steps"] };
  const id = String(m.turnId ?? "");
  if (!id) return "ignored";
  if (m.type === "start") turns.set(id, { by: String(m.agentId ?? ""), text: "", steps: [] });
  else if (m.type === "text") turns.set(id, { steps: [], ...turns.get(id), by: turns.get(id)?.by ?? String(m.agentId ?? ""), text: String(m.text ?? "") });
  else if (m.type === "thinking") {
    const t = turns.get(id);
    if (t) t.thought = String(m.text ?? "");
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

const sentence = (s: TurnNow["steps"][number]): string => s.say || stepLabel(s.name, s.detail);

/** Something a person wrote while the turn ran. */
export interface Said { who: string; text: string; at: number }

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

export function liveNow(t: TurnNow, nameOf: (id: string) => string, said: readonly Said[] = []): LiveNow {
  const step = doing(t.steps);
  const steps = t.steps.map((s) => ({ label: sentence(s), state: s.state, ...(s.more ? { more: s.more } : {}) }));
  const now = step || steps[steps.length - 1]?.label;
  const line = withSaid(steps, t.steps.map((s) => s.at), said);
  // once words are coming they are the news: the line under them says only a step that is running
  const text = t.text ? step : nameOf(t.by) + " is writing" + (step ? ": " + step : "");
  return { by: t.by, text, ...(t.text ? { words: t.text } : {}), ...(t.thought ? { thought: t.thought } : {}), ...(line.length ? { steps: line } : {}), ...(now ? { now } : {}) };
}

/** A message of the chat as it was last read, as far as the live line needs it. */
export interface SavedRow {
  id: string;
  by?: string;
  text?: string;
  /** when it was written */
  ts?: number;
}

/** A saved message that never shows (deleted, or not this person to read) stops holding the typed words after this long. */
const HOLD_MS = 10_000;

/** The turn being written (from the stream) and what the live turns read last said. `onLine` hears every change; `onEnded` hears a turn finish and reads the chat again. The words stay until the chat read holds the saved message (`saved`). */
export function createLive(nameOf: (id: string) => string, onLine: (l: LiveNow | null) => void, onEnded: (thread: string) => Promise<unknown>, later: (ms: number, fn: () => void) => unknown, /** a person\x27s name as the line says it, "" for an agent */ person: (id: string) => string = () => "") {
  const turns = new Map<string, TurnNow>();
  let read: LiveNow | null = null;
  /** a turn that just ended stays drawn until its saved message is in the chat, so nothing vanishes and nothing jumps */
  let held: { turn: TurnNow; message: string; said: Said[] } | null = null;
  let rows: readonly SavedRow[] = [];
  /** the messages that were there when a turn started: only a newer one can be its answer */
  const before = new Map<string, Set<string>>();
  let shown = "";
  /** the running turn whose words are on screen: only that one needs holding when it ends */
  let drawn = "";
  /** The answer is saved and on screen already, its turn not yet ended: it is not drawn a second time. */
  const twin = (id: string, t: TurnNow): boolean => {
    const had = before.get(id);
    return !!had && !!t.text && rows.some((m) => !had.has(m.id) && m.by === t.by && m.text?.trim() === t.text.trim());
  };
  /** What people wrote since this turn started. */
  const saidIn = (id: string): Said[] => {
    const had = before.get(id);
    if (!had) return [];
    return rows.flatMap((m) => {
      const who = had.has(m.id) || m.ts === undefined ? "" : person(m.by ?? "");
      return who && m.text ? [{ who, text: m.text, at: m.ts as number }] : [];
    });
  };
  /** Tells `onLine` only when what is shown is different from before. */
  const line = (): void => {
    const running = [...turns].find(([id, t]) => !twin(id, t));
    // an ended answer keeps its place until it is saved; the next one is drawn after that, never instead of it
    const t = held?.turn ?? running?.[1];
    drawn = held ? "" : (running?.[0] ?? "");
    const l = t ? liveNow(t, nameOf, held?.said ?? saidIn(drawn)) : turns.size ? null : read;
    if (JSON.stringify(l) === shown) return;
    shown = JSON.stringify(l);
    onLine(l);
  };
  return {
    frame(f: unknown, thread: string): void {
      const m = f as { turnId?: unknown; messageId?: unknown } | null;
      const id = String(m?.turnId ?? "");
      const was = turns.get(id);
      const r = applyTurn(turns, f);
      if (r === "ignored") return;
      if (!was && turns.has(id)) before.set(id, new Set(rows.map((x) => x.id)));
      if (r === "ended") {
        const said = saidIn(id);
        before.delete(id);
        const message = typeof m?.messageId === "string" ? m.messageId : "";
        const mine = id === drawn && was?.text && !rows.some((x) => x.id === message) ? { turn: was, message, said } : null;
        if (mine) held = mine;
        const drop = (): void => {
          if (!mine || held !== mine) return line();
          held = null;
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
      if (held && now.some((m) => m.id === held?.message)) {
        if (read?.by === held.turn.by) read = null;
        held = null;
      }
      line();
    },
    read(v: LiveNow | null): void {
      // the server said this agent was writing and now says nobody is: its turn is over, whether or not the end was ever heard (no live link)
      if (!v && read) for (const [id, t] of turns) if (t.by === read.by) (turns.delete(id), before.delete(id));
      read = v;
      line();
    },
    reset(): void {
      turns.clear();
      before.clear();
      rows = [];
      shown = "null";
      read = null;
      held = null;
    },
    line,
  };
}
