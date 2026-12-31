// A routine never runs with words its owner has not agreed to, and nobody keeps a running routine on an agent they may no longer use.
//   handed on     it arrives switched off; one item in Needs you shows its new owner all of it, and their own press switches it on.
//   handed back   untouched it is as it was; changed it is off, and the item shows the words now and before.
//   agent lost    it is switched off, and the item offers to delete it.
// A door only writes down which item is wanted. The server makes the item (makeItems), so nobody who hands a routine on can change the words on it.
import { cronWords } from "../../lib/flow-sentence.ts";
import { rightToSave, sameBody } from "../../lib/routine-right.ts";
import type { RoutineBody, RoutineRight } from "../../lib/routine-right.ts";
import { clockName } from "../../lib/routine-cron.ts";
import { visibleText } from "../../lib/visible-text.ts";
import { agentBy, ensure, isPrivateAgent, mintId, nextTime, raise, routineBy, routineOut, tolerant } from "./projections.ts";
import type { AgentRec, AgentsCtx, Db, RoutineRec } from "./projections.ts";
import { itemOnce } from "../../lib/item-once.ts";
import { closeOpen } from "./routine-fired.ts";
import { forgetSelfPause } from "./routine-guard.ts";
import { applyWake, mirrorFromWake, wantOf } from "./routine-wake.ts";

type Row = Record<string, unknown>;
const GIVE_UP_MS = 24 * 60 * 60_000;

// ---- what it was when it left ---------------------------------------------------------------------------------------------------------------------------

interface Was {
  body?: RoutineBody;
  enabled: boolean;
  touched: boolean;
  waiting: boolean;
}
const bodyOf = (r: RoutineRec): RoutineBody => {
  const { title, cron, at, tz, prompt, channelId, kind, watch } = routineOut(r) as RoutineBody;
  return { title, cron, at, tz, prompt, channelId, kind, watch };
};
export function wasOf(db: Db, routineId: string): Was | undefined {
  const r = (db.all("SELECT * FROM agents_routine_was WHERE routineId = ?", routineId) as Row[])[0];
  if (!r) return undefined;
  return {
    ...(typeof r["bodyJson"] === "string" ? { body: JSON.parse(r["bodyJson"]) as RoutineBody } : {}),
    enabled: Number(r["enabled"]) === 1,
    touched: Number(r["touched"]) === 1,
    waiting: Number(r["waiting"]) === 1,
  };
}
export const isWaiting = (db: Db, routineId: string): boolean => wasOf(db, routineId)?.waiting === true;

/** Called before the first hand-over is written: a second one keeps what the first remembered, and so does one that came back changed and still waits. */
export function remember(db: Db, r: RoutineRec): void {
  if (isWaiting(db, r.id)) return;
  db.run(
    "INSERT OR REPLACE INTO agents_routine_was (routineId, bodyJson, enabled) VALUES (?, ?, ?)",
    r.id,
    JSON.stringify(bodyOf(r)),
    r.enabled ? 1 : 0,
  );
}
/** It goes to somebody new: "came back changed" was about the one who hands it on. */
export function passedOn(db: Db, routineId: string): void {
  db.run("UPDATE agents_routine_was SET waiting = 0 WHERE routineId = ?", routineId);
}
export function forgetHanded(db: Db, routineId: string): void {
  db.run("DELETE FROM agents_routine_was WHERE routineId = ?", routineId);
  db.run("UPDATE agents_routine_ask SET state = 'drop' WHERE routineId = ?", routineId);
}

/** The right a save needs. Words that came back changed are nobody's yet: running them needs the right to change the agent, running the owner's own old words does not. */
export function rightFor(db: Db, input: RoutineBody, kept: RoutineRec | null): RoutineRight {
  const was = kept ? wasOf(db, kept.id) : undefined;
  if (!kept || !was?.waiting) return rightToSave(input, kept ? routineOut(kept) : null);
  if (was.body && sameBody(input, was.body)) return "use";
  return input.enabled === false && sameBody(input, routineOut(kept)) ? "view" : "edit";
}

