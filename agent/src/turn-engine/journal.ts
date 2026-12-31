import { looksSecretContent } from "../../../lib/secret-files.ts";
import { redact } from "../drivers/cli/redact.ts";
// The journal of a turn's tool calls (r42-runtime): what a turn did, written as it did it, so a server that stopped under a turn that had already called tools can resume it instead of ending it host_lost.
// A call is written when it starts and again when it ends. On recovery the journal says which calls finished (their short result goes into the resumed turn's note), which were in flight, and whether it is safe to
// go on: a read or a call that carries an idempotency key can be asked again with the same key and the server answers once; anything else that was in flight may have changed the world, so the turn is NOT resumed
// (it ends host_lost as before, and a person decides).
export type Safety = "read" | "keyed" | "unsafe";

export interface JournalEntry {
  threadId: string;
  turnId: string;
  callId: string;
  name: string;
  input: unknown;
  /** the name the call went to the server under (its idempotency key is made from it); asked again after a restart it goes under the same one */
  callKey?: string;
  safety: Safety;
  /** started: no answer was seen. done and failed: it answered. held: it waits for a person's yes (the turn parks, it is not lost). */
  state: "started" | "done" | "failed" | "held";
  /** at most JOURNAL_SUMMARY characters of what it answered, or the error code */
  summary?: string;
  /** the input kept had a secret taken out of it (see scrubInput): a call like that cannot be asked again, because the input that would be sent is no longer the one that was */
  scrubbed?: boolean;
  /** the call came from an engine that runs its own tools (a block, not a call this engine ran): Vyre never asks it again; the agent looks first whether it happened (ownUnsure) */
  own?: boolean;
  at: number;
  endedAt?: number;
}
export const JOURNAL_SUMMARY = 240;
export const MAX_NOTE_ENTRIES = 24;

export interface JournalStore {
  put(e: JournalEntry): void;
  list(turnId: string): JournalEntry[];
  drop(turnId: string): void;
}

export function createMemoryJournal(): JournalStore {
  const by = new Map<string, Map<string, JournalEntry>>();
  return {
    put(e) {
      const m = by.get(e.turnId) ?? by.set(e.turnId, new Map()).get(e.turnId)!;
      m.set(e.callId, { ...e });
    },
    list: (turnId) => [...(by.get(turnId)?.values() ?? [])].sort((a, b) => a.at - b.at).map((e) => ({ ...e })),
    drop: (turnId) => void by.delete(turnId),
  };
}

/** What an agent keeps for itself (its notes, its plan, looking a tool up, asking) and a program's own file and shell tools: none of it is work an Automation could do. */
const NOT_WORK = /^(memory|chat|engine|forum|plan|todo|ask|tool|use_tool|shell|apply_patch|update_plan|exec_command|write_stdin|web_search|view_image|a tool)([._ ]|$)/;
/**
 * The names of the things a turn changed, in the order it did them: what Vyre compares to notice the same work done again. Names only, never what a call was given or answered.
 * A read is not work, a call that failed did nothing, and the same thing done several times in a row is one step (two mails or three are the same routine).
 */
export function didOf(entries: readonly JournalEntry[]): string[] {
  const did: string[] = [];
  for (const e of entries) {
    if (e.state !== "done" || e.safety === "read") continue;
    const name = e.name.replace(/^mcp__vyre__/, "");
    // another server's tool, or a program's own (Bash, Edit), is not something of Vyre's
    if (name.startsWith("mcp__") || /^[A-Z]/.test(name) || NOT_WORK.test(name)) continue;
    if (did.at(-1) !== name) did.push(name);
  }
  return did;
}

/** Where the steps of the tries before a yes (or a cut) are kept for didOf: the turn that finishes the work is not the one that did the first steps. Nothing else reads this list. */
export const didKey = (turnId: string): string => `did:${turnId}`;

export interface ResumePlan {
  resumable: boolean;
  /** why not, in a word a log can carry */
  why?: "no_record" | "own_tool" | "unsafe_in_flight" | "held" | "cut_too_often";
  /** the call that stopped it, when that is why */
  tool?: string;
  done: JournalEntry[];
  /** in flight, and safe to ask again with the same key */
  replay: JournalEntry[];
}

