// One line of state for a thread (DESIGN-threads-data section E). A pure function over what a thread's log says: no model, no clock, no I/O, so the client and the server give the same words, the way lib/route.ts does.
// The first rule that applies wins:
//   1. Done                       "Done yesterday"
//   2. A person is asked          "Waiting for your OK" (the viewer) or "Waiting for Alina"
//   3. The latest turn stopped    "Stopped: Claude is at its limit until 7 PM" (only when no turn is running)
//   4. A turn is running          "Otto is writing 6 creatives"
//   5. Parked or queued           "Waiting for the build" or "Otto is next"
//   6. Nothing else               "Alina replied 2 hours ago" or "Quiet since Tuesday"
// Names, the journal's words and a wait's cause are outside text. They go into the line as text and the line is cut at LINE_MAX; whoever draws it sets it as text.

export const LINE_MAX = 60;

export type LineKind = "done" | "asked" | "stopped" | "running" | "waiting" | "quiet";
export interface ThreadLine {
  line: string;
  kind: LineKind;
  /** When this state began, for sorting and for "since". Epoch ms. */
  at: number;
}
export interface LineViewer {
  id: string;
  /** Minutes east of UTC where the viewer is now. Left out: UTC. */
  tzOffsetMin?: number;
}
export interface LineAsk {
  /** The person asked, when known. */
  of?: string;
  ofName?: string;
  /** A plan or a held call wants an OK; a question wants an answer. */
  what: "ok" | "answer";
  at: number;
}
export interface LineTurn {
  id: string;
  agent: string;
  state: "started" | "completed" | "failed" | "cancelled";
  at: number;
  /** failed: the engine's code, never shown as it is. */
  code?: string;
  resetsAt?: number;
  /** failed on a full AI plan, and its work goes on by itself at this time. */
  waitsUntil?: number;
  /** The word for the model's maker: Claude, OpenAI. */
  provider?: string;
  /** cancelled: who pressed Stop, when it was a person. */
  stoppedBy?: string;
}
export interface LineEntries {
  closed?: { at: number; how?: "person" | "work_done" };
  asks: LineAsk[];
  turns: LineTurn[];
  /** What a running turn says it is doing, newest last. */
  journal: Array<{ turn: string; summary: string; at: number }>;
  /** A parked turn's cause, in plain words: "the build". */
  waits: Array<{ cause: string; at?: number }>;
  /** Agents with a turn queued behind the running one. */
  queued: Array<{ agent: string }>;
  /** The last message that is not a system line. */
  lastMessage?: { name: string; at: number };
}

const DAY = 86_400_000;
const MIN = 60_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const local = (t: number, v: LineViewer): number => t + (v.tzOffsetMin ?? 0) * MIN;
const dayOf = (t: number, v: LineViewer): number => Math.floor(local(t, v) / DAY);

/** "today", "yesterday", "Tuesday" within the week, else "3 Dec". */
function dayWords(t: number, now: number, v: LineViewer): string {
  const back = dayOf(now, v) - dayOf(t, v);
  if (back <= 0) return "today";
  if (back === 1) return "yesterday";
  const d = new Date(local(t, v));
  if (back < 7) return WEEKDAYS[d.getUTCDay()]!;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]!}`;
}

/** "7 PM", "7:30 AM", with the day first when it is not today: "tomorrow 7 AM". */
function clockWords(t: number, now: number, v: LineViewer): string {
  const d = new Date(local(t, v));
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const hour = `${h % 12 === 0 ? 12 : h % 12}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`} ${h < 12 ? "AM" : "PM"}`;
  const ahead = dayOf(t, v) - dayOf(now, v);
  if (ahead <= 0) return hour;
  if (ahead === 1) return `tomorrow ${hour}`;
  return `${dayWords(t, now, v)} ${hour}`;
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

function ago(t: number, now: number): string {
  const ms = Math.max(0, now - t);
  if (ms < MIN) return "just now";
  if (ms < 60 * MIN) return `${plural(Math.floor(ms / MIN), "minute")} ago`;
  return `${plural(Math.floor(ms / (60 * MIN)), "hour")} ago`;
}

const cap = (s: string): string => (s.length <= LINE_MAX ? s : `${s.slice(0, LINE_MAX - 1).trimEnd()}…`);

