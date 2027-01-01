// A swarm (team/v1 design 38): one job over a list. A person presses Start once; the engine then keeps the queue, starts helpers in waves under one count and one money ceiling, and wakes the lead once at
// the end. All state is in engine_swarm*, so a restart goes on. Every outside step is injected, and every check-then-write on the rows has no await inside it.
import { mintId } from "../../lib/ids.ts";
import { failedBody, oneLineTitle, parentBody } from "../../lib/helper-result.ts";
import type { EngineAgentPost } from "../../host/src/seams/engine.ts";
import type { InTurn } from "./word.ts";
import type { Db } from "./projections.ts";

export interface SwarmDeps {
  db: Db;
  now: () => number;
  /** As the person when `as` is given, else the server's own call. */
  call: (cap: string, input: unknown, as?: string) => Promise<unknown>;
  /** chat.helper.start with the agent as the principal, for the person who pressed Start. */
  start: (agentId: string, actingFor: string, input: { threadId: string; title: string; instruction: string; idempotencyKey: string }) => Promise<unknown>;
  post: (agentId: string, post: EngineAgentPost) => Promise<unknown>;
  /** Is the Space's month limit used up? Throws when it cannot be read. A project's budget is held by the budget door at every step. */
  monthOver: () => Promise<boolean>;
  keep: (messageId: string, threadId: string, by: InTurn) => void;
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
}

export interface Swarm {
  id: string;
  threadId: string;
  agentId: string;
  asker: string;
  title: string;
  instruction: string;
  items: string[];
  perHelper: number;
  atOnce: number;
  maxMicros: number | null;
  maxHelpers: number;
  taskId: string | null;
  state: "asked" | "running" | "done" | "stopped" | "cancelled";
  why: string | null;
  reported: boolean;
}
export interface Helper {
  /** it already changed something, so its part is never run a second time */
  acted?: boolean;
  id: string;
  swarmId: string;
  n: number | null;
  title: string;
  threadId: string | null;
  state: string;
  words: string | null;
  word: InTurn | undefined;
}

type Row = Record<string, unknown>;
const opt = (v: unknown): string | null => (typeof v === "string" ? v : null);
const swarmOf = (r: Row): Swarm => ({
  id: String(r["id"]),
  threadId: String(r["thread_id"]),
  agentId: String(r["agent_id"]),
  asker: String(r["asker"]),
  title: String(r["title"]),
  instruction: String(r["instruction"]),
  items: JSON.parse(String(r["items_json"])) as string[],
  perHelper: Number(r["per_helper"]),
  atOnce: Number(r["at_once"]),
  maxMicros: typeof r["max_micros"] === "number" ? r["max_micros"] : null,
  maxHelpers: Number(r["max_helpers"]),
  taskId: opt(r["task_id"]),
  state: String(r["state"]) as Swarm["state"],
  why: opt(r["why"]),
  reported: Number(r["reported"]) === 1,
});
const helperOf = (r: Row): Helper => ({
  id: String(r["id"]),
  swarmId: String(r["swarm_id"]),
  n: typeof r["n"] === "number" ? r["n"] : null,
  title: String(r["title"]),
  threadId: opt(r["thread_id"]),
  state: String(r["state"]),
  words: opt(r["words"]),
  acted: Number(r["acted"] ?? 0) === 1,
  word: typeof r["word_json"] === "string" ? (JSON.parse(r["word_json"]) as InTurn) : undefined,
});

export const all = (db: Db, sql: string, ...args: unknown[]): Row[] => db.all(sql, ...args) as Row[];
export const findSwarm = (db: Db, id: string): Swarm | undefined => all(db, "SELECT * FROM engine_swarm WHERE id = ?", id).map(swarmOf)[0];
export const swarmsOf = (db: Db, threadId: string): Swarm[] => all(db, "SELECT * FROM engine_swarm WHERE thread_id = ? ORDER BY at DESC", threadId).map(swarmOf);
export const helpersOf = (db: Db, swarmId: string): Helper[] => all(db, "SELECT h.*, EXISTS (SELECT 1 FROM engine_thread_acted a WHERE a.thread_id = h.thread_id) AS acted FROM engine_swarm_helper h WHERE h.swarm_id = ? ORDER BY h.at, h.id", swarmId).map(helperOf);
export const live = (h: Helper): boolean => h.state === "starting" || h.state === "running";