/** Cut off this often within an hour, the work is not started again by itself: the step may be what stops the server, so a person decides. */
export const MAX_CUTS = 5;
/** A connected tool the engine called itself (mcp__server__tool) and that may have changed something outside: only a person can say whether it happened. */
const ownUnsafe = (e: JournalEntry): boolean => e.own === true && e.name.startsWith("mcp__") && e.safety === "unsafe";
/** A step of the engine's own (a command, an edit) that was cut off: the agent goes on in the same folder and can look there before it does it again. */
const ownUnsure = (e: JournalEntry): boolean => e.state === "started" && e.own === true && !ownUnsafe(e);
/** How often the work was cut off in a step of the engine's own in the hour before the last step began. Finished steps in between do not count it down: an agent that looks first finishes one every time. */
function cutsLately(entries: readonly JournalEntry[]): number {
  const last = Math.max(...entries.map((e) => e.at));
  const at = entries.filter((e) => e.own === true && e.summary === MAY_BE_DONE && (e.endedAt ?? 0) > last - 60 * 60_000).map((e) => e.endedAt);
  return new Set(at).size + 1;
}

export function planResume(entries: readonly JournalEntry[]): ResumePlan {
  if (entries.length === 0) return { resumable: false, why: "no_record", done: [], replay: [] };
  const done = entries.filter((e) => e.state === "done" || e.state === "failed");
  const flight = entries.filter((e) => e.state === "started");
  const own = flight.find(ownUnsafe);
  if (own) return { resumable: false, why: "own_tool", tool: own.name, done, replay: [] };
  if (entries.some((e) => e.state === "held")) return { resumable: false, why: "held", done, replay: [] };
  const bad = flight.find((e) => e.own !== true && (e.safety === "unsafe" || e.scrubbed === true));
  if (bad) return { resumable: false, why: "unsafe_in_flight", tool: bad.name, done, replay: [] };
  const cut = flight.find(ownUnsure);
  if (cut && cutsLately(entries) >= MAX_CUTS) return { resumable: false, why: "cut_too_often", tool: cut.name, done, replay: [] };
  return {
    resumable: true,
    done: entries.filter((e) => e.state !== "started" || e.own === true).map((e) => takenOver(e)),
    replay: flight.filter((e) => e.own !== true),
  };
}

// names that mean a credential; not "tokens" (a count), "sealed" (a flag) or "cookie_count"
const SECRET_KEY =
  /^(pass(word|wd|phrase)?|secret|client[-_]?secret|(api|access|auth|bearer|refresh|session)[-_]?(key|token)|token|authorization|credentials?|cookie|set[-_]?cookie|private[-_]?key)$/i;
/**
 * The input of a call as it may be kept: a field whose name says it is a secret, a held token, and anything that reads like a key or a certificate are replaced by [secret]. A Vault reference (#Handle.field) is not a
 * value and stays. `changed` says something was taken out; such a call is never asked again after a restart, since what would be sent is not what was sent.
 */
export function scrubInput(input: unknown): { value: unknown; changed: boolean } {
  let changed = false;
  const walk = (v: unknown, key: string, depth: number): unknown => {
    if (depth > 12) return "[cut]";
    if (typeof v === "string") {
      if (/^#[A-Za-z][\w-]*\.[\w.-]+$/.test(v)) return v;
      if (SECRET_KEY.test(key) || looksSecretContent(v) || redact(v) !== v) {
        changed = true;
        return "[secret]";
      }
      return v.length > 4000 ? `${v.slice(0, 3999)}…` : v;
    }
    if (Array.isArray(v)) return v.slice(0, 200).map((x) => walk(x, key, depth + 1));
    if (v !== null && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x, k, depth + 1)]),
      );
    return v; // a number or a flag is never a secret, whatever it is called
  };
  return { value: walk(input, "", 0), changed };
}

/** What is kept as the answer of a step of which nobody can say whether it was done. The step is not asked again: the agent looks first. */
export const MAY_BE_DONE = "It may already be done. Check whether it happened before you do it again.";
/** The server refused to do a step a second time because the first time may have worked (K8). That is not a step that failed. */
export const mayBeDone = (content: unknown): boolean =>
  (content as { error?: { details?: { reason?: unknown } } } | null | undefined)?.error?.details?.reason ===
  "may_have_taken_effect";
/**
 * A step as the next try takes it over. A call is named to the server by its turn, so one that never answered cannot be asked again from another turn: it would go out under a new name and be done twice.
 * It is kept as one that may be done, and so is a step of the engine's own that was cut off. An unsafe one stays as it is, and goes to a person. `at` is when it was cut off.
 */
export const takenOver = (e: JournalEntry, at?: number): JournalEntry =>
  ownUnsure(e) || (e.state === "started" && e.safety === "keyed" && e.own !== true && e.scrubbed !== true)
    ? { ...e, state: "failed", summary: MAY_BE_DONE, ...(at === undefined ? {} : { endedAt: at }) }
    : e;
const told = (e: JournalEntry): string =>
  `Done: ${e.name} ${e.state === "failed" ? "failed" : "answered"}: ${e.summary ?? ""}`.trim();
