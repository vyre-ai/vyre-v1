// The live line of a busy turn: a hundred tool calls a minute must not become a hundred frames to every open screen (hole 19). Steps and thinking gather and go out about once a second, in order, the first at
// once so a turn looks alive straight away. A frame of words, a start or an end sends what is waiting first, so nothing reads out of order. None of this is ever written to the log.
import { stepClass, stepWords } from "../../lib/plain-words.ts";
import { turnStep, type StepState } from "../../lib/turn-steps.ts";
import type { StreamEvent } from "./handlers/bridge.ts";

export const LIVE_EVERY_MS = 1000;
type Step = Extract<StreamEvent, { kind: "step" }>;
type Think = Extract<StreamEvent, { kind: "thinking" }>;
/** A paragraph of thinking longer than this ends at the next space, and only the newest this many characters of a turn are kept: whole paragraphs, the oldest go first. */
const PARAGRAPH = 8_000;
const KEPT = 20_000;
/** What is known of a step as it stands: the source of the sentence, the time and the state a screen is given (lib/turn-steps.ts). */
export interface Known {
  id: string;
  name: string;
  state: StepState;
  at: number;
  ms?: number;
  touched?: string;
}
/** One paragraph of thinking and when it began. A step or words after it close it. */
export interface Thought {
  at: number;
  text: string;
}
/** What a turn did until now, for a screen that opens in the middle of it. */
export interface SoFar {
  asker: string;
  /** how long it runs, ms */
  elapsed: number;
  steps: readonly Known[];
  /** the asker's alone */
  thoughts: readonly Thought[];
}
type Line = Omit<Step, "kind" | "threadId" | "turnId" | "agentId">;
interface Waiting {
  threadId: string;
  agentId: string;
  steps: Array<Line & { now?: Known }>;
  /** every step of the turn so far, by id */
  known: Map<string, Known>;
  /** a subagent's own lines: sent apart, to the person the turn runs for alone */
  sub: Line[];
  /** the paragraphs kept, and how much of each was sent */
  thoughts: Array<Thought & { sent: number }>;
  /** the next piece of thinking begins a new paragraph */
  closed: boolean;
  /** the time given last: what happened later never has an earlier one */
  clock: number;
  asker?: string;
  timer: ReturnType<typeof setTimeout> | null;
  last: number;
}