export const batchCount = (items: number, perHelper: number): number => Math.ceil(items / perHelper);
/** Every helper the swarm may ever start: one and a second try for each part of the list, and what their own helpers take of that. */
export const helperCap = (items: number, perHelper: number): number => 2 * batchCount(items, perHelper);

export type Batch = "done" | "busy" | "gone" | "waiting";
export function batchesOf(s: Swarm, helpers: Helper[]): Batch[] {
  return Array.from({ length: batchCount(s.items.length, s.perHelper) }, (_, n) => {
    const mine = helpers.filter((h) => h.n === n);
    if (mine.some((h) => h.state === "done")) return "done";
    if (mine.some(live)) return "busy";
    // a helper a person stopped is not tried again, nor one that already changed something; one that failed or was lost is, once
    return mine.some((h) => h.state === "stopped" || h.acted) || mine.length >= 2 ? "gone" : "waiting";
  });
}

function nextBatch(s: Swarm, helpers: Helper[]): number | null {
  if (s.state !== "running" || helpers.length >= s.maxHelpers || helpers.filter((h) => h.n !== null && live(h)).length >= s.atOnce) return null;
  const n = batchesOf(s, helpers).indexOf("waiting");
  return n < 0 ? null : n;
}

export const instructionFor = (s: Swarm, n: number): string =>
  `${s.instruction}\n\nDo this for each item below (part ${n + 1} of ${batchCount(s.items.length, s.perHelper)}). Report every item by its name.\n` +
  s.items.slice(n * s.perHelper, (n + 1) * s.perHelper).map((i) => `- ${i}`).join("\n");

const titleFor = (s: Swarm, n: number, second: boolean): string => `${s.title} (part ${n + 1}${second ? ", second try" : ""})`;

/** What the member helpers and their own helpers have spent, in micros. */
export async function spent(d: SwarmDeps, s: Swarm): Promise<number> {
  const members = helpersOf(d.db, s.id).flatMap((h) => (h.threadId === null ? [] : [h.threadId]));
  const threads = [...members];
  for (const threadId of members) {
    const under = (await d.call("chat.helpers.list", { threadId }, s.asker)) as { helpers: Array<{ threadId: string }> };
    threads.push(...under.helpers.map((h) => h.threadId));
  }
  if (threads.length === 0) return 0;
  const marks = threads.map(() => "?").join(", ");
  return Number(all(d.db, `SELECT COALESCE(SUM(cost_micros), 0) AS n FROM engine_usage WHERE thread_id IN (${marks})`, ...threads)[0]?.["n"] ?? 0);
}

/** Which account pays, and whether it measures money. */
export async function payer(d: SwarmDeps, threadId: string, agentId: string, asker: string): Promise<{ name: string; plan: boolean } | undefined> {
  try {
    const { accountRef } = (await d.call("engine.account.resolve", { threadId, agentId, dry: true }, asker)) as { accountRef?: string };
    const { accounts } = (await d.call("engine.accounts.list", {}, asker)) as { accounts: Array<{ ref: string; kind: string; title: string }> };
    const a = accounts.find((x) => x.ref === accountRef);
    return a ? { name: a.title, plan: a.kind === "subscription" } : undefined;
  } catch {
    return undefined;
  }
}