const isOpen = (e: JournalEntry): boolean => e.state === "started" || e.state === "held" || e.summary === MAY_BE_DONE;
/**
 * The steps as the agent reads them. Finished ones are cut to the last few, and the note says so. One nobody is sure about, or that waits for a yes, is never left out, or the agent would do it twice;
 * those of one name are one line, which keeps the note short.
 */
function stepLines(entries: readonly JournalEntry[], line: (e: JournalEntry) => string, open = isOpen): string[] {
  const finished = entries.filter((e) => !open(e));
  const shown = finished.slice(-MAX_NOTE_ENTRIES);
  const times = new Map<string, { name: string; held: boolean; n: number }>();
  for (const e of entries.filter(open)) {
    const held = e.state === "held";
    const key = `${held}:${e.name}`;
    times.set(key, { name: e.name, held, n: (times.get(key)?.n ?? 0) + 1 });
  }
  return [
    ...(finished.length > shown.length ? [`(${finished.length - shown.length} earlier steps are not listed.)`] : []),
    ...shown.map(line),
    ...[...times.values()].map(({ name, held, n }) => {
      const what = n > 1 ? `${name} (${n} times)` : name;
      return held ? `${what} was waiting for a person's yes.` : `${what} was started and its answer was not seen. ${MAY_BE_DONE}`;
    }),
  ];
}

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
export const summaryOf = (content: unknown): string => {
  let s: string;
  try {
    s = typeof content === "string" ? content : (JSON.stringify(content) ?? "");
  } catch {
    s = "";
  }
  return clip(s, JOURNAL_SUMMARY);
};

/** What the resumed turn is told, in plain words: the server stopped, what was done and what each answered, so nothing finished is done again. */
export function resumeNote(
  done: readonly JournalEntry[],
  replayed: ReadonlyArray<{ entry: JournalEntry; ok: boolean; summary: string }>,
  paused?: string,
): string {
  const lines = [
    paused !== undefined
      ? `You were paused at a safe point (${paused}) and are going on now. You are continuing the same request. Do not repeat what is already done.`
      : "The server stopped while you were working on this and has started again. You are continuing the same request. Do not repeat what is already done.",
  ];
  lines.push(...stepLines(done, told));
  for (const r of replayed)
    lines.push(
      r.summary === MAY_BE_DONE
        ? `${r.entry.name} was running when it stopped. ${MAY_BE_DONE}`
        : `${r.entry.name} was running when it stopped; it was asked again and ${r.ok ? "answered" : "failed"}: ${r.summary}`.trim(),
    );
  lines.push("Carry on from here.");
  return lines.join("\n");
}

/** What a turn is told that goes on after an account limit stopped the try before it. */
export function limitNote(entries: readonly JournalEntry[]): string {
  return [
    "You were working on this when the AI account's limit or a budget stopped you. You can go on now, and you are continuing the same request. Do not repeat what is already done.",
    ...(entries.length === 0
      ? ["The list of what you did is not there. Check what is done before you do anything again."]
      : []),
    ...stepLines(entries, told),
    "Carry on from here.",
  ].join("\n");
}

const UNTOLD = "untold:";
/** SQL LIKE for the lists below: they are not swept after a day, somebody may ask again after a weekend. */
export const UNTOLD_LIKE = `${UNTOLD}%`;
/** The list under which a chat keeps what this agent did in requests a stop ended for good, until an answer of the agent was finished with it. */
export const untoldKey = (threadId: string, agentId: string): string => `${UNTOLD}${threadId}:${agentId}`;
/**
 * A lost turn's steps as they are kept for the agent's next answer in the chat. Only which step and how it stood: somebody else may be the next to ask, and may not see what a step was sent or what it answered.
 * The same turn kept twice is one list.
 */
export const untoldOf = (lost: readonly JournalEntry[], key: string): JournalEntry[] =>
  lost.map((e, i) => ({
    threadId: e.threadId,
    turnId: key,
    callId: `${e.turnId}:${String(i).padStart(5, "0")}`,
    name: e.name,
    input: null,
    safety: e.safety,
    state: e.summary === MAY_BE_DONE ? "started" : e.state,
    at: e.at,
  }));
/** What the agent's next answer in the chat is told of a request a stop ended for good. */
export const untoldNote = (entries: readonly JournalEntry[]): string =>
  [
    "The server stopped while you were working on an earlier request in this chat, and that request was not finished. Do not repeat what is already done. This is what you did for it:",
    ...stepLines(entries, (e) => `${e.state === "failed" ? "Failed" : "Done"}: ${e.name}`),
  ].join("\n");
