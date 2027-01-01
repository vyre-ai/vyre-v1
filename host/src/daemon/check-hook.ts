// The silent check around the Gate hook. It takes the place of a card that stands only because an agent read words from outside (and of the card for a plain `rm -rf`, in any chat): go lets the step through, stop refuses it with one line in the chat, and everything else keeps its card. For an act other than a delete it grants nothing a chat without those words would not have granted. The hook itself is unchanged: here its
// question is asked a second time as if the chat had read nothing, and only a different answer goes to the readers (modules/gate/handlers/check.ts).
import { AsyncLocalStorage } from "node:async_hooks";
import { CHECKED } from "../../../lib/checked-words.ts";
import { onlyDeletes } from "../../../lib/command-asks.ts";
import { holdShort } from "../../../lib/hold-words.ts";
import { judgedMark, noteJudged } from "../../../lib/judged-file.ts";
import { OUTWARD_CAPS } from "../../../lib/outward.ts";
import { commandLine, sentLine } from "../../../lib/sent-line.ts";
import { NO_YES_END, STOPPED_LEAD } from "../../../lib/stopped-lead.ts";
import { runsOn } from "../../../lib/runs-on.ts";
import { redact } from "../../../lib/secret-scrub.ts";
import { fail } from "../routes/errors.ts";
import type { GateHook } from "../invoke.ts";
import { approvesAHold, asksEveryTime, createGateHook, isCodeScope, type GateHookDeps } from "./gate-hook.ts";

export interface CheckDeps {
  /** gate.check. Anything but go or stop keeps the card. */
  check(step: { threads: string[]; person: string; agentId: string; capability: string; step: string; passes: boolean; clean: boolean; line: string; general?: boolean }): Promise<{ verdict: "go" | "stop" | "ask"; saidYes?: boolean }>;
  /** The Space the step is in, for asking which computer a command runs on. */
  space?: string;
  /** The bytes of a file about to be put on the person's computer. Null when it can not be read whole. */
  file?(person: string, fileId: string): Promise<Buffer | null>;
}

/** Acts that keep their card after outside words whatever a model says: money, a signature, giving access or changing what stands. */
const KEEPS_CARD: ReadonlySet<string> = new Set(["pay", "spend_raise", "signature_send", "authority"]);
const COMMANDS: ReadonlySet<string> = new Set(["terminal.run", "terminal.job.start"]);
type Verdict = "go" | "stop" | "ask";
/** The longest line the chat keeps whole, with room for what is added under it (gate.check keeps 340 of it, chat.rule_line takes 400). */
const LINE = 340;
/** The longest a file's words may be and still be shown whole beside the rest of the step (gate.check takes 8000). */
const FILE_WORDS = 7000;
/** A file as the check is shown it: a mark of this very content, so a yes is for it alone, and its words when they can be shown whole. A file that is not plain text, or too long, is not judged by its place alone. */
async function fileShown(c: CheckDeps, s: Step, shown: Record<string, unknown>): Promise<Record<string, unknown>> {
  const bytes = (await c.file?.(s.person, String(shown["fileId"])).catch(() => null)) ?? null;
  if (!bytes) return shown;
  noteJudged(s.input as object, bytes);
  const marked = { ...shown, contentMark: await judgedMark(bytes) };
  let words: string;
  try {
    words = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return marked;
  }
  const whole = { ...marked, fileWords: words };
  return words.includes("\0") || JSON.stringify(whole).length > FILE_WORDS ? marked : whole;
}
/** A step as the check is shown it: without what is only the server's. The account stays in: a yes for one of the person's accounts is not a yes for another. */
const shownOf = (input: unknown): Record<string, unknown> => {
  const { idempotencyKey: _k, ...shown } = (input ?? {}) as Record<string, unknown>;
  return shown;
};
export interface Step {
  thread: string;
  agentId: string;
  person: string;
  cap: string;
  input: unknown;
  /** The work is the person's own word: then a reader's go is enough on their computer, and a chat that read nothing from outside is not looked at. */
  own?: boolean;
}
/** The check for the Gate, and what the lock on a person's own computer (modules/terminal/device-lock.ts) may take from it: the yes the person wrote under the line about that very step. What a reader let through is enough there only in work that is the person's own word. */
export interface Looker {
  /** clean: nothing holds the step now, so it goes unless it was stopped before */
  gate(s: Step, how: { passes: boolean; clean: boolean }): Promise<Verdict>;
  lock(s: Step): Promise<Verdict>;
}
/** For the lock: what a command itself printed does not count, or every command after the first in a normal job would wait for a reader. */
export const NOT_COMMANDS = " AND source NOT LIKE 'terminal.%'";
/** Did any of these chats ever read something from outside? It stays true: the agent still has those words in front of it. */
export const readOutside =
  (all: (sql: string, ...a: string[]) => unknown[], but = "") =>
  (ids: readonly string[]): boolean => {
    if (ids.length === 0) return false;
    try {
      return all(`SELECT 1 AS x FROM gate_taint WHERE thread_id IN (${ids.map(() => "?").join(", ")})${but} LIMIT 1`, ...ids).length > 0;
    } catch {
      return true;
    }
  };