/** The words for why a turn failed. A code is never shown; an unknown one is "something went wrong". */
function whyFailed(x: LineTurn, now: number, v: LineViewer): string {
  const maker = x.provider ?? "The model";
  switch (x.code) {
    case "rate_limited":
    case "provider.rate_limited":
      return x.resetsAt === undefined
        ? `${maker} is at its limit`
        : `${maker} is at its limit until ${clockWords(x.resetsAt, now, v)}`;
    case "engine.goal_budget":
      return "the goal's budget is used up";
    case "engine.goal_budget_busy":
      return "other work was using the goal's budget";
    case "engine.ai_paused":
      return "AI is paused in this Space";
    case "no_account":
      return "no account is signed in";
    case "turn_timeout":
      return "it took too long";
    case "agent_paused":
      return "the agent is paused";
    case "agent_owner_left":
      return "the person the agent belonged to has left";
    case "agent_gone":
    case "unknown_agent":
      return "the agent is gone";
    case "hook_blocked":
      return "a hook stopped it";
    case "denied":
      return "a step was refused";
    case "host_lost":
      return "the server restarted";
    case "engine.model_unavailable":
      return "the model is not available";
    case "engine.folder_unopened":
      return "its folder could not be opened";
    case "engine.spend_limit":
      return "the spending limit is used up";
    case "engine.policy_model":
      return "the model is not allowed here";
    default:
      return "something went wrong";
  }
}

export function threadLine(e: LineEntries, now: number, viewer: LineViewer): ThreadLine {
  // 1. done
  if (e.closed !== undefined) return { line: cap(`Done ${dayWords(e.closed.at, now, viewer)}`), kind: "done", at: e.closed.at };

  // 2. a person is asked: the viewer first
  if (e.asks.length > 0) {
    const mine = e.asks.find((a) => a.of !== undefined && a.of === viewer.id);
    const a = mine ?? e.asks[0]!;
    const line =
      mine !== undefined
        ? `Waiting for your ${a.what === "ok" ? "OK" : "answer"}`
        : `Waiting for ${a.ofName ?? "someone"}`;
    return { line: cap(line), kind: "asked", at: a.at };
  }

  const turns = [...e.turns].sort((a, b) => a.at - b.at);
  const ended = new Set(turns.filter((x) => x.state !== "started").map((x) => x.id));
  const open = turns.filter((x) => x.state === "started" && !ended.has(x.id));

  // 3. the latest turn stopped and nothing else is running
  const latest = turns[turns.length - 1];
  if (open.length === 0 && latest?.state === "failed" && latest.waitsUntil !== undefined) {
    if (latest.code === "engine.goal_budget") return { line: "Budget used up, waits for more", kind: "waiting", at: latest.at };
    if (latest.code === "engine.ai_paused") return { line: "AI is paused in this Space", kind: "waiting", at: latest.at };
    if (latest.code === "engine.goal_budget_busy") return { line: "Waits for other work to finish", kind: "waiting", at: latest.at };
    const when = latest.waitsUntil > now ? `goes on at ${clockWords(latest.waitsUntil, now, viewer)}` : "goes on soon";
    return { line: cap(`AI plan is full, ${when}`), kind: "waiting", at: latest.at };
  }
  if (open.length === 0 && latest !== undefined && (latest.state === "failed" || latest.state === "cancelled")) {
    const why =
      latest.state === "failed"
        ? whyFailed(latest, now, viewer)
        : latest.stoppedBy !== undefined && latest.stoppedBy === viewer.id
          ? "you stopped it"
          : "it was cancelled";
    return { line: cap(`Stopped: ${why}`), kind: "stopped", at: latest.at };
  }

  // 4. a turn is running
  if (open.length > 0) {
    const first = open[0]!;
    const names = [...new Set(open.map((x) => x.agent))];
    let line: string;
    if (names.length === 1) {
      const said = [...e.journal].reverse().find((j) => open.some((x) => x.id === j.turn) && j.summary.trim() !== "");
      line = `${names[0]!} is ${said === undefined ? "working" : said.summary.trim()}`;
    } else if (names.length === 2) {
      line = `${names[0]!} and ${names[1]!} are working`;
    } else {
      line = `${names[0]!} and ${names.length - 1} others are working`;
    }
    return { line: cap(line), kind: "running", at: first.at };
  }

  // 5. parked or queued
  const wait = e.waits.find((w) => w.cause.trim() !== "");
  if (wait !== undefined) return { line: cap(`Waiting for ${wait.cause.trim()}`), kind: "waiting", at: wait.at ?? now };
  if (e.queued.length > 0) return { line: cap(`${e.queued[0]!.agent} is next`), kind: "waiting", at: now };

  // 6. nothing else: the last message, or how long it has been quiet
  const m = e.lastMessage;
  if (m === undefined) return { line: "No messages yet", kind: "quiet", at: now };
  if (now - m.at < DAY) return { line: cap(`${m.name} replied ${ago(m.at, now)}`), kind: "quiet", at: m.at };
  return { line: cap(`Quiet since ${dayWords(m.at, now, viewer)}`), kind: "quiet", at: m.at };
}