export function coalesceLive(
  out: (e: StreamEvent) => void,
  o: {
    now?: () => number;
    everyMs?: number;
    later?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  } = {},
): ((e: StreamEvent) => void) & { soFar(turnId: string): SoFar | undefined } {
  const now = o.now ?? Date.now;
  const every = o.everyMs ?? LIVE_EVERY_MS;
  const later =
    o.later ??
    ((fn, ms) => {
      const t = setTimeout(fn, ms);
      if (typeof t === "object" && "unref" in t) t.unref();
      return t;
    });
  const turns = new Map<string, Waiting>();
  const urgent = new Map<string, Set<string>>(); // turnId -> the ids of its subagent calls
  const send = (turnId: string, w: Waiting): void => {
    if (w.timer) {
      clearTimeout(w.timer);
      w.timer = null;
    }
    w.last = now();
    if (w.steps.length > 0) {
      // Everyone who reads the chat is told THAT work happened: the step's name, working or done, whether it went well. What a step touched (a file name, a path, a query, a line of output) goes only to the person
      // whose turn it is, in a frame of its own that the host sends to them alone; the rest get the same steps without it (F51).
      const plain = w.steps.map(({ detail: _d, name, now: k, ...rest }) => ({
        ...rest,
        ...(name ? { name: stepClass(name), words: stepWords(name) } : {}),
        ...(k ? turnStep(k, false) : {}),
      }));
      const whole = w.steps.map(({ now: k, ...rest }) => ({ ...rest, ...(k ? turnStep(k, true) : {}) }));
      // a later line of a step (its end) carries no detail of its own, yet the asker's sentence still names what it touched
      const touched = w.steps.some((x) => x.detail !== undefined || x.now?.touched !== undefined);
      // and a step with nothing touched can still read differently to the asker: "Searched your email" against "Searched email"
      const own = whole.some((s, i) => (s as { say?: string }).say !== (plain[i] as { say?: string } | undefined)?.say);
      if ((touched || own) && w.asker) {
        out({
          kind: "steps",
          threadId: w.threadId,
          turnId,
          agentId: w.agentId,
          steps: whole,
          asker: w.asker,
          audience: "asker",
        });
        out({
          kind: "steps",
          threadId: w.threadId,
          turnId,
          agentId: w.agentId,
          steps: plain,
          asker: w.asker,
          audience: "others",
        });
      } else out({ kind: "steps", threadId: w.threadId, turnId, agentId: w.agentId, steps: plain });
    }
    for (const p of w.thoughts) {
      if (p.sent === p.text.length) continue;
      out({
        kind: "thinking",
        threadId: w.threadId,
        turnId,
        agentId: w.agentId,
        text: p.text.slice(p.sent),
        at: p.at,
        from: p.sent,
        ...(w.asker ? { asker: w.asker } : {}),
      });
      p.sent = p.text.length;
    }
    if (w.sub.length > 0 && w.asker)
      out({
        kind: "substeps",
        threadId: w.threadId,
        turnId,
        agentId: w.agentId,
        asker: w.asker,
        steps: w.sub as never,
      });
    w.sub = [];
    w.steps = [];
  };
  const begun = new Map<string, { asker: string; began: number }>();
  const think = (w: Waiting, text: string): void => {
    let rest = text;
    while (rest !== "") {
      let p = w.thoughts[w.thoughts.length - 1];
      if (!p || w.closed) {
        w.clock = Math.max(now(), w.clock + 1);
        p = { at: w.clock, text: "", sent: 0 };
        w.thoughts.push(p);
        w.closed = false;
      }
      const room = Math.max(0, PARAGRAPH - p.text.length);
      const space = rest.slice(room).search(/\s/);
      const cut = rest.length <= room || space === -1 ? rest.length : room + space + 1;
      p.text += rest.slice(0, cut);
      rest = rest.slice(cut);
      if (p.text.length > PARAGRAPH && /\s$/.test(p.text)) w.closed = true;
    }
    let size = w.thoughts.reduce((n, p) => n + p.text.length, 0);
    while (size > KEPT && w.thoughts.length > 1) size -= w.thoughts.shift()!.text.length;
  };
  /** Takes one line of a step into what is known of it. A line for a step whose start was never seen says nothing. */
  const note = (w: Waiting, step: Line): Known | undefined => {
    let k = w.known.get(step.id);
    if (step.phase === "call" && !k) {
      w.clock = Math.max(now(), w.clock);
      k = { id: step.id, name: step.name ?? "", state: "running", at: w.clock };
      w.known.set(step.id, k);
    }
    if (!k) return undefined;
    if (step.detail !== undefined && step.phase !== "result") k.touched = step.detail;
    // a result that only says the work STARTED (a helper in the background) does not end the step
    if (step.phase === "result" && step.launched !== true) {
      k.state = step.ok === false ? "failed" : "done";
      k.ms = Math.max(0, now() - k.at);
    }
    return k;
  };
  const push = (e: StreamEvent): void => {
    if (e.kind === "start") {
      // a turn that goes on after a wait began when it first began
      begun.set(e.turnId, { asker: e.asker, began: begun.get(e.turnId)?.began ?? now() });
      if (begun.size > 2_000) begun.delete(begun.keys().next().value as string);
    }
    if (e.kind === "step" || e.kind === "thinking") {
      const w = turns.get(e.turnId) ?? {
        threadId: e.threadId,
        agentId: e.agentId,
        steps: [],
        known: new Map<string, Known>(),
        sub: [],
        thoughts: [],
        closed: false,
        clock: 0,
        ...(begun.get(e.turnId)?.asker ? { asker: begun.get(e.turnId)!.asker } : {}),
        timer: null,
        last: 0,
      };
      turns.set(e.turnId, w);
      if (e.kind === "thinking") {
        think(w, (e as Think).text);
        if ((e as Think).asker) w.asker = (e as Think).asker as string;
      } else {
        const { kind: _k, threadId: _t, turnId: _u, agentId: _a, result: _r, asker, ...step } = e as Step;
        // what a subagent is on is the asker's alone: its own frame, never mixed into the steps everyone who reads the chat gets
        if (step.parent) {
          w.sub.push(step);
          if (asker) w.asker = asker;
        } else {
          const k = note(w, step);
          if (step.phase === "call") w.closed = true;
          w.steps.push({ ...step, ...(k ? { now: { ...k } } : {}) });
        }
      }
      // a subagent's start, its task line and its end go out at once: a person watching sees the row the moment the engine starts it, not up to a frame later
      const sid = (e as Step).id;
      if (e.kind === "step" && !(e as Step).parent && sid) {
        const set = (urgent.get(e.turnId) ?? urgent.set(e.turnId, new Set()).get(e.turnId))!;
        if ((e as Step).phase === "call" && /^(Agent|Task)$/.test((e as Step).name ?? "")) set.add(sid);
        if (set.has(sid)) {
          send(e.turnId, w);
          return;
        }
      }
      const wait = every - (now() - w.last);
      if (wait <= 0) send(e.turnId, w);
      else
        w.timer ??= later(() => {
          const x = turns.get(e.turnId);
          if (x) send(e.turnId, x);
        }, wait);
      return;
    }
    const w = "turnId" in e ? turns.get(e.turnId) : undefined;
    // a turn that ended leaves nothing running on the line: a step it was still in waits for a person, or was stopped
    if (w && e.kind === "end" && e.state !== "done")
      for (const k of w.known.values())
        if (k.state === "running") {
          k.state = e.parked ? "waiting" : "stopped";
          w.steps.push({ phase: "result", id: k.id, now: { ...k } });
        }
    if (w && e.kind === "delta" && e.text !== "") w.closed = true;
    if (w) send(e.turnId, w);
    if (w && e.kind === "end") w.thoughts = [];
    if (e.kind === "final" && w) {
      turns.delete(e.turnId);
      urgent.delete(e.turnId);
    }
    out(e);
  };
  return Object.assign(push, {
    soFar(turnId: string): SoFar | undefined {
      const b = begun.get(turnId);
      if (!b) return undefined;
      const w = turns.get(turnId);
      return {
        asker: b.asker,
        elapsed: Math.max(0, now() - b.began),
        steps: w ? [...w.known.values()].map((k) => ({ ...k })) : [],
        thoughts: w ? w.thoughts.map((p) => ({ at: p.at, text: p.text })) : [],
      };
    },
  });
}