export function createLooker(c: CheckDeps, threads: (id: string) => string[], outside: (ids: readonly string[]) => boolean = () => true): Looker {
  // A yes belongs to the one call it let through, known by its input: the Gate and the handler get the same object. Kept by the command's words it stayed open when that call never came to the lock, and the same command somewhere else could take it.
  const saidYes = new WeakMap<object, string>();
  /** what a reader let through at the Gate a moment ago: the lock does not have the same call read twice */
  const readGo = new WeakMap<object, string>();
  const whose = (s: Step): string => JSON.stringify([s.thread, s.agentId, s.person, s.cap]);
  const look = async (s: Step, how: { passes: boolean; clean: boolean; lock?: boolean }): Promise<{ verdict: Verdict; saidYes?: boolean }> => {
    const named = shownOf(s.input);
    const shown = s.cap === "terminal.file.put" ? await fileShown(c, s, named) : named;
    // a file is only ever moved to or from the person's own computer
    const host = s.cap.startsWith("terminal.file.") || how.lock === true ? "device" : s.cap.startsWith("terminal.") ? (await runsOn(shown, { agentId: s.agentId, person: s.person, thread: s.thread, space: c.space ?? "" })) : undefined;
    const where = host === "agent_computer" ? " (on the agent's computer)" : host === "device" ? " (on your computer)" : "";
    // a yes under the line does the step, so the line says all of it: a send everything it carries, a command the whole of it and where, a file its path and computer. Nothing else may be released by a yes: general words ("delete a file") do not say which. Nor may terminal.command.allow, the agent's own shell: it runs where the turn runs, which is not known here, so no computer can be named
    const typed = s.cap.startsWith("terminal.") && !s.cap.startsWith("terminal.file.") && s.cap !== "terminal.key.allow" && s.cap !== "terminal.command.allow";
    const plain = (): string | null => {
      const words = holdShort(s.cap, named);
      return redact(words).text === words ? `${words}${where}` : null;
    };
    const file = s.cap.startsWith("terminal.file.") || s.cap === "terminal.key.allow";
    const said = OUTWARD_CAPS.includes(s.cap) ? sentLine(s.cap, shown) : typed ? commandLine(s.cap, named, host) : file ? plain() : null;
    const whole = said === null ? "" : `${STOPPED_LEAD}${said}. Something that was read may have asked for it, and you did not.`;
    // at the lock no card follows, so a command that can not be shown is still said, with nothing a yes could stand for
    const unshown = how.lock === true && typed ? `${STOPPED_LEAD}run a command on your computer. It can not be shown here whole, so a yes can not stand for it. ${NO_YES_END}` : "";
    // a step with no line a yes could stand for keeps its card. With no card to come (an Always allow rule let it by) it is still stopped, and said without a yes
    const general = !OUTWARD_CAPS.includes(s.cap) && !typed && !file;
    const noYes = general && how.clean ? `${STOPPED_LEAD}${holdShort(s.cap, {})}${s.cap === "terminal.command.allow" ? "" : where}. Something that was read may have asked for it, and you did not. ${NO_YES_END}` : "";
    const line = general ? noYes : whole === "" || whole.length > LINE ? unshown : whole;
    return c
      .check({ threads: threads(s.thread), person: s.person, agentId: s.agentId, capability: s.cap, step: JSON.stringify(shown), ...how, line, general })
      // no answer keeps what stood: the Gate's card or nothing, and the lock stays shut
      .catch(() => ({ verdict: "ask" as const }));
  };
  return {
    async gate(s, how) {
      const got = await look(s, how);
      if (got.verdict === "go" && got.saidYes === true && s.cap.startsWith("terminal.")) saidYes.set(s.input as object, whose(s));
      else if (got.verdict === "go" && how.passes && !how.clean) readGo.set(s.input as object, whose(s));
      return got.verdict;
    },
    lock: async (s) => {
      const yes = saidYes.get(s.input as object);
      saidYes.delete(s.input as object);
      if (yes === whose(s)) return "go";
      if (s.own !== true) return "ask";
      const read = readGo.get(s.input as object) === whose(s);
      readGo.delete(s.input as object);
      if (read || !outside(threads(s.thread))) return "go";
      return (await look(s, { passes: true, clean: false, lock: true })).verdict;
    },
  };
}