/** Why no further helper may start, if so. What cannot be read counts as used up. */
export async function overLimit(d: SwarmDeps, s: Swarm): Promise<"ceiling" | "month" | "unread" | "paid" | undefined> {
  try {
    if (s.maxMicros === null && !(await payer(d, s.threadId, s.agentId, s.asker))?.plan) return "paid";
    if (s.maxMicros !== null && (await spent(d, s)) >= s.maxMicros) return "ceiling";
    return (await d.monthOver()) ? "month" : undefined;
  } catch (e) {
    d.log?.("a swarm's spend could not be read", { swarmId: s.id, error: e instanceof Error ? e.message : String(e) });
    return "unread";
  }
}

export const halt = (d: SwarmDeps, id: string, why: string): void => {
  d.db.run("UPDATE engine_swarm SET state = 'stopped', why = ? WHERE id = ? AND state = 'running'", why, id);
};

/** A deleted or closed chat takes its swarm with it: nothing waiting starts. What cannot be asked counts as still there, and the start is refused by the chat itself. */
async function gone(d: SwarmDeps, s: Swarm): Promise<boolean> {
  const at = (await d.call("threads.open_state", { threadId: s.threadId }).catch((e: unknown) => void d.log?.("a swarm could not ask about its chat", { swarmId: s.id, error: e instanceof Error ? e.message : String(e) }))) as { exists?: boolean; closed?: boolean } | undefined;
  return at?.exists === false || at?.closed === true;
}

/** Start helpers while there is room, then report if nothing is left. Safe to call at any time and more than once. */
export async function advance(d: SwarmDeps, id: string): Promise<void> {
  let refused = 0;
  for (;;) {
    const s = findSwarm(d.db, id);
    if (!s || nextBatch(s, helpersOf(d.db, id)) === null) break;
    if (await gone(d, s)) {
      halt(d, id, "stop");
      break;
    }
    const over = await overLimit(d, s);
    if (over) {
      halt(d, id, over);
      break;
    }
    // read again after the wait: another advance may have taken the place
    const now = findSwarm(d.db, id)!;
    const helpers = helpersOf(d.db, id);
    const n = nextBatch(now, helpers);
    if (n === null) break;
    const key = mintId("swh", d.now());
    const title = titleFor(now, n, helpers.some((h) => h.n === n));
    d.db.run("INSERT INTO engine_swarm_helper (id, swarm_id, n, title, state, claimed, at) VALUES (?, ?, ?, ?, 'starting', 0, ?)", key, id, n, title, d.now());
    try {
      const out = (await d.start(now.agentId, now.asker, { threadId: now.threadId, title, instruction: instructionFor(now, n), idempotencyKey: `swarm:${key}` })) as { helper?: { threadId?: string } };
      const threadId = out.helper?.threadId;
      if (threadId === undefined) throw new Error("the helper has no chat");
      d.db.run("UPDATE engine_swarm_helper SET thread_id = ? WHERE id = ?", threadId, key);
      d.db.run("UPDATE engine_swarm_helper SET state = 'running' WHERE id = ? AND state = 'starting'", key);
      refused = 0;
      // Stop was pressed while it was starting
      if (helpersOf(d.db, id).find((h) => h.id === key)?.state === "stopped") await d.call("engine.stop_all", { threadId }, now.asker);
    } catch (e) {
      d.log?.("a swarm helper could not be started", { swarmId: id, error: e instanceof Error ? e.message : String(e) });
      d.db.run("UPDATE engine_swarm_helper SET state = 'failed' WHERE id = ? AND state = 'starting'", key);
      // whatever refuses every start would refuse the whole list
      if (++refused >= 3) halt(d, id, "start");
    }
  }
  await finish(d, id);
}

const WHY: Record<string, string> = {
  ceiling: "It reached its money limit.",
  month: "The monthly limit of the Space is used up.",
  unread: "Its spend could not be read, so it stopped to be safe.",
  paid: "It was started on a plan, and a plan no longer pays. No money limit was set, so it stopped.",
  start: "Its helpers could not be started.",
};
const REPORT_ROOM = 50_000;
const ACTED = "It had already changed or sent something, so it was not tried again. Do not redo it: tell the person, who can check what was done and ask for this part again.";