/** Its owner saved it: they have the words in hand, so the item is no longer needed. `right` is what the save was allowed on. */
export function noteSaved(db: Db, routineId: string, right: RoutineRight): void {
  db.run("UPDATE agents_routine_ask SET state = 'drop' WHERE routineId = ?", routineId);
  if (isWaiting(db, routineId)) {
    if (right !== "view") db.run("DELETE FROM agents_routine_was WHERE routineId = ?", routineId);
  } else db.run("UPDATE agents_routine_was SET touched = 1 WHERE routineId = ?", routineId);
}

export interface Back {
  enabled: boolean;
  waiting: boolean;
}
/** How a routine comes back. `mayChange`: its owner never changed and may change the agent it returns to, so its words are their own. */
export function comesBack(db: Db, r: RoutineRec, sameOwner: boolean, mayChange: boolean): Back {
  const was = wasOf(db, r.id);
  const same = was?.body !== undefined && sameBody(was.body, bodyOf(r));
  if (sameOwner) return same || (mayChange && !was?.waiting) ? { enabled: r.enabled, waiting: false } : { enabled: false, waiting: true };
  if (!same) return { enabled: false, waiting: true };
  return { enabled: was!.enabled && (r.enabled || !was!.touched), waiting: false };
}
export function keepBack(db: Db, routineId: string, back: Back): void {
  if (!back.waiting) return void db.run("DELETE FROM agents_routine_was WHERE routineId = ?", routineId);
  db.run(
    "INSERT INTO agents_routine_was (routineId, bodyJson, enabled, waiting) VALUES (?, NULL, 0, 1) ON CONFLICT(routineId) DO UPDATE SET waiting = 1",
    routineId,
  );
}

// ---- whose words it is -------------------------------------------------------------------------------------------------------------------------------------

/** The person said so: they pressed Save, or asked for it in a message of their own. */
export function noteWord(db: Db, r: RoutineRec, byHand: boolean): void {
  db.run("INSERT OR REPLACE INTO agents_routine_word (routineId, person, byHand, bodyJson) VALUES (?, ?, ?, ?)", r.id, r.ownerId, byHand ? 1 : 0, JSON.stringify(bodyOf(r)));
}
/**
 * Is this routine, as it stands now, its owner's own word: for exactly this job, at this time? "hand" when they saved it themselves, "asked" when their agent wrote it because they asked. One that waits for something to
 * happen is theirs as well; what it does is looked at first, for a stranger's mail may start it (agents.routine_word `event`).
 */
export function wordOf(db: Db, r: RoutineRec): "hand" | "asked" | undefined {
  const w = (db.all("SELECT person, byHand, bodyJson FROM agents_routine_word WHERE routineId = ?", r.id) as Row[])[0];
  if (!w || w["person"] !== r.ownerId || w["bodyJson"] !== JSON.stringify(bodyOf(r))) return undefined;
  return Number(w["byHand"]) === 1 ? "hand" : "asked";
}

// ---- on and off ------------------------------------------------------------------------------------------------------------------------------------------

