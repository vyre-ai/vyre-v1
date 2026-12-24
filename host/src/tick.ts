// What the bare `changed` tick says about a batch of events: whether there is anything to re-read, and whether it is only work moving.
/** What a screen says about itself changes nothing anyone looks at. */
const CHANGES_NOTHING_ON_SCREEN: ReadonlySet<string> = new Set(["client_log.uploaded"]);
/** Work moving: a task, a chat, a turn, a run, a goal or a note about one, and what goes on around them. Nothing a person set up changes with it. */
const WORK = /^(task|thread|turn|run|goal|notification)\./;
const ALSO_WORK: ReadonlySet<string> = new Set(["message.created", "memory.captured", "vault.used", "agent.engaged", "agent.disengaged", "agent.seen", "agent.task_finished", "agent.job_queued", "agent.job_taken"]);
/** A new task or chat is also entered in the list of all things; anything else entered there may be a thing a person set up. */
const WORK_THINGS: ReadonlySet<unknown> = new Set(["task", "thread"]);

interface Seen {
  type: string;
  seq: number;
  payload?: unknown;
}

const isWork = (e: Seen): boolean =>
  WORK.test(e.type) || ALSO_WORK.has(e.type) || (e.type === "resource.created" && WORK_THINGS.has((e.payload as { type?: unknown } | null | undefined)?.type));

/** The tick for these events, or null when no screen needs one. `work` is only there when EVERY event that matters is work. */
export function tickFor(events: readonly Seen[]): { t: "changed"; seq: number; work?: true } | null {
  const seen = events.filter((e) => !CHANGES_NOTHING_ON_SCREEN.has(e.type));
  const last = seen.at(-1);
  if (!last) return null;
  return { t: "changed", seq: last.seq, ...(seen.every(isWork) ? { work: true as const } : {}) };
}