async function finish(d: SwarmDeps, id: string): Promise<void> {
  const s = findSwarm(d.db, id);
  if (!s || s.state === "asked" || s.state === "cancelled" || s.reported) return;
  const helpers = helpersOf(d.db, id);
  if (helpers.some((h) => h.n !== null && live(h)) || nextBatch(s, helpers) !== null) return;
  d.db.run("UPDATE engine_swarm SET state = 'done' WHERE id = ? AND state = 'running'", id);
  // a person who pressed Stop does not want the lead woken
  if (s.why === "stop") return;
  d.db.run("UPDATE engine_swarm SET reported = 1 WHERE id = ?", id);
  try {
    await report(d, s, helpers);
  } catch (e) {
    d.db.run("UPDATE engine_swarm SET reported = 0 WHERE id = ?", id);
    d.log?.("a swarm's report could not be posted", { swarmId: id, error: e instanceof Error ? e.message : String(e) });
  }
}

/** One post for the whole swarm: a job result the lead wakes for, every part's words framed as a helper's. */
async function report(d: SwarmDeps, s: Swarm, helpers: Helper[]): Promise<void> {
  const batches = batchesOf(s, helpers);
  const done = batches.filter((b) => b === "done").length;
  const head = `The swarm "${oneLineTitle(s.title)}" is over: ${done} of ${batches.length} parts done.${s.why ? ` ${WHY[s.why] ?? ""}` : ""}`;
  const room = Math.max(100, Math.floor(REPORT_ROOM / batches.length));
  const sections = batches.map((b, n) => {
    const tries = helpers.filter((h) => h.n === n);
    const h = tries.find((x) => x.state === "done") ?? tries[tries.length - 1];
    const name = `Part ${n + 1}, items ${n * s.perHelper + 1} to ${Math.min((n + 1) * s.perHelper, s.items.length)}`;
    if (!h) return `${name}: not started.`;
    const words = (h.words ?? "").slice(0, room);
    if (b === "done") return parentBody(name, words);
    return tries.some((x) => x.acted) ? `${failedBody(name, words)}\n${ACTED}` : failedBody(name, words);
  });
  const members = helpers.filter((h) => h.n !== null && h.threadId !== null);
  const member = members.find((h) => h.state === "done") ?? members[0];
  const clientId = `msg_swm${s.id.replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  for (const h of helpers) if (h.word) d.keep(clientId, s.threadId, h.word);
  const words = [head, ...sections].join("\n\n");
  await d.post(s.agentId, {
    actingFor: s.asker,
    threadId: s.threadId,
    ...(member ? { from: member.threadId! } : {}),
    body: member ? "A swarm is over." : head,
    mentions: [],
    clientId,
    blocks: member
      ? [{ type: "helper", v: 1, data: { threadId: member.threadId, parentThreadId: s.threadId, title: s.title, status: done === batches.length ? "done" : "failed", agentId: s.agentId, path: [], words } }]
      : [],
  });
}

/**
 * A helper of some chat ended. True: it is a swarm's, and no line of its own goes to the chat. A helper can end before its start has returned, so an unbound row is found by its title.
 */
export async function ended(
  d: SwarmDeps,
  e: { threadId: string; parentThreadId: string; title: string; state: "done" | "failed" | "lost"; text: string; word?: InTurn | undefined },
): Promise<boolean> {
  const row = all(
    d.db,
    `SELECT h.* FROM engine_swarm_helper h JOIN engine_swarm s ON s.id = h.swarm_id
      WHERE (h.thread_id = ? AND h.n IS NOT NULL) OR (h.thread_id IS NULL AND h.n IS NOT NULL AND s.thread_id = ? AND h.title = ?) ORDER BY h.at DESC LIMIT 1`,
    e.threadId,
    e.parentThreadId,
    e.title,
  ).map(helperOf)[0];
  if (!row) return false;
  const s = findSwarm(d.db, row.swarmId)!;
  // a later turn of a finished member is an ordinary helper turn once the swarm is over
  if (!live(row)) return s.state === "running" || row.state === "stopped";
  const words = e.state === "lost" ? "The server restarted while it worked. It may have done part of it." : e.text;
  d.db.run(
    "UPDATE engine_swarm_helper SET state = ?, thread_id = ?, words = ?, word_json = ? WHERE id = ?",
    e.state === "done" ? "done" : "failed",
    e.threadId,
    words,
    e.word ? JSON.stringify(e.word) : null,
    row.id,
  );
  await advance(d, row.swarmId);
  return true;
}

/** Is work of this chat still under way: a turn, a queued message, a parked call, or helpers of its own? */
async function working(d: SwarmDeps, threadId: string, asker: string): Promise<boolean> {
  const busy = all(
    d.db,
    `SELECT 1 FROM engine_thread_queue WHERE thread_id = ?1 AND state IN ('queued', 'running', 'stopping', 'paused')
     UNION ALL SELECT 1 FROM engine_turns WHERE thread_id = ?1 AND state IN ('queued', 'running', 'stopping', 'waiting', 'paused')
     UNION ALL SELECT 1 FROM engine_waits WHERE thread_id = ?1 LIMIT 1`,
    threadId,
  );
  if (busy.length > 0) return true;
  const own = (await d.call("engine.helpers.status", { threadId }, asker).catch(() => ({ helpers: [] }))) as { helpers?: Array<{ state?: string }> };
  return own.helpers?.some((h) => h.state === "working" || h.state === "needs_you") === true;
}

/** A member's turn was cancelled with nothing else of it left: stopped by a person it stays stopped, else it counts as a failed try. */
export async function cancelled(d: SwarmDeps, threadId: string, byPerson: boolean): Promise<void> {
  const row = all(d.db, "SELECT * FROM engine_swarm_helper WHERE thread_id = ? AND n IS NOT NULL", threadId).map(helperOf)[0];
  if (!row || !live(row)) return;
  const s = findSwarm(d.db, row.swarmId)!;
  if (await working(d, threadId, s.asker)) return;
  d.db.run("UPDATE engine_swarm_helper SET state = ? WHERE id = ? AND state IN ('starting', 'running')", byPerson ? "stopped" : "failed", row.id);
  await advance(d, row.swarmId);
}

/** One Stop: the running members are stopped with their own helpers, and nothing waiting starts. */
export async function stopSwarm(d: SwarmDeps, id: string): Promise<boolean> {
  const s = findSwarm(d.db, id);
  if (!s) return false;
  if (s.state === "asked") {
    d.db.run("UPDATE engine_swarm SET state = 'cancelled', why = 'stop' WHERE id = ?", id);
    return true;
  }
  const running = helpersOf(d.db, id).filter((h) => h.n !== null && live(h));
  if (s.state !== "running" && running.length === 0) return false;
  d.db.run("UPDATE engine_swarm SET state = 'stopped', why = 'stop' WHERE id = ?", id);
  d.db.run("UPDATE engine_swarm_helper SET state = 'stopped' WHERE swarm_id = ? AND state IN ('starting', 'running')", id);
  for (const h of running)
    if (h.threadId !== null)
      await d.call("engine.stop_all", { threadId: h.threadId }, s.asker).catch((e: unknown) =>
        d.log?.("a swarm helper could not be stopped", { swarmId: id, error: e instanceof Error ? e.message : String(e) }),
      );
  return true;
}

/** The task that asked for Start changed. Only the person it was put to finishing it starts the swarm; dismissed, it is cancelled. */
export async function answered(d: SwarmDeps, event: { taskId: string; to: string }): Promise<string | null> {
  const s = all(d.db, "SELECT * FROM engine_swarm WHERE task_id = ? AND state = 'asked'", event.taskId).map(swarmOf)[0];
  if (!s) return null;
  if (event.to === "canceled") {
    d.db.run("UPDATE engine_swarm SET state = 'cancelled' WHERE id = ? AND state = 'asked'", s.id);
    return s.id;
  }
  if (event.to !== "done") return null;
  // the event says only that the task is done: its history says who finished it
  const history = (await d.call("tasks.history", { taskId: event.taskId }, s.asker)) as { entries?: Array<{ type?: string; by?: string }> };
  const finished = (history.entries ?? []).filter((x) => x.type === "transitioned:done" || x.type === "completed").pop();
  if (finished?.by !== s.asker) return null;
  d.db.run("UPDATE engine_swarm SET state = 'running' WHERE id = ? AND state = 'asked'", s.id);
  await advance(d, s.id);
  return s.id;
}

/** After a restart: a helper whose start was cut, or whose work is gone, counts as one failed try, and every open swarm goes on. */
export async function recover(d: SwarmDeps): Promise<void> {
  const open = all(d.db, "SELECT * FROM engine_swarm WHERE state = 'running' OR (state IN ('stopped', 'done') AND reported = 0 AND why IS NOT 'stop')").map(swarmOf);
  for (const s of open) {
    for (const h of helpersOf(d.db, s.id).filter((x) => x.n !== null && live(x))) {
      if (h.state === "running" && h.threadId !== null && (await working(d, h.threadId, s.asker))) continue;
      d.db.run("UPDATE engine_swarm_helper SET state = 'failed', words = ? WHERE id = ? AND state IN ('starting', 'running')", "The server restarted while it worked.", h.id);
    }
    await advance(d, s.id);
  }
}

/**
 * May this chat.helper.start go past the chat's turn limit? Yes for the helper a running swarm is starting right now (once), and for a member's own helper while the swarm has a place and money left.
 */
export async function claim(d: SwarmDeps, q: { threadId: string; title: string; instruction: string; key?: string | undefined }): Promise<{ covered: boolean; refused?: string }> {
  const no = (refused: string): { covered: false; refused: string } => ({ covered: false, refused });
  if (q.key?.startsWith("swarm:")) {
    const row = all(d.db, "SELECT * FROM engine_swarm_helper WHERE id = ? AND state = 'starting' AND claimed = 0", q.key.slice(6)).map(helperOf)[0];
    const s = row ? findSwarm(d.db, row.swarmId) : undefined;
    if (!row || row.n === null || !s || s.state !== "running" || s.threadId !== q.threadId || row.title !== q.title || instructionFor(s, row.n).trim() !== q.instruction)
      return no("That is not a helper a running swarm is starting.");
    d.db.run("UPDATE engine_swarm_helper SET claimed = 1 WHERE id = ?", row.id);
    return { covered: true };
  }
  const member = all(d.db, "SELECT * FROM engine_swarm_helper WHERE thread_id = ? AND n IS NOT NULL", q.threadId).map(helperOf)[0];
  if (!member || !live(member)) return { covered: false };
  const s = findSwarm(d.db, member.swarmId)!;
  if (s.state !== "running") return no("The swarm you work in is over, so it starts no more helpers. Do the work yourself.");
  const over = await overLimit(d, s);
  if (over) return no(`${WHY[over]} Do the work yourself.`);
  const helpers = helpersOf(d.db, s.id);
  // every part of the list not yet started keeps its place
  const unstarted = batchesOf(s, helpers).filter((_, n) => !helpers.some((h) => h.n === n)).length;
  if (helpers.length + unstarted >= s.maxHelpers) return no("This swarm has no place left for another helper. Do the work yourself.");
  d.db.run("INSERT INTO engine_swarm_helper (id, swarm_id, title, state, claimed, at) VALUES (?, ?, ?, 'sub', 1, ?)", mintId("swh", d.now()), s.id, q.title, d.now());
  return { covered: true };
}