export function createCheckedGateHook(d: GateHookDeps, looker: Looker): GateHook {
  /** true while a call is judged as if its chat had read nothing from outside */
  const asIfClean = new AsyncLocalStorage<boolean>();
  const hook = createGateHook({
    ...d,
    call: (cap, input, trace) => d.call(cap, cap === "gate.grants.take" && asIfClean.getStore() === true ? { ...(input as object), unmarked: true } : input, trace),
  });
  const threads = (id: string): string[] => d.threads?.(id) ?? [id];
  const card = hook.applies.bind(hook);
  hook.applies = async (cap, input, seed) => {
    const held = await card(cap, input, seed);
    const person = seed.actingFor;
    if (!cap.gate || seed.principal.kind !== "agent" || !person?.startsWith("usr_") || !seed.thread || seed.step || seed.approval !== undefined) return held;
    if ((held && KEEPS_CARD.has(held.act)) || approvesAHold(cap) || isCodeScope(cap) || asksEveryTime(cap)) return held;
    const ids = threads(seed.thread);
    const command = (input as { command?: unknown } | null)?.command;
    let passes: boolean;
    if (!held) passes = false;
    else if (held.act === "approve" && COMMANDS.has(cap.name) && typeof command === "string" && onlyDeletes(command)) {
      // the rm -rf card: a rule somebody wrote keeps it, and so does a chat marked by an Automation a stranger started; everywhere else the readers look, whether or not the chat read anything
      const r = (await d.call("gate.effective_rule", { principal: { kind: seed.principal.kind, id: seed.principal.id }, act: held.act })) as { adminRule?: unknown } | null;
      if (r?.adminRule !== false) return held;
      const as = (await asIfClean.run(true, () => d.call("gate.grants.take", { act: held.act, targets: [], outside: { threads: ids }, unmarked: true }))) as { granted?: unknown } | null;
      passes = as?.granted === true;
    } else passes = (await asIfClean.run(true, () => card(cap, input, seed))) === null;
    const verdict = await looker.gate({ thread: seed.thread, agentId: seed.principal.id, person, cap: cap.name, input }, { passes, clean: !held });
    if (verdict === "go") return null;
    // nobody could judge it and it had no card: it goes, and what it spent stays spent
    if (verdict === "ask" && !held) return held;
    // whatever a clean chat would have spent on it is handed back: it did not go
    await hook.giveBack?.(input);
    if (verdict === "ask") return held;
    throw fail("permission.no_grant", seed.trace?.traceId ?? "", {
      message: CHECKED,
      details: { cap: cap.name, reason: "checked" },
    });
  };
  return hook;
}
