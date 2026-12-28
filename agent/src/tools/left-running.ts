// A terminal command that goes on while its agent does something else. Two ways in: the model asked for it (`background: true`: waited for a few seconds, then left running), or a person moved it while it ran
// (Send now, Move to background). Either way the call answers at once with the id of the row that stands for the command, and that row ends when the command does. The call itself is the ordinary one:
// same permissions, same Gate, same Vault scrubbing.
import { HostError } from "../../../host/src/routes/errors.ts";
import type { CtxSeed, Invoke } from "../../../host/src/invoke.ts";
import { randomHex } from "../../../kernel/src/log/hash.ts";
import { forgetLeft, forgetMoved, noteLeft, noteMoved } from "../../../lib/moved-commands.ts";
import type { BackgroundPort } from "./call.ts";
import type { ToolCtx, ToolDef } from "./types.ts";

type Answer = Awaited<ReturnType<Invoke>>;
type Outcome = { ok: boolean; summary: string; code?: string; held?: boolean };
type Start = (extra: Partial<CtxSeed>) => ReturnType<Invoke>;
export type Ran = { answer: Answer } | { left: { started: true; runId: string; message: string } };

const HOW_TO_WAIT =
  "It is still running in its tab and will go on. Nothing tells you when it ends. To wait without spending anything, call wait_for with on {event: run.node_ended, filter: {runId}} using this runId and a short note to yourself: you are woken once, with the exit and how long it took. Until then its tab is busy: give your next command another tab (session), or it waits behind this one. ";
const ASKED = `${HOW_TO_WAIT}To also stop at a line it prints, run it with untilLine and wait on {any: [run.node_ended, terminal.line_matched]} with the same runId filter. Read what it printed with terminal_read or terminal_log_read.`;
const MOVED = `The person moved this command to the background. ${HOW_TO_WAIT}Read what it printed with terminal_read or terminal_log_read. Do not run it again.`;

interface Waiting {
  threadId: string;
  agentId: string;
  asker: string;
  move(): Promise<string | null>;
}
/** Which commands: of one agent, or only those of turns this person asked for. */
export interface Whose {
  agentId?: string;
  askedBy?: string;
}
const waiting = new Set<Waiting>();
const inChat = (threadId: string, of: Whose): Waiting[] =>
  [...waiting].filter(
    (w) =>
      w.threadId === threadId &&
      (of.agentId === undefined || w.agentId === of.agentId) &&
      (of.askedBy === undefined || w.asker === of.askedBy),
  );

/** How many commands an agent of this chat is waiting for now. */
export const commandsRunning = (threadId: string, of: Whose = {}): number => inChat(threadId, of).length;

/** Move every command an agent of this chat waits for to the background. Answers with the rows that stand for them; empty when there was nothing to move. Who may ask is the caller's to check. */
export async function moveCommands(threadId: string, of: Whose = {}): Promise<string[]> {
  const ids = await Promise.all(inChat(threadId, of).map((w) => w.move()));
  return ids.filter((id): id is string => id !== null);
}

/** The row ends when the command does, whoever still listens. */
function endWith(port: BackgroundPort, runId: string, pending: ReturnType<Invoke>): void {
  const end = (o: Outcome): void => void port.end(runId, o);
  pending.then(
    (r) => end(outcomeOf(r)),
    (e: unknown) => end(failure(e)),
  );
}

/** The model asked to leave it running. The row is made first and names the call (seed.run), so a Stop on it reaches the command. */
export async function runLeft(port: BackgroundPort, ctx: ToolCtx, t: ToolDef, start: Start, input?: unknown): Promise<Ran> {
  const node = await port.begin(ctx, t, input).catch(() => null);
  if (!node) return runMovable(port, ctx, t, start, input);
  noteLeft(node.runId);
  const pending = start({ run: node.runId });
  const finish = (): void => forgetLeft(node.runId);
  pending.then(finish, finish);
  endWith(port, node.runId, pending);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((ok) => {
    timer = setTimeout(() => ok(null), port.graceMs);
    timer.unref?.();
  });
  try {
    const early = await Promise.race([pending, late]);
    return early === null ? { left: { started: true, runId: node.runId, message: ASKED } } : { answer: early };
  } finally {
    clearTimeout(timer);
  }
}

/** An ordinary command: waited for to its end, unless a person moves it first. */
export async function runMovable(port: BackgroundPort, ctx: ToolCtx, t: ToolDef, start: Start, input?: unknown): Promise<Ran> {
  // a mark of its own: the commands of one turn share a trace, and a Stop must reach this one only
  const span = randomHex(8);
  const pending = start({ trace: { traceId: ctx.trace?.traceId ?? randomHex(16), spanId: span } });
  let over = false;
  const finish = (): void => {
    over = true;
    forgetMoved(span);
  };
  pending.then(finish, finish);
  let tellMoved!: (runId: string) => void;
  const moved = new Promise<string>((ok) => (tellMoved = ok));
  const begin = async (): Promise<string | null> => {
    const node = await port.begin(ctx, t, input).catch(() => null);
    if (!node) return null;
    endWith(port, node.runId, pending);
    if (over) return null; // it ended while its row was made: the agent has its result
    noteMoved(span, node.runId);
    tellMoved(node.runId);
    return node.runId;
  };
  let asked: Promise<string | null> | undefined;
  const me: Waiting = {
    threadId: ctx.thread.threadId,
    agentId: ctx.agentId,
    asker: ctx.asker,
    move: () =>
      (asked ??= begin().then((id) => {
        if (id === null) asked = undefined; // no row could be made: it may be tried again
        return id;
      })),
  };
  waiting.add(me);
  try {
    const first = await Promise.race([pending.then((answer) => ({ answer })), moved.then((runId) => ({ runId }))]);
    return "answer" in first ? first : { left: { started: true, runId: first.runId, message: MOVED } };
  } finally {
    waiting.delete(me);
  }
}

const failure = (e: unknown): Outcome => ({
  ok: false,
  summary: e instanceof HostError ? e.error.message : "The command could not finish.",
  code: e instanceof HostError ? e.error.code : "internal.unexpected",
});

/** How a background command ended, in words for the node: the exit code and how long, or why it did not finish. */
function outcomeOf(r: { status: string; output?: unknown }): {
  ok: boolean;
  summary: string;
  code?: string;
  held?: boolean;
} {
  if (r.status !== "ok")
    return { ok: false, held: true, summary: "Not started yet: it waits for a person's approval and starts when allowed. Do not say it runs." };
  const o = (r.output ?? {}) as { exitCode?: number | null; durationMs?: number };
  const mins = typeof o.durationMs === "number" ? Math.max(1, Math.round(o.durationMs / 60_000)) : undefined;
  const took = mins === undefined ? "" : mins < 2 ? " after about a minute" : ` after ${mins} minutes`;
  if (o.exitCode === 0) return { ok: true, summary: `Finished, exit 0${took}.` };
  return {
    ok: false,
    summary:
      o.exitCode === null || o.exitCode === undefined
        ? `It ended without an exit code${took}.`
        : `It ended with exit ${o.exitCode}${took}.`,
    code: "terminal.nonzero_exit",
  };
}