/** The row first, as the truth; the wake follows, and the reconcile brings along a wake that could not. */
export async function setRunning(ctx: AgentsCtx, routineId: string, on: boolean): Promise<void> {
  const r = routineBy(ctx.db, routineId);
  if (!r) return;
  const now = ctx.now();
  const next = on && r.watchRef === undefined ? nextTime(r, now) : null;
  ctx.db.run(
    "UPDATE agents_routine SET enabled = ?, nextRunAt = ?, updatedAt = ? WHERE id = ?",
    // a one-time alarm whose time has passed cannot be switched on again
    on && !(r.runAt !== undefined && next === null) ? 1 : 0,
    next,
    now,
    r.id,
  );
  closeOpen(ctx.db, r.id);
  forgetSelfPause(ctx.db, r.id);
  await followWake(ctx, r.id);
}
export async function followWake(ctx: AgentsCtx, routineId: string): Promise<void> {
  const want = wantOf(ctx, routineId);
  if (!want) return;
  try {
    const { nextAt: _host, ...rest } = want; // only the server's own pass may name the first time
    await applyWake(ctx, rest);
    if (want.active) await mirrorFromWake(ctx, routineId);
  } catch (e) {
    ctx.log.warn("a routine's wake could not follow it; the reconcile tries again", {
      routineId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** May this person do this with the agent, on their own rights? While the server re-checks access it says no for everybody: then this throws, and the caller tries again later. */
async function may(ctx: AgentsCtx, person: string, level: "use" | "edit", agentId: string): Promise<boolean> {
  const ask = (): boolean => ctx.mayAll?.([person], { perm: null, level }, { type: "agent", id: agentId }) ?? false;
  if (ask()) return true;
  ctx.authorize({ perm: null, level: "view" }, { type: "agent", id: agentId });
  return ask();
}
/** May they use the agent? A person's Assistant and an outside agent are their owner's alone. The agents know this themselves: scheduler.can_hold asks for the agent as its caller, and the server sees none. */
const canUse = async (ctx: AgentsCtx, person: string, agent: AgentRec): Promise<boolean> =>
  agent.ownerId === person || (!isPrivateAgent(agent) && (!ctx.mayAll || (await may(ctx, person, "use", agent.id))));

/** Why this person can not hold the routine (on this agent), or nothing. */
export async function whyNotHold(ctx: AgentsCtx, r: RoutineRec, person: string, agentId = r.agentId): Promise<string[]> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "This server cannot check who may take a routine.");
  const agent = agentBy(ctx.db, agentId);
  const held = (await ctx.call("scheduler.can_hold", {
    person,
    agentId,
    ...(r.channelId ? { channelId: r.channelId } : {}),
  })) as { reasons: string[] };
  const reasons = held.reasons.filter((x) => x !== "agent_missing" || !agent);
  if (agent && !reasons.includes("cannot_use_agent") && !(await canUse(ctx, person, agent))) reasons.push("cannot_use_agent");
  if (reasons.length > 0) ctx.authorize({ perm: null, level: "view" }, { type: "agent", id: agentId }); // throws while access is being re-checked: then no is not an answer
  return reasons;
}

/** "active", "suspended" or "removed". Leaving suspends a person first and removes them a moment later. */
export async function standing(ctx: AgentsCtx, person: string): Promise<string | undefined> {
  const got = await tolerant<{ principal?: { status?: string } }>(ctx, "access.principals.get", { principal: { kind: "person", id: person } }, {});
  return got.principal?.status;
}

/** Suspended or gone: nothing starts for them, not even on their own agent. A Run made for them would wait for ever. */
export async function isAway(ctx: AgentsCtx, person: string): Promise<boolean> {
  const now = await standing(ctx, person);
  return now !== undefined && now !== "active";
}

/** Its owner may no longer use its agent. A server that cannot tell says no such thing. */
export async function hasLostAgent(ctx: AgentsCtx, r: RoutineRec): Promise<boolean> {
  const agent = agentBy(ctx.db, r.agentId);
  return agent !== undefined && !(await canUse(ctx, r.ownerId, agent));
}

export function want(ctx: AgentsCtx, routineId: string, ownerId: string, fromId?: string): void {
  ctx.db.run("UPDATE agents_routine_ask SET state = 'drop' WHERE routineId = ?", routineId);
  const now = ctx.now();
  ctx.db.run(
    "INSERT INTO agents_routine_ask (id, routineId, ownerId, fromId, state, at) VALUES (?, ?, ?, ?, 'wanted', ?)",
    mintId("rtn", now),
    routineId,
    ownerId,
    fromId ?? null,
    now,
  );
}

/** It moved to another agent: an item that is still open names the old one, so a new one takes its place. */
export function askAgain(ctx: AgentsCtx, routineId: string): void {
  const ask = (ctx.db.all("SELECT * FROM agents_routine_ask WHERE routineId = ? AND state <> 'drop'", routineId) as Row[])[0];
  if (ask) want(ctx, routineId, String(ask["ownerId"]), typeof ask["fromId"] === "string" ? ask["fromId"] : undefined);
}

/** Its owner left: nothing is asked of them any more, also not what was asked while their agents were being handed on. */
export async function dropAsksOf(ctx: AgentsCtx, person: string): Promise<void> {
  ctx.db.run("UPDATE agents_routine_ask SET state = 'drop' WHERE ownerId = ?", person);
  await makeItems(ctx);
}

/** Its owner lost the agent: off, and one item. Not while they are locked out: a suspended person finds it as it was, and one who left has theirs stopped by onPersonLeft. */
export async function stopLost(ctx: AgentsCtx, r: RoutineRec): Promise<boolean> {
  if ((await standing(ctx, r.ownerId)) !== "active") return false;
  want(ctx, r.id, r.ownerId);
  await setRunning(ctx, r.id, false);
  return true;
}

/** Every running routine whose owner may no longer use its agent is switched off. Then the items that are owed. */
export async function stopEveryLost(ctx: AgentsCtx): Promise<string[]> {
  ensure(ctx.db);
  const stopped: string[] = [];
  for (const row of ctx.db.all("SELECT id FROM agents_routine WHERE enabled = 1 ORDER BY createdAt, id") as Row[]) {
    const r = routineBy(ctx.db, String(row["id"]));
    try {
      if (!r || !(await hasLostAgent(ctx, r)) || !(await stopLost(ctx, r))) continue;
      ctx.emit("agent.routine_changed", r.agentId, { agentId: r.agentId, routineId: r.id, op: "updated" });
      stopped.push(r.id);
    } catch (e) {
      ctx.log.warn("whether a routine's owner may still use its agent could not be told; asked again in a minute", {
        routineId: r?.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  await makeItems(ctx);
  return stopped;
}

// ---- the item -------------------------------------------------------------------------------------------------------------------------------------------

const readable = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => visibleText(line, Number.MAX_SAFE_INTEGER))
    .join("\n");
async function channelName(ctx: AgentsCtx, id: string): Promise<string> {
  const got = await tolerant<{ channel?: { name?: string } }>(ctx, "channels.get", { channelId: id }, {});
  return got.channel?.name ? `#${visibleText(got.channel.name, 80)}` : "a channel";
}
export async function personName(ctx: AgentsCtx, id: string | undefined): Promise<string> {
  if (id === undefined) return "Someone";
  const got = await tolerant<{ principal?: { name?: string } }>(ctx, "access.principals.get", { principal: { kind: "person", id } }, {});
  return got.principal?.name ? visibleText(got.principal.name, 80) : "Someone";
}
async function whole(ctx: AgentsCtx, b: RoutineBody): Promise<string> {
  const watch = (b.watch as { channelId?: string } | undefined)?.channelId;
  const when = typeof b.at === "number"
    ? `Once, at ${new Date(b.at).toLocaleString("en-GB", { timeZone: String(b.tz ?? "UTC"), dateStyle: "medium", timeStyle: "short" })} (${clockName(String(b.tz ?? "UTC"), ctx.now())})`
    : watch === undefined
    ? `${cronWords(b.cron)} (${clockName(String(b.tz ?? "UTC"), ctx.now())})${cronWords(b.cron).startsWith("On a schedule") ? `, ${readable(String(b.cron))}` : ""}`
    : `On every new message in ${await channelName(ctx, watch)}`;
  return [
    readable(String(b.title)),
    `When: ${when}`,
    ...(typeof b.channelId === "string" ? [`Posts in: ${await channelName(ctx, b.channelId)}`] : []),
    "What it asks:",
    readable(String(b.prompt)),
  ].join("\n");
}

async function makeOne(ctx: AgentsCtx, ask: Row, r: RoutineRec): Promise<void> {
  const was = wasOf(ctx.db, r.id);
  const agent = visibleText(agentBy(ctx.db, r.agentId)?.name ?? "Its agent", 80);
  if ((await standing(ctx, r.ownerId)) !== "active") return; // nobody is there to read it: it waits until they are back, and onPersonLeft drops it when they are gone
  const lost = (await whyNotHold(ctx, r, r.ownerId)).length > 0;
  const mayRun = !lost && (!was?.waiting || (await may(ctx, r.ownerId, "edit", r.agentId)));
  const from = await personName(ctx, typeof ask["fromId"] === "string" ? ask["fromId"] : undefined);
  const lines: string[] = [];
  if (ask["fromId"]) lines.push(was?.waiting ? `${from} handed this routine back to you, changed. It is off.` : `${from} handed you this routine. It is off.`);
  if (lost) lines.push(`You can no longer use ${agent} or read the channel it posts to, so it does not run.`);
  else if (!mayRun) lines.push(`You may not change ${agent}, so it can not run with these new words. Put your own words back in the routine, or delete it.`);
  else lines.push(`Once you switch it on, ${agent} runs it on your account.`);
  lines.push("", await whole(ctx, bodyOf(r)));
  if (was?.waiting && was.body) lines.push("", "Before:", await whole(ctx, was.body));
  const title = visibleText(r.title, 120);
  const askId = String(ask["id"]);
  const taskId = await itemOnce(ctx, r.ownerId, askId, `routine-ask:${askId}`, {
    kind: "unblock",
    title: mayRun ? `Switch on "${title}"?` : `"${title}" is off`,
    summary: lines.join("\n"),
    actions: [
      { key: "resolved", label: mayRun ? "Switch it on" : "Delete it", note: "optional" },
      { key: "cannot", label: "Leave it off", note: "optional" },
    ],
  }, [r.id, r.agentId]);
  ctx.db.run(
    "UPDATE agents_routine_ask SET state = 'open', press = ?, taskId = ? WHERE id = ? AND state = 'wanted'",
    mayRun ? "on" : "delete",
    taskId,
    askId,
  );
  // saved while the item was being made: it is already out of date, so the next pass takes it back
  ctx.db.run("UPDATE agents_routine_ask SET taskId = ? WHERE id = ? AND state = 'drop'", taskId, askId);
}

/** The server makes the items that are wanted and takes back the ones that are no longer true. Safe to repeat. */
export async function makeItems(ctx: AgentsCtx): Promise<void> {
  if (!ctx.call) return;
  ensure(ctx.db);
  for (const ask of ctx.db.all("SELECT * FROM agents_routine_ask ORDER BY at, id") as Row[]) {
    const id = String(ask["id"]);
    const r = routineBy(ctx.db, String(ask["routineId"]));
    const stale = ask["state"] === "drop" || !r || r.ownerId !== ask["ownerId"];
    if (!stale && ask["state"] !== "wanted") continue;
    try {
      if (!stale) {
        await makeOne(ctx, ask, r);
        continue;
      }
      if (ask["taskId"]) await ctx.call("tasks.withdraw", { taskId: String(ask["taskId"]), note: "The routine changed." });
      ctx.db.run("DELETE FROM agents_routine_ask WHERE id = ?", id);
    } catch (e) {
      ctx.log.warn("the Needs-you item for a routine could not be made or taken back; tried again in a minute", {
        routineId: String(ask["routineId"]),
        error: e instanceof Error ? e.message : String(e),
      });
      if (stale && ctx.now() - Number(ask["at"]) > GIVE_UP_MS) ctx.db.run("DELETE FROM agents_routine_ask WHERE id = ?", id);
    }
  }
}

/** The owner pressed the item's button. Anybody else's press, an old item, or rights that are gone by now switch nothing on. */
export async function onAskPressed(
  ctx: AgentsCtx,
  event: { name: string; payload: Record<string, unknown> },
  remove: (r: RoutineRec) => Promise<void>,
): Promise<string[]> {
  ensure(ctx.db);
  const p = event.payload;
  const ask = (ctx.db.all("SELECT * FROM agents_routine_ask WHERE taskId = ? AND state = 'open'", String(p["taskId"] ?? "")) as Row[])[0];
  if (!ask || (event.name === "task.completed" ? "done" : p["to"]) !== "done") return [];
  const by = (p["movedBy"] ?? {}) as { id?: unknown; kind?: unknown; actingFor?: unknown };
  const owner = String(ask["ownerId"]);
  if (by.kind !== "person" || by.actingFor !== undefined || by.id !== owner) return [];
  const r = routineBy(ctx.db, String(ask["routineId"]));
  if (!r || r.ownerId !== owner) return [];
  if (ask["press"] === "delete") await remove(r);
  else if (
    (await whyNotHold(ctx, r, owner)).length === 0 &&
    (!isWaiting(ctx.db, r.id) || (await may(ctx, owner, "edit", r.agentId)))
  ) {
    ctx.db.run("DELETE FROM agents_routine_ask WHERE id = ?", String(ask["id"]));
    if (isWaiting(ctx.db, r.id)) ctx.db.run("DELETE FROM agents_routine_was WHERE routineId = ?", r.id);
    await setRunning(ctx, r.id, true);
    noteWord(ctx.db, r, true); // the item showed them all of it, and they pressed
    ctx.emit("agent.routine_changed", r.agentId, { agentId: r.agentId, routineId: r.id, op: "updated" });
  } else {
    // what the button said is no longer possible: a new item says why
    want(ctx, r.id, owner, typeof ask["fromId"] === "string" ? ask["fromId"] : undefined);
    await makeItems(ctx);
  }
  return [r.id];
}
