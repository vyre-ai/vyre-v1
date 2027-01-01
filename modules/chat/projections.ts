// @reads /modules/chat/migrations/0001_chat.sql
// Durable rows of the chat module (threads, members, agents, messages, channels, waiting blocks, plans), the one place that hands out per-thread sequence numbers,
// and the row-to-contract mappers the handlers share. Every statement names a chat_* table, which is all ctx.db lets a module touch. The migration file is the one source of the schema.
// Private chats and Ask panes are enc=2 rows (spec 2.5, ARCH 5): the device encrypts, the server stores what it is given, so `enc` is derived from the thread kind and never stored.
import { namedForAJob, unquoteCopies } from "./job-names-old.ts";
import { repairOldHelperQuestions } from "./helper-asks-old.ts";
import { jobCardFor } from "../../lib/job-card.ts";
import { pickedBy } from "../../lib/account-pick.ts";
import { chainMode, codeOfMode, levelChain, modeOfCode } from "../../lib/chat-mode.ts";
import type { ChatMode } from "../../lib/chat-mode.ts";
import { readFileSync } from "node:fs";
import { fail } from "../../host/src/routes/errors.ts";
import { rawDbOf } from "../../host/src/ctx/db.ts";
import { mintId as mint } from "../../lib/ids.ts";
import { stepClass, stepWords } from "../../lib/plain-words.ts";
import { savedSteps, type TurnStep } from "../../lib/turn-steps.ts";
import type { StepWord } from "../../packages/contracts/src/ctx.ts";
import type { ErrorCode, EventName } from "../../packages/contracts/src/types.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
  /** all the writes of fn, or none (absent on a database without transactions) */
  batch?<T>(fn: () => T): T;
}
export interface Principal {
  kind: "person" | "agent" | "actor" | "service";
  id: string;
}

export { together } from "../../lib/together.ts";

/** The part of the host Ctx these handlers read. A test passes a small object; the host passes the full Ctx. */
export interface ChatCtx {
  space: string;
  principal: Principal;
  actingFor?: string | undefined;
  /** true only for a person acting by their own hand (Ctx.byHand) */
  byHand?: boolean | undefined;
  /** the agent that filled in the automation step this call comes from: set by the pipeline, never by a caller */
  byAgent?: string | undefined;
  /** the agent that wrote that step, also after a person said yes to it: set by the pipeline, never by a caller */
  typedBy?: string | undefined;
  /** what the agents behind that step had read when they chose its words: set by the pipeline, never by a caller */
  stepRead?: readonly { person: string; reads: readonly { type: string; id: string | null; fields?: readonly string[]; unseen?: Readonly<Record<string, readonly string[]>> }[] }[] | undefined;
  /** the person whose own word this step's message is: set by the pipeline, never by a caller */
  stepWord?: StepWord | undefined;
  /** the engine's post of a turn a key of the Space paid for */
  sharedKey?: boolean | undefined;
  /** the engine's own post of an agent's turn, and how the turn ended when this is its last one: set by the host's engine seam, never by a caller */
  enginePost?: boolean | { as: "done" | "failed"; last?: string } | undefined;
  thread?: string | undefined;
  /** The turn this call was made in, stamped by the server (modules/engine/word.ts). */
  turn?: { row?: number | undefined } | undefined;
  /** where what an agent from outside has read is kept (seams/answer-reads.ts readPlace) */
  readIn?: string | undefined;
  /** 0 for a call from outside, above 0 for a call a capability made */
  depth?: number | undefined;
  /** the capability that made this call, and the module that owns it: set by the pipeline for a call a capability made */
  callerCap?: string | undefined;
  callerModule?: string | undefined;
  /** forwarded for its caller by another module (a stored schedule, a template or Kit step): the caller's own call, never module code (lib/trust.ts isForwarded) */
  forwarded?: boolean | undefined;
  /** where the call began: the gateway's callers are "user", a device's offline queue is "sync" */
  origin?: string | undefined;
  trace: { traceId: string };
  now(): number;
  db: Db;
  /** `afterFailure`: told also when the call that says it ends in an error */
  emit(name: EventName, subject: string, payload: unknown, opts?: { afterFailure?: boolean }): unknown;
  call?(cap: string, input: unknown, opts?: { idempotencyKey?: string; madeFrom?: readonly string[] }): Promise<unknown>;
  /** the Space's access answer for the caller (the gateway always supplies it; a context without one refuses what it would have to ask about) */
  authorize?(
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage" },
    resource: { type: string; id: string | null },
  ): { effect: string; reason?: string };
  /** the same answer about other people, each on their own access (the gateway supplies it) */
  mayAll?(
    people: readonly string[],
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage" },
    resource: { type: string; id: string | null },
  ): boolean;
  /** The project a goal is in, when it is in one (daemon/goal-guard.ts). */
  goalProject?(goalId: string): string | undefined;
  /** May every one of these people read this chat or channel, by the chat's own rule? Absent: nobody is known to. */
  readsChat?(people: readonly string[], chat: { type: string; id: string | null }): boolean;
  /** Does nobody of these people open this record with a field missing that one of `askers` sees (lib/answer-closed.ts)? Absent: no record counts as whole. */
  nothingMissing?(people: readonly string[], record: { type: string; id: string | null }, askers: readonly string[]): boolean;
  /** was this chat always this person's alone, with agents (the gateway supplies it) */
  aloneIn?(person: string, threadId: string, from?: string): boolean;
  /** does this person have that role or sit in that group now (the gateway supplies it) */
  inSeat?(seat: { kind: "group" | "role"; id: string }, id: string): boolean;
  /** every active person of the company, whoever asks (the gateway supplies it); throws while that is not known */
  everyone?(): readonly string[];
  /** those of them who may open the company itself: everybody but its guests */
  members?(): readonly string[];
  log: { warn(msg: string, attrs?: Record<string, unknown>): void };
}

type Row = Record<string, unknown>;
export type ThreadKind = "chat" | "channel" | "thread" | "ask" | "run" | "helper" | "console";
export type Mode = "lead" | "listen";

export function raise(
  ctx: Pick<ChatCtx, "trace">,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): never {
  throw fail(code, ctx.trace.traceId, { message, ...(details ? { details } : {}) });
}

/** Contract ids are `<prefix>_<lowercase alphanumerics>`. */
export const mintId = (prefix: string, now: number = Date.now()): string => mint(prefix, now).replaceAll("-", "");

const str = (v: unknown): string => String(v);
const optStr = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));
const num = (v: unknown): number => Number(v);
const optNum = (v: unknown): number | undefined => (v === null || v === undefined ? undefined : Number(v));
const flag = (v: unknown): boolean => v === 1 || v === true || v === "1";

/** Who a stored id is: the contract prefixes say it (usr, agt, act, svc). */
export function refOf(id: string): { kind: Principal["kind"]; id: string } {
  const p = id.slice(0, 4);
  return { kind: p === "agt_" ? "agent" : p === "act_" ? "actor" : p === "svc_" ? "service" : "person", id };
}
/** The agents module's answer: "private" for another person's Assistant or outside agent, "gone" for an agent it does not know, else the agent is there. A refusal that is not "not found" is no reason to refuse. */
export async function agentsModuleSays(ctx: ChatCtx, agentId: string): Promise<"ok" | "gone" | "private" | "trash"> {
  try {
    await ctx.call!("agents.get", { agentId });
    return "ok";
  } catch (e) {
    const x = e as {
      code?: string;
      details?: { reason?: string };
      error?: { code?: string; details?: { reason?: string } };
    };
    const code = x.code ?? x.error?.code;
    // told to this module only: nobody else hears that such an agent is there
    const reason = (x.details ?? x.error?.details)?.reason;
    if (reason === "private" || reason === "trash") return reason;
    // Only "not found" refuses here. A permission refusal from agents.get is NOT a reason to refuse the chat: a member who may talk to a Space agent often may not read its settings,
    // and treating that as "does not exist" stopped ordinary chats with agents (12 Nov, CI on 664e3b157: ten live files). Who may reach a chat's own agent is decided by access.
    return code === "validation.not_found" ? "gone" : "ok";
  }
}
/**
 * A person can only bring in, ask or @mention an agent they may see: the agents module answers "not found" for one they may not (a person's private assistant is one), and so does this.
 * Agents act for themselves (an agent posting is not a person choosing who to talk to), and a host with no agents module to ask keeps the old behaviour.
 */
export async function refuseUnseenAgents(
  ctx: ChatCtx,
  ids: readonly string[],
  /** the door rule of a chat: an agent that is a member of THIS chat may be asked in it by whoever may post there, whether or not the asker could use it anywhere else (mayAskInChat) */
  inChat?: (agentId: string) => boolean,
  /** An agent in Trash that this person may see there is handed here and not refused (chat.post drops it). Without this it is as much "not there" as any other. */
  inTrash?: (agentId: string) => void,
): Promise<void> {
  if (!ctx.call || ctx.principal.kind !== "person") return;
  // one answer for an agent that is not there and for one that is somebody else's
  const refuse = (agentId: string): never =>
    raise(ctx, "validation.not_found", "That agent does not exist.", { agentId });
  for (const agentId of new Set(ids)) {
    const here = inChat?.(agentId) === true;
    if (!here) {
      // access first, and it must be a yes (fail closed): a context with no access function asks access.check for the same view, and one that cannot be answered refuses. Access saying there is no such agent
      // is nothing to reach, and the agents module answers for it below.
      const seen = { perm: null, level: "view" as const };
      let effect: string | undefined, reason: string | undefined;
      try {
        const said = ctx.authorize
          ? ctx.authorize(seen, { type: "agent", id: agentId })
          : (
              (await ctx.call("access.check", {
                principal: { kind: ctx.principal.kind, id: askerOf(ctx) },
                action: { level: seen.level },
                resource: { type: "agent", id: agentId },
              })) as { decision?: { effect?: string; reason?: string } }
            ).decision;
        effect = said?.effect;
        reason = (said as { reason?: string } | undefined)?.reason;
      } catch {
        effect = undefined;
      }
      if (effect !== "allow" && reason !== "not_found") refuse(agentId);
    }
    const said = await agentsModuleSays(ctx, agentId);
    // an agent of this chat is asked here whatever the asker could use elsewhere, except one that is its person's alone
    if (said === "trash" && inTrash) inTrash(agentId);
    else if (said === "private" || (said !== "ok" && !here)) refuse(agentId);
  }
}

/** The person behind a call: the person an agent acts for, else the caller. */
export const askerOf = (ctx: Pick<ChatCtx, "principal" | "actingFor">): string => ctx.actingFor ?? ctx.principal.id;

// ---- schema -----------------------------------------------------------------------------------------------------------------------------------------

const SCHEMA = readFileSync(new URL("./migrations/0001_chat.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const SETTINGS_SCHEMA = readFileSync(new URL("./migrations/0005_agent_settings.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const PICK_SCHEMA = readFileSync(new URL("./migrations/0015_account_pick.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const HISTORY_SCHEMA = readFileSync(new URL("./migrations/0006_history_from.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const LEFT_BY_SCHEMA = readFileSync(new URL("./migrations/0016_left_by.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const AGENT_FROM_SCHEMA = readFileSync(new URL("./migrations/0015_agent_from.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const REPLIES_SCHEMA = readFileSync(new URL("./migrations/0007_replies_in.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const ASKED_SCHEMA = readFileSync(new URL("./migrations/0011_asked_by.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const PROJECT_SCHEMA = readFileSync(new URL("./migrations/0012_project_thread.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const NEVER_SCHEMA = readFileSync(new URL("./migrations/0014_never_by.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const RESULT_SCHEMA = readFileSync(new URL("./migrations/0019_thread_result.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const PAST_SCHEMA = readFileSync(new URL("./migrations/0021_edited_words.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const HOME_ORDER_SCHEMA = readFileSync(new URL("./migrations/0022_home_order.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const PLAIN_SEAT_SCHEMA = readFileSync(new URL("./migrations/0023_plain_seat.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const WAS_OPEN_SCHEMA = readFileSync(new URL("./migrations/0020_was_open.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const MAIN_SCHEMA = readFileSync(new URL("./migrations/0013_agent_main.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const CALL_KEY_SCHEMA = readFileSync(new URL("./migrations/0014_call_key.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const LEVEL_SCHEMA = readFileSync(new URL("./migrations/0015_level_from.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const ready = new WeakSet<object>();
const PICK_WHO_SCHEMA = readFileSync(new URL("./migrations/0027_pick_who.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const FOLDER_TRUST_SCHEMA = readFileSync(new URL("./migrations/0026_folder_trust.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const FOLDER_BY_SCHEMA = readFileSync(new URL("./migrations/0025_folder_by.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

/** Make sure the chat tables exist. One cheap probe per handle; the IF NOT EXISTS statements run only when it fails. The per-chat agent settings (0005) are added the same way when their columns are missing. */
export function ensure(db: Db): void {
  if (ready.has(db)) return;
  try {
    db.all("SELECT thread FROM chat_pick_who WHERE thread = ?", "probe");
  } catch {
    for (const stmt of PICK_WHO_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT id FROM chat_plan WHERE id = ?", "probe");
  } catch {
    for (const stmt of SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT respond, owned, grants FROM chat_thread_agent WHERE id = ?", "probe");
  } catch {
    for (const stmt of SETTINGS_SCHEMA) {
      try {
        db.run(stmt);
      } catch {
        /* the column is already there */
      }
    }
  }
  try {
    db.all("SELECT accountPick FROM chat_thread_agent WHERE id = ?", "probe");
  } catch {
    for (const stmt of PICK_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT fromSeq FROM chat_thread_agent WHERE id = ?", "probe");
  } catch {
    for (const stmt of AGENT_FROM_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT fromAt FROM chat_thread_member WHERE id = ?", "probe");
  } catch {
    for (const stmt of HISTORY_SCHEMA) {
      try {
        db.run(stmt);
      } catch {
        /* the column is already there */
      }
    }
  }
  try {
    db.all("SELECT leftBy FROM chat_thread_member WHERE id = ?", "probe");
  } catch {
    for (const stmt of LEFT_BY_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT askedBy FROM chat_message WHERE id = ?", "probe");
  } catch {
    for (const stmt of ASKED_SCHEMA) {
      try {
        db.run(stmt);
      } catch {
        /* the column is already there */
      }
    }
  }
  try {
    db.all("SELECT repliesIn FROM chat_thread WHERE id = ?", "probe");
  } catch {
    for (const stmt of REPLIES_SCHEMA) {
      try {
        db.run(stmt);
      } catch {
        /* the column is already there */
      }
    }
  }
  try {
    db.all("SELECT projectId, closedHow, foldedInto FROM chat_thread WHERE id = ?", "probe");
    db.all("SELECT movedFrom FROM chat_message WHERE id = ?", "probe");
  } catch {
    for (const stmt of PROJECT_SCHEMA) {
      try {
        db.run(stmt);
      } catch {
        continue; // the column is already there
      }
    }
  }
  try {
    db.all("SELECT neverBy FROM chat_thread WHERE id = ?", "probe");
  } catch {
    for (const stmt of NEVER_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT result FROM chat_thread WHERE id = ?", "probe");
  } catch {
    for (const stmt of RESULT_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT origin FROM chat_level_from WHERE thread = ?", "probe");
  } catch {
    for (const stmt of LEVEL_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT thread FROM chat_agent_main WHERE thread = ?", "probe");
  } catch {
    for (const stmt of MAIN_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT thread FROM chat_folder_by WHERE thread = ?", "probe");
  } catch {
    for (const stmt of FOLDER_BY_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT block FROM chat_folder_ask WHERE block = ?", "probe");
  } catch {
    for (const stmt of FOLDER_TRUST_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT key FROM chat_call_key WHERE caller = ?", "probe");
  } catch {
    for (const stmt of CALL_KEY_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT message FROM chat_message_past WHERE message = ?", "probe");
  } catch {
    for (const stmt of PAST_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT channelId FROM chat_was_open WHERE channelId = ?", "probe");
  } catch {
    for (const stmt of WAS_OPEN_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT message FROM chat_home_order WHERE message = ?", "probe");
  } catch {
    for (const stmt of HOME_ORDER_SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT plain FROM chat_thread_agent WHERE thread = ?", "probe");
  } catch {
    for (const stmt of PLAIN_SEAT_SCHEMA) db.run(stmt);
  }
  // once for each daemon database, not for each handle: every call brings a new handle, and this reads every message
  const under = rawDbOf(db) ?? db;
  if (!cardsRepaired.has(under)) {
    repairOldJobCards(db);
    cardsRepaired.add(under);
  }
  ready.add(db);
}

const cardsRepaired = new WeakSet<object>();

/** The rows a query gives, or none when its table has not been made yet. */
function rowsOrNone(db: Db, sql: string, ...args: unknown[]): Row[] {
  try {
    return db.all(sql, ...args) as Row[];
  } catch (e) {
    if (/no such table/.test(String(e))) return [];
    throw e;
  }
}

/** The line everybody reads for an old card: the same words a card saved today carries. */
function plainCardLine(type: string, data: Record<string, unknown>, words: string): string {
  if (type === "crew_result") return data["state"] === "failed" ? "A teammate's job failed." : "A teammate's job is done.";
  if (data["status"] === "done") return "A helper's job is done.";
  if (data["status"] !== "failed") return "Started a helper.";
  return /^Helper ".*" was stopped when the server restarted/s.test(words) ? "A helper was stopped when the server restarted." : "A helper's job failed.";
}

/** Who asked for an old card's job, only where it is certain: the person who started the helper's chat, when that chat belongs to the chat the card is in (or the one it was copied from). */
function askerOfOldCard(db: Db, message: Row, type: string, data: Record<string, unknown>): string | null {
  const jobThread = String(data["helperThreadId"] ?? data["threadId"] ?? "");
  const job = rowsOrNone(db, "SELECT parentThreadId, starter FROM chat_thread WHERE id = ? AND kind = 'helper'", jobThread)[0];
  const starter = String(job?.["starter"] ?? "");
  if (!job || !starter.startsWith("usr_")) return null;
  const homes = new Set<string>([String(message["thread"])]);
  if (message["movedFrom"]) homes.add(String(message["movedFrom"]));
  for (const home of homes) // a Set visits what is added while it is walked: a copy of a copy
    for (const f of rowsOrNone(db, "SELECT source FROM chat_fork WHERE thread = ?", home)) homes.add(String(f["source"]));
  if (!homes.has(String(job["parentThreadId"]))) return null;
  // a teammate's chat takes messages from people, so its card may answer someone else's later job
  if (type === "crew_result" && db.all("SELECT 1 AS x FROM chat_message WHERE thread = ? AND author LIKE 'usr!_%' ESCAPE '!' AND author <> ?", jobThread, starter).length > 0)
    return null;
  return starter;
}

const isOldCard = (r: Row): boolean =>
  parseJson<Array<{ type: string; data?: Record<string, unknown> }>>(r["blocks"], []).some((b) => (b.type === "helper" || b.type === "crew_result") && typeof b.data?.["words"] !== "string");

/**
 * Cards saved before a job's words moved into data.words hold them in the body, which everybody in the chat reads and search reads directly. Rewritten in place to the shape of today: a plain body,
 * the old body in data.words for the person who asked. A card with data.words is left alone, so this may run again. Deleted messages too: they can be brought back.
 */
function repairOldJobCards(db: Db): void {
  const rows = db.all(
    `SELECT id, thread, movedFrom, body, blocks, via, askedBy FROM chat_message WHERE blocks LIKE '%"type":"helper"%' OR blocks LIKE '%"type":"crew_result"%'
       OR (blocks LIKE '%"helperThreadId"%' AND (blocks LIKE '%"type":"helper_note"%' OR blocks LIKE '%"type":"question"%'))`,
  ) as Row[];
  const touched = new Set<string>();
  const old = rows.filter((r) => isOldCard(r));
  const held = new Set(old.map((r) => String(r["thread"])));
  // a card that was moved on was posted, and may have named, where it started
  for (const r of old) if (r["movedFrom"]) held.add(String(r["movedFrom"]));
  const renamed = namedForAJob(db, rowsOrNone, held, new Set(old.map((r) => String(r["id"]))));
  for (const r of rows) {
    const blocks = parseJson<Array<{ type: string; data?: Record<string, unknown> }>>(r["blocks"], []);
    const old = blocks.filter((b) => (b.type === "helper" || b.type === "crew_result") && typeof b.data?.["words"] !== "string");
    const first = old[0];
    if (!first) continue;
    const words = String(r["body"] ?? "");
    let askedBy = (r["askedBy"] as string | null) ?? null;
    if (askedBy === null && !parseJson<{ paidBy?: string } | null>(r["via"], null)?.paidBy) askedBy = askerOfOldCard(db, r, first.type, first.data ?? {});
    for (const b of old) b.data = { ...(b.data ?? {}), words };
    db.run(
      "UPDATE chat_message SET body = ?, blocks = ?, askedBy = ?, version = version + 1 WHERE id = ?",
      plainCardLine(first.type, first.data ?? {}, words),
      JSON.stringify(blocks),
      askedBy,
      r["id"],
    );
    touched.add(String(r["thread"]));
  }
  for (const thread of repairOldHelperQuestions(db, rows.filter((r) => !isOldCard(r)), rowsOrNone, askerOfOldCard)) touched.add(thread);
  for (const copy of unquoteCopies(db, rowsOrNone, held, renamed)) touched.add(copy);
  for (const thread of renamed) {
    db.run("UPDATE chat_thread SET title = NULL, version = version + 1 WHERE id = ?", thread);
    if (rowsOrNone(db, 'SELECT 1 AS x FROM "chat_title_state" WHERE "thread" = ?', thread).length > 0) db.run('DELETE FROM "chat_title_state" WHERE "thread" = ?', thread);
    if (rowsOrNone(db, 'SELECT 1 AS x FROM "chat_former_name" WHERE "thread" = ?', thread).length > 0) db.run('DELETE FROM "chat_former_name" WHERE "thread" = ?', thread);
    if (rowsOrNone(db, 'SELECT 1 AS x FROM "chat_name_before_agent" WHERE "thread" = ?', thread).length > 0) db.run('DELETE FROM "chat_name_before_agent" WHERE "thread" = ?', thread);
  }
  // chapter titles and summaries the machine wrote may quote the old words: they are made again from the plain lines. A person's own title stays.
  for (const thread of touched) {
    for (const sql of ["DELETE FROM chat_chapter WHERE thread = ? AND writer <> 'person'", "DELETE FROM chat_chapter_edge WHERE thread = ?"]) {
      try {
        db.run(sql, thread);
      } catch (e) {
        if (!/no such table/.test(String(e))) throw e;
      }
    }
  }
}

// ---- limits ----------------------------------------------------------------------------------------------------------------------------------------

export const MAX_BODY = 100_000;
export const MAX_MENTIONS = 50;
export const MAX_BLOCKS = 20;
export const DEFAULT_HOPS = 8;
export const MAX_NAME = 80;

/** Agent turns since a person last wrote before a person must reply or press Continue: the Policies setting engine.agent_hops, 8 when it cannot be read (owner ruling, 3 Nov 2026). */
export async function hopLimit(ctx: ChatCtx): Promise<number> {
  if (!ctx.call) return DEFAULT_HOPS;
  try {
    const out = (await ctx.call("settings.get", { key: "engine.agent_hops" })) as
      | { row?: { value?: unknown } }
      | null
      | undefined;
    const v = out?.row?.value;
    return typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : DEFAULT_HOPS;
  } catch {
    return DEFAULT_HOPS;
  }
}

// ---- threads ----------------------------------------------------------------------------------------------------------------------------------------

/** How much a chat's agents may do without asking: "auto" (the default for a new chat, owner 1 Nov 2026), "ask", "plan" or "never" (Never ask, only by a person's own press). The codes and the rule for a chain of chats are in lib/chat-mode.ts. */
export { codeOfMode, modeOfCode };
export type { ChatMode };
export const CHAT_MODES: readonly ChatMode[] = ["ask", "auto", "plan", "never"];

export interface ThreadRec {
  id: string;
  kind: ThreadKind;
  title?: string;
  starter?: string;
  recordId?: string;
  folderId?: string;
  scopeType?: string;
  scopeId?: string;
  channelId?: string;
  parentThreadId?: string;
  parentMessageId?: string;
  listed: boolean;
  planMode: boolean;
  mode: ChatMode;
  /** Whose press turned Never ask on; only set in that mode, and only that person's agents run by it. */
  neverBy?: string;
  createdAt: number;
  closedAt?: number;
  /** The project the thread belongs to. Absent: a thread on its own. */
  projectId?: string;
  /** Who can read it: the whole project (also when absent) or only the people named for it. */
  reach: "project" | "people";
  closedBy?: string;
  closedHow?: "person" | "work_done";
  /** What came out of it, in the words of whoever closed it. */
  result?: string;
  /** Set on the tombstone of a reply chain that was folded into this other thread. */
  foldedInto?: string;
  /** The person's own choice of where agents reply (null column: the default of the kind of chat). */
  repliesIn?: boolean;
}
export function threadOf(r: Row): ThreadRec {
  const mode = modeOfCode(r["modePlan"]);
  const o: ThreadRec = {
    id: str(r["id"]),
    kind: str(r["kind"]) as ThreadKind,
    listed: flag(r["listed"]),
    planMode: mode === "plan",
    mode,
    createdAt: num(r["createdAt"]),
    reach: "project",
  };
  const set = <K extends keyof ThreadRec>(k: K, v: ThreadRec[K] | undefined): void => {
    if (v !== undefined) o[k] = v;
  };
  if (mode === "never") set("neverBy", optStr(r["neverBy"]));
  set("title", optStr(r["title"]));
  set("starter", optStr(r["starter"]));
  set("recordId", optStr(r["recordId"]));
  set("folderId", optStr(r["folderId"]));
  set("scopeType", optStr(r["scopeType"]));
  set("scopeId", optStr(r["scopeId"]));
  set("channelId", optStr(r["channelId"]));
  set("parentThreadId", optStr(r["parentThreadId"]));
  set("parentMessageId", optStr(r["parentMessageId"]));
  set("closedAt", optNum(r["closedAt"]));
  set("projectId", optStr(r["projectId"]));
  o.reach = r["reach"] === "people" ? "people" : "project";
  set("closedBy", optStr(r["closedBy"]));
  const how = optStr(r["closedHow"]);
  if (how === "person" || how === "work_done") o.closedHow = how;
  set("result", optStr(r["result"]));
  set("foldedInto", optStr(r["foldedInto"]));
  if (r["repliesIn"] !== null && r["repliesIn"] !== undefined) o.repliesIn = Number(r["repliesIn"]) === 1;
  return o;
}

export function threadBy(db: Db, id: string): ThreadRec | null {
  const r = (db.all("SELECT * FROM chat_thread WHERE id = ? AND deleted_at IS NULL", id) as Row[])[0];
  return r ? threadOf(r) : null;
}

export interface NewThread {
  kind: ThreadKind;
  title?: string | undefined;
  starter?: string | undefined;
  recordId?: string | undefined;
  folderId?: string | undefined;
  scopeType?: string | undefined;
  scopeId?: string | undefined;
  channelId?: string | undefined;
  parentThreadId?: string | undefined;
  parentMessageId?: string | undefined;
  listed: boolean;
  planMode?: boolean;
  mode?: ChatMode;
  projectId?: string | undefined;
  reach?: "project" | "people" | undefined;
  /** The chat an agent started it from: the level follows that chat (inheritedMode). From the session only, never from an input. */
  levelFrom?: string | undefined;
}
export function insertThread(ctx: Pick<ChatCtx, "db" | "now" | "actingFor">, t: NewThread): ThreadRec {
  const now = ctx.now();
  const id = mintId("thr", now);
  // a thread or helper made under a chat on Never ask starts with it, for the same person; no other new chat ever does
  const above = t.mode === undefined && !t.planMode && t.parentThreadId ? threadBy(ctx.db, t.parentThreadId) : null;
  // the chat of work an agent gives out starts with it too, when the agent works for the person who pressed it (undefined acting person: nobody)
  const from = t.levelFrom !== undefined && t.scopeType !== undefined ? threadBy(ctx.db, t.levelFrom) : null;
  const neverBy =
    above?.mode === "never" ? above.neverBy : !above && from ? inheritedMode(ctx.db, from, ctx.actingFor ?? "").neverBy : undefined;
  const mode = neverBy !== undefined ? "never" : t.mode === undefined ? (t.planMode ? "plan" : "auto") : t.mode === "never" ? "auto" : t.mode;
  ctx.db.run(
    `INSERT INTO chat_thread (id, kind, title, starter, recordId, folderId, scopeType, scopeId, channelId, parentThreadId, parentMessageId, listed, modePlan, createdAt, closedAt, version, updated_at, deleted_at, projectId, reach, neverBy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, NULL, ?, ?, ?)`,
    id,
    t.kind,
    t.title ?? null,
    t.starter ?? null,
    t.recordId ?? null,
    t.folderId ?? null,
    t.scopeType ?? null,
    t.scopeId ?? null,
    t.channelId ?? null,
    t.parentThreadId ?? null,
    t.parentMessageId ?? null,
    t.listed ? 1 : 0,
    codeOfMode(mode),
    now,
    now,
    t.projectId ?? null,
    t.projectId === undefined || t.reach === undefined ? null : t.reach,
    neverBy ?? null,
  );
  if (t.levelFrom !== undefined) ctx.db.run("INSERT INTO chat_level_from (thread, origin) VALUES (?, ?)", id, t.levelFrom);
  return threadBy(ctx.db, id)!;
}

/** Private chats and Ask panes (and what hangs under them) are enc=2 rows: they stay out of the search index and out of thread previews. A row is sealed only once a device has sealed it (handlers/private.ts); enc=2 alone says nothing about encryption. */
export function encOf(db: Db, t: ThreadRec): number {
  let cur: ThreadRec | null = t;
  for (let i = 0; cur && i < 4; i++) {
    if (cur.kind === "chat" || cur.kind === "ask") return 2;
    cur = cur.parentThreadId ? threadBy(db, cur.parentThreadId) : null;
  }
  return 0;
}

// ---- members and agents -----------------------------------------------------------------------------------------------------------------------------

export function membersOf(db: Db, thread: string): string[] {
  return (
    db.all(
      "SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL ORDER BY rowid",
      thread,
    ) as Row[]
  ).map((r) => str(r["principal"]));
}
export function isMember(db: Db, thread: string, principal: string): boolean {
  return (
    db.all(
      "SELECT 1 AS x FROM chat_thread_member WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
      thread,
      principal,
    ).length > 0
  );
}
export function addMember(
  ctx: Pick<ChatCtx, "db" | "now">,
  thread: string,
  principal: string,
  role: "owner" | "member" = "member",
): void {
  if (isMember(ctx.db, thread, principal)) return;
  const now = ctx.now();
  ctx.db.run(
    "INSERT INTO chat_thread_member (id, thread, principal, role, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, 0, ?, NULL)",
    mintId("thm", now),
    thread,
    principal,
    role,
    now,
  );
}

export type Respond = "always" | "topics" | "hours";
export type Style = "short" | "full";
export interface AgentRec {
  agentId: string;
  mode: Mode;
  model?: string;
  provider?: string;
  effort?: string;
  accountRef?: string;
  accountPickedBy?: string;
  watches?: boolean;
  /** when it answers a message nobody @mentioned: always (the default), only on topics, or only inside hours */
  when?: Respond;
  topics?: string;
  hoursFrom?: string;
  hoursTo?: string;
  style?: Style;
  /** Listening: reads the chat and never posts unless someone pokes it */
  quiet?: boolean;
  /** a plain Claude or ChatGPT seat: nobody picked this agent, so it answers without its own words, model or keys */
  plain?: boolean;
  /** the chat made this agent for itself and removes it with the chat */
  owned?: boolean;
  /** named again after it was taken out of the channel: it reads this thread from this message on, and nothing of the channel */
  fromSeq?: number;
}
export function agentsOf(db: Db, thread: string): AgentRec[] {
  return (
    db.all("SELECT * FROM chat_thread_agent WHERE thread = ? AND deleted_at IS NULL ORDER BY rowid", thread) as Row[]
  ).map((r) => {
    const o: AgentRec = { agentId: str(r["agentId"]), mode: str(r["mode"]) === "lead" ? "lead" : "listen" };
    const model = optStr(r["model"]);
    if (model !== undefined) o.model = model;
    const provider = optStr(r["provider"]);
    if (provider !== undefined) o.provider = provider;
    const effort = optStr(r["effort"]);
    if (effort !== undefined) o.effort = effort;
    const accountRef = optStr(r["accountRef"]);
    if (accountRef !== undefined) o.accountRef = accountRef;
    const picked = pickedBy(r["accountPick"], accountRef);
    if (picked !== undefined) o.accountPickedBy = picked;
    if (flag(r["watches"])) o.watches = true;
    const when = optStr(r["respond"]);
    if (when === "topics" || when === "hours") o.when = when;
    const topics = optStr(r["topics"]);
    if (topics !== undefined && topics !== "") o.topics = topics;
    const from = optStr(r["hoursFrom"]);
    if (from !== undefined) o.hoursFrom = from;
    const to = optStr(r["hoursTo"]);
    if (to !== undefined) o.hoursTo = to;
    const style = optStr(r["style"]);
    if (style === "short" || style === "full") o.style = style;
    if (flag(r["quiet"])) o.quiet = true;
    if (flag(r["plain"])) o.plain = true;
    if (flag(r["owned"])) o.owned = true;
    if (typeof r["fromSeq"] === "number") o.fromSeq = r["fromSeq"];
    return o;
  });
}
export function addAgent(
  ctx: Pick<ChatCtx, "db" | "now">,
  thread: string,
  a: {
    agentId: string;
    mode: Mode;
    model?: string | undefined;
    provider?: string | undefined;
    effort?: string | undefined;
    accountRef?: string | undefined;
    addedBy: string;
    owned?: boolean | undefined;
    quiet?: boolean | undefined;
    plain?: boolean | undefined;
  },
): boolean {
  if (
    ctx.db.all(
      "SELECT 1 AS x FROM chat_thread_agent WHERE thread = ? AND agentId = ? AND deleted_at IS NULL",
      thread,
      a.agentId,
    ).length > 0
  )
    return false;
  const now = ctx.now();
  const fromSeq = takenOutAbove(ctx.db, thread, a.agentId)
    ? Number((ctx.db.all(`SELECT MAX(threadSeq) AS n FROM chat_message WHERE "thread" = ?`, thread)[0] as Row | undefined)?.["n"] ?? 0) + 1
    : null;
  ctx.db.run(
    `INSERT INTO chat_thread_agent (id, thread, agentId, mode, model, provider, effort, accountRef, addedBy, watches, version, updated_at, deleted_at, owned, quiet, fromSeq, plain)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, ?, ?, ?)`,
    mintId("tha", now),
    thread,
    a.agentId,
    a.mode,
    a.model ?? null,
    a.provider ?? null,
    a.effort ?? null,
    a.accountRef ?? null,
    a.addedBy,
    now,
    a.owned === true ? 1 : null,
    a.quiet === true ? 1 : null,
    fromSeq,
    a.plain === true ? 1 : null,
  );
  return fromSeq !== null;
}

/** Was the agent taken out of the channel this thread hangs under, and not put back? */
function takenOutAbove(db: Db, thread: string, agentId: string): boolean {
  let top = threadBy(db, thread);
  for (let i = 0; top?.parentThreadId && i < 8; i++) top = threadBy(db, top.parentThreadId) ?? top;
  if (!top?.channelId || top.id === thread) return false;
  const seats = db.all(`SELECT deleted_at FROM chat_thread_agent WHERE "thread" = ? AND "agentId" = ?`, top.id, agentId) as Row[];
  return seats.length > 0 && seats.every((s) => s["deleted_at"] !== null);
}

/** One agent of a thread as the contract shows it: the mode (lead or listen, as before), and how and when it answers when that was set. */
export function agentOut(a: AgentRec): Record<string, unknown> {
  return {
    agentId: a.agentId,
    mode: a.mode,
    ...(a.model !== undefined ? { model: a.model } : {}),
    ...(a.provider !== undefined ? { provider: a.provider } : {}),
    ...(a.effort !== undefined ? { effort: a.effort } : {}),
    ...(a.accountRef !== undefined ? { accountRef: a.accountRef } : {}),
    ...(a.accountPickedBy !== undefined ? { accountPickedBy: a.accountPickedBy } : {}),
    ...(a.watches !== undefined ? { watches: a.watches } : {}),
    ...(a.when !== undefined ? { when: a.when } : {}),
    ...(a.topics !== undefined ? { topics: a.topics } : {}),
    ...(a.hoursFrom !== undefined ? { hoursFrom: a.hoursFrom } : {}),
    ...(a.hoursTo !== undefined ? { hoursTo: a.hoursTo } : {}),
    ...(a.style !== undefined ? { style: a.style } : {}),
    ...(a.quiet === true ? { quiet: true } : {}),
    ...(a.plain === true ? { plain: true } : {}),
    ...(a.owned === true ? { owned: true } : {}),
    ...(a.fromSeq !== undefined ? { fromSeq: a.fromSeq } : {}),
  };
}

/** A chat and the chats above it, nearest first. */
export function threadsUp(db: Db, t: ThreadRec): string[] {
  const ids = [t.id];
  for (let up = t.parentThreadId; up && !ids.includes(up) && ids.length < 9; up = threadBy(db, up)?.parentThreadId) ids.push(up);
  return ids;
}

/** The chat an agent started this one from, when its level follows that chat. */
/** The chat a thread was started from: the chat above it, else the one an agent or a continuation started it from. A mode the person pressed there since does not change where it came from. */
export const startedFrom = (db: Db, id: string): string | undefined =>
  threadBy(db, id)?.parentThreadId ?? optStr((db.all("SELECT origin FROM chat_level_from WHERE thread = ?", id) as Row[])[0]?.["origin"]);

export const levelFrom = (db: Db, id: string): string | undefined =>
  optStr((db.all("SELECT origin FROM chat_level_from WHERE thread = ? AND own = 0", id) as Row[])[0]?.["origin"]);

/** Everything this person typed, oldest first, also what they later edited away, each marked when everybody in the company reads it there for sure: a public channel and what hangs under it. A chat its project opens to the whole team carries `projectId`: it is open unless somebody closed that project. For the Forum only, never a screen. */
export function typedBy(db: Db, person: string): { threadId: string; text: string; open: boolean; projectId?: string }[] {
  const places = new Map<string, { open: boolean; projectId?: string }>();
  const placeOf = (id: string): { open: boolean; projectId?: string } => {
    let v = places.get(id);
    if (v === undefined) {
      const t = threadBy(db, id);
      const channelId = t === null ? undefined : threadsUp(db, t).map((up) => threadBy(db, up)).find((up) => up?.kind === "channel")?.channelId;
      v = { open: channelId !== undefined && channelBy(db, channelId)?.visibility === "public", ...(t?.reach === "project" && t.projectId !== undefined ? { projectId: t.projectId } : {}) };
      places.set(id, v);
    }
    return v;
  };
  const rows = db.all(
    'SELECT "thread" AS thread, body, "createdAt" AS at, 0 AS past, rowid AS n FROM chat_message WHERE author = ? UNION ALL SELECT m."thread" AS thread, p.body AS body, m."createdAt" AS at, -1 AS past, p.rowid AS n FROM chat_message_past p JOIN chat_message m ON m.id = p.message WHERE m.author = ? ORDER BY at, past, n',
    person,
    person,
  ) as Row[];
  return rows.map((r) => {
    const threadId = str(r["thread"]);
    return { threadId, text: str(r["body"]), ...placeOf(threadId) };
  });
}

/**
 * The level of a thread is never looser than the thread above it, nor than the chat an agent started it from: a Job under an Ask first chat asks, and so does a task made in one. Read live, so a change
 * there reaches the next turn and the next act. The door reads the same rows by the same rule (lib/chat-mode.ts).
 */
export function inheritedMode(db: Db, t: ThreadRec, person?: string): { mode: ChatMode; neverBy?: string } {
  return chainMode(chainOf(db, t), person);
}
const chainOf = (db: Db, t: ThreadRec) =>
  levelChain(t.id, (id) => {
    const r = id === t.id ? t : threadBy(db, id);
    return r ? { id, modePlan: codeOfMode(r.mode), neverBy: r.neverBy, above: [r.parentThreadId, levelFrom(db, id)] } : undefined;
  });
/** A chat and every chat its work came from, the same ones the door looks at. Undefined when one of them cannot be found. */
export function chatsAbove(db: Db, t: ThreadRec): string[] | undefined {
  const chain = chainOf(db, t);
  const ids = chain.flatMap((r) => (r ? [r.id] : []));
  return ids.length === chain.length ? ids : undefined;
}

/** Do agents reply in the thread under the asking message? The person's own choice, else on for a channel (a project's main chat is its channel) and off for every other chat: groups, direct chats, your Assistant, personal chats, a chat about a record, task chats, Asks, threads, helpers. */
export function agentsReplyInThreads(t: ThreadRec): boolean {
  if (t.kind !== "channel" && t.kind !== "chat") return false;
  // a thread of a project has no reply threads in 2.0: the agents answer in the thread itself
  if (t.projectId !== undefined) return false;
  return t.repliesIn ?? t.kind === "channel";
}

/** The full thread row of the contract. */
export function threadOut(db: Db, t: ThreadRec): Record<string, unknown> {
  const { mode, neverBy } = inheritedMode(db, t);
  const out: Record<string, unknown> = {
    threadId: t.id,
    kind: t.kind,
    listed: t.listed,
    planMode: t.planMode || mode === "plan",
    mode,
    members: membersOf(db, t.id).map(refOf),
    agents: agentsOf(db, t.id).map(agentOut),
    createdAt: t.createdAt,
  };
  const set = (k: string, v: unknown): void => {
    if (v !== undefined) out[k] = v;
  };
  if (t.kind === "channel" || t.kind === "chat") out["agentRepliesInThreads"] = agentsReplyInThreads(t);
  if (db.all("SELECT thread FROM chat_pick_who WHERE thread = ?", t.id).length > 0) out["pickWhoAnswers"] = true;
  set("neverBy", neverBy);
  set("title", t.title);
  set("starter", t.starter);
  set("channelId", t.channelId);
  set("parentThreadId", t.parentThreadId);
  set("parentMessageId", t.parentMessageId);
  set("recordId", t.recordId);
  set("folderId", t.folderId);
  set("scopeType", t.scopeType);
  set("scopeId", t.scopeId);
  set("closedAt", t.closedAt);
  set("projectId", t.projectId);
  if (t.projectId !== undefined) out["reach"] = t.reach;
  set("closedBy", t.closedBy);
  set("closedHow", t.closedHow);
  set("result", t.result);
  set("foldedInto", t.foldedInto);
  const stat = (db.all(
    'SELECT COUNT(*) AS n, MAX("createdAt") AS last FROM chat_message WHERE "thread" = ? AND deleted_at IS NULL',
    t.id,
  )[0] ?? {}) as { n?: number; last?: number | null };
  out["replyCount"] = Number(stat.n ?? 0);
  if (stat.last !== null && stat.last !== undefined) out["lastMessageAt"] = Number(stat.last);
  // when a second person came in: what was said before it was said between fewer people, and an agent that reads the room for everyone leaves it out
  const people = db.all(
    "SELECT principal, updated_at FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL AND principal LIKE 'usr_%' ORDER BY rowid",
    t.id,
  ) as Row[];
  if (people.length > 1 && people[1]!["updated_at"] !== null && people[1]!["updated_at"] !== undefined)
    out["sharedAt"] = Number(people[1]!["updated_at"]);
  // when each person joined, from the second on: what was said before a person joined is not theirs to have read, nor an agent's answer to them
  if (people.length > 1)
    out["joinedAt"] = Object.fromEntries(
      people.slice(1).map((r) => [String(r["principal"]), Number(r["updated_at"] ?? 0)]),
    );
  if (t.kind === "helper") {
    // the address bar of a helper chat: each ancestor, each part a link back
    const path: Array<{ title: string; threadId: string }> = [];
    let cur: ThreadRec | null = t;
    for (let i = 0; cur && i < 8; i++) {
      path.unshift({ title: cur.title ?? "Chat", threadId: cur.id });
      cur = cur.parentThreadId ? threadBy(db, cur.parentThreadId) : null;
    }
    out["path"] = path;
  }
  return out;
}

// ---- messages ---------------------------------------------------------------------------------------------------------------------------------------

export interface MessageRec {
  id: string;
  thread: string;
  seq: number;
  author: string;
  kind: "text" | "agent" | "system" | "quiet";
  body: string;
  blocks: Array<Record<string, unknown>>;
  replyTo?: string;
  via?: { routineOwner: string };
  /** The agent that filled this in, when it went out in somebody else's name through an automation. */ filledBy?: string;
  /** Sent from a terminal sign-in: the person's name on it, but not their own order. */ terminal?: boolean;
  /** Which turn of the agent wrote it, for counting answers in a row. Never sent out. */ turn?: string;
  /** The person whose own account this turn ran on; absent when a key of the Space paid. */ paidBy?: string;
  /** The person an agent's message was written for: whose turn it was, whoever paid. The saved steps of the turn are theirs to read whole (F51). Absent on messages saved before it was kept (paidBy then). */ askedBy?: string;
  depth: number;
  attachments: string[];
  reactions: Array<{ emoji: string; by: string[] }>;
  pinned: boolean;
  editedAt?: number;
  createdAt: number;
}
const parseJson = <T>(raw: unknown, fallback: T): T => {
  try {
    return raw === null || raw === undefined ? fallback : (JSON.parse(str(raw)) as T);
  } catch {
    return fallback;
  }
};

export function messageOf(r: Row): MessageRec {
  const o: MessageRec = {
    id: str(r["id"]),
    thread: str(r["thread"]),
    seq: num(r["threadSeq"]),
    author: str(r["author"]),
    kind: str(r["kind"]) as MessageRec["kind"],
    body: str(r["body"] ?? ""),
    blocks: parseJson(r["blocks"], []),
    depth: num(r["depth"] ?? 0),
    attachments: parseJson(r["attachments"], []),
    reactions: parseJson(r["reactions"], []),
    pinned: flag(r["pinned"]),
    createdAt: num(r["createdAt"]),
  };
  const replyTo = optStr(r["replyTo"]);
  if (replyTo !== undefined) o.replyTo = replyTo;
  const via = parseJson<{ routineOwner?: string; paidBy?: string; filledBy?: string; turn?: string; terminal?: boolean } | null>(r["via"], null);
  if (via?.routineOwner) o.via = { routineOwner: via.routineOwner };
  if (via?.paidBy) o.paidBy = via.paidBy;
  if (via?.filledBy) o.filledBy = via.filledBy;
  if (via?.turn) o.turn = via.turn;
  if (via?.terminal) o.terminal = true;
  const askedBy = optStr(r["askedBy"]);
  if (askedBy !== undefined) o.askedBy = askedBy;
  const editedAt = optNum(r["editedAt"]);
  if (editedAt !== undefined) o.editedAt = editedAt;
  return o;
}

export function messageBy(db: Db, id: string): MessageRec | null {
  const r = (db.all("SELECT * FROM chat_message WHERE id = ? AND deleted_at IS NULL", id) as Row[])[0];
  return r ? messageOf(r) : null;
}

/** What of one call or result anyone but the asker reads. */
function publicStep(d: Record<string, unknown>): Record<string, unknown> {
  const name = typeof d["name"] === "string" ? d["name"] : "";
  const keep: Record<string, unknown> = {};
  for (const k of ["id", "ok", "secs", "turnSecs"]) if (d[k] !== undefined) keep[k] = d[k];
  return { ...keep, ...(name ? { name: stepClass(name), words: stepWords(name) } : {}) };
}

/** The message row of the contract. */
/**
 * What an agent's saved steps tell a reader (F51). The person whose turn wrote the message sees them whole; every other reader sees which kind of step ran, how it went and how long it took: never a file's
 * name (`label`), the counts of a command's output (`ran`), a helper's description (`detail`) or the tool's own name. Applied when the message is served, so turns saved before this rule are covered too.
 */
export function stepsFor(blocks: MessageRec["blocks"], mayDetail: boolean): MessageRec["blocks"] {
  if (mayDetail) return blocks;
  return blocks.map((b) => {
    // the agent's browser: the picture of the page, its site and what a held send says belong to the person whose turn it is; others read that a browser was used (F51)
    if (
      b["type"] === "chrome_step" ||
      b["type"] === "browser_screenshot" ||
      (b["type"] === "screenshot" && (b["data"] as { live?: unknown } | undefined)?.live === true)
    )
      return {
        type: "turn_status",
        v: 1,
        id: b["id"],
        data: { state: "note", text: "Using a browser" },
      } as (typeof blocks)[number];
    if (b["type"] === "chrome_held")
      return {
        type: "turn_status",
        v: 1,
        id: b["id"],
        data: { state: "note", text: "Waiting for the person's OK" },
      } as (typeof blocks)[number];
    if (b["type"] === "turn_status") {
      // the account that failed is the asker's: its Vault handle goes to them alone; the others still read that it failed and why
      const { account: _a, ...rest } = (b["data"] ?? {}) as Record<string, unknown>;
      return { ...b, data: rest };
    }
    if (b["type"] === "tool_steps") {
      const { list, ...rest } = (b["data"] ?? {}) as Record<string, unknown>;
      const others = (Array.isArray(list) ? (list as Record<string, unknown>[]) : []).map((d) => ({ ...publicStep(d), ...(d["ended"] === true ? { ended: true } : {}), ...(d["at"] !== undefined ? { at: d["at"] } : {}) }));
      return { ...b, data: { ...rest, ...(others.length ? { list: others } : {}) } };
    }
    if (b["type"] !== "tool_call" && b["type"] !== "tool_result") return b;
    return { ...b, data: publicStep((b["data"] ?? {}) as Record<string, unknown>) };
  });
}

/** The reply's steps as the screen reads them, live or after a reload; what each touched is the asker's alone (F51). A reply that took none has no list. */
function stepList(m: MessageRec, viewer?: string): { steps?: TurnStep[] } {
  const steps = savedSteps(m.blocks, viewer === undefined || (m.askedBy ?? m.paidBy) === viewer);
  return steps.length > 0 ? { steps } : {};
}

/** A helper's line without the account it runs on: everybody in the chat reads the line, the account is its owner's. The helper list names it, to the person the helper works for. */
const withoutAccount = (blocks: MessageRec["blocks"]): MessageRec["blocks"] =>
  blocks.map((b) => {
    const data = b["data"] as Record<string, unknown> | undefined;
    if (b["type"] !== "helper" || !data?.["pick"]) return b;
    const { accountRef: _ref, accountLabel: _label, ...pick } = data["pick"] as Record<string, unknown>;
    return { ...b, data: { ...data, pick } };
  });

export function messageOut(m: MessageRec, enc: number, viewer?: string): Record<string, unknown> {
  const mine = viewer === undefined || (m.askedBy ?? m.paidBy) === viewer;
  const card = jobCardFor(m.body, m.blocks, mine);
  return {
    messageId: m.id,
    threadId: m.thread,
    threadSeq: m.seq,
    author: refOf(m.author),
    kind: m.kind,
    body: card.body,
    blocks: withoutAccount(viewer === undefined ? card.blocks : stepsFor(card.blocks, mine)),
    ...stepList(m, viewer),
    ...(m.replyTo !== undefined ? { replyTo: m.replyTo } : {}),
    ...(m.via !== undefined ? { via: m.via } : {}),
    ...(m.paidBy !== undefined ? { paidBy: m.paidBy } : {}),
    ...(m.filledBy !== undefined ? { filledBy: m.filledBy } : {}),
    ...(m.terminal ? { terminal: true } : {}),
    depth: m.depth,
    attachments: m.attachments,
    reactions: m.reactions,
    pinned: m.pinned,
    ...(m.editedAt !== undefined ? { editedAt: m.editedAt } : {}),
    createdAt: m.createdAt,
    enc,
  };
}

/** Resume a chat: the last `n` messages (default 50), oldest first, read off the (thread, threadSeq) index with no sort. `before` pages backwards. */
export function lastMessages(db: Db, thread: string, n = 50, before?: number): MessageRec[] {
  const rows = (
    before === undefined
      ? db.all(
          "SELECT * FROM chat_message WHERE thread = ? AND deleted_at IS NULL ORDER BY threadSeq DESC LIMIT ?",
          thread,
          n,
        )
      : db.all(
          "SELECT * FROM chat_message WHERE thread = ? AND threadSeq < ? AND deleted_at IS NULL ORDER BY threadSeq DESC LIMIT ?",
          thread,
          before,
          n,
        )
  ) as Row[];
  return rows.map(messageOf).reverse();
}

/** The newest message of a thread, or null. */
/** The last line that counts for the agents' turn limit: what somebody said. A line Vyre writes by itself (a task card, a notice) is saved at depth 0 and may carry a person's name, so counting from it would start the count again with nobody writing. */
export function lastCounted(db: Db, thread: string): MessageRec | null {
  const r = (
    db.all(
      "SELECT * FROM chat_message WHERE thread = ? AND deleted_at IS NULL AND kind <> 'system' AND (kind <> 'quiet' OR (author LIKE 'usr\\_%' ESCAPE '\\' AND depth = 0)) ORDER BY threadSeq DESC LIMIT 1",
      thread,
    ) as Row[]
  )[0];
  return r ? messageOf(r) : null;
}

export function lastMessage(db: Db, thread: string): MessageRec | null {
  const r = (
    db.all(
      "SELECT * FROM chat_message WHERE thread = ? AND deleted_at IS NULL ORDER BY threadSeq DESC LIMIT 1",
      thread,
    ) as Row[]
  )[0];
  return r ? messageOf(r) : null;
}

/** The next sequence number of a thread. Gap-free because it is taken at the last moment, right before the insert, in the same synchronous run. */
export function nextSeq(db: Db, thread: string): number {
  const changed = db.run("UPDATE chat_thread_seq SET last = last + 1 WHERE thread = ?", thread).changes;
  if (changed === 0) {
    // First message of the thread, or a thread whose counter was never made: continue from what is stored.
    const top =
      optNum(
        (db.all("SELECT MAX(threadSeq) AS top FROM chat_message WHERE thread = ?", thread) as Row[])[0]?.["top"],
      ) ?? 0;
    db.run("INSERT INTO chat_thread_seq (thread, last) VALUES (?, ?)", thread, top + 1);
    return top + 1;
  }
  return num((db.all("SELECT last FROM chat_thread_seq WHERE thread = ?", thread) as Row[])[0]?.["last"]);
}

export interface NewMessage {
  id?: string | undefined;
  author: string;
  kind: MessageRec["kind"];
  body: string;
  blocks?: Array<Record<string, unknown>>;
  replyTo?: string | undefined;
  via?: { routineOwner: string } | undefined;
  paidBy?: string | undefined;
  filledBy?: string | undefined;
  terminal?: boolean | undefined;
  askedBy?: string | undefined;
  turn?: string | undefined;
  depth?: number;
  attachments?: string[];
}
/** Insert one message with the next sequence number. Validate everything before this call: it must not fail half way. */
const lastReady = new WeakSet<object>();
/** The time of each chat's newest message, kept apart so the sidebar orders thousands of chats without reading a message for each (the newest of a thread was one index seek per thread). Made once per database handle and filled from the messages that exist. */
export function ensureLast(db: Db): void {
  if (lastReady.has(db)) return;
  db.run('CREATE TABLE IF NOT EXISTS "chat_thread_last" ("thread" TEXT PRIMARY KEY, "at" INTEGER NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS "chat_agent_opened" ("thread" TEXT PRIMARY KEY, person TEXT NOT NULL, at INTEGER NOT NULL)');
  db.run(
    "INSERT OR IGNORE INTO chat_thread_last (thread, at) SELECT thread, MAX(createdAt) FROM chat_message WHERE deleted_at IS NULL GROUP BY thread",
  );
  lastReady.add(db);
}

export function insertMessage(ctx: Pick<ChatCtx, "db" | "now">, thread: string, m: NewMessage): MessageRec {
  const now = ctx.now();
  ensureLast(ctx.db);
  const id = m.id ?? mintId("msg", now);
  const seq = nextSeq(ctx.db, thread);
  ctx.db.run(
    `INSERT INTO chat_message (id, thread, threadSeq, author, kind, body, blocks, replyTo, via, depth, attachments, pinned, reactions, editedAt, createdAt, version, updated_at, deleted_at, askedBy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', NULL, ?, 0, ?, NULL, ?)`,
    id,
    thread,
    seq,
    m.author,
    m.kind,
    m.body,
    JSON.stringify(m.blocks ?? []),
    m.replyTo ?? null,
    m.via || m.paidBy || m.filledBy || m.turn || m.terminal
      ? JSON.stringify({ ...m.via, ...(m.paidBy ? { paidBy: m.paidBy } : {}), ...(m.filledBy ? { filledBy: m.filledBy } : {}), ...(m.turn ? { turn: m.turn } : {}), ...(m.terminal ? { terminal: true } : {}) })
      : null,
    m.depth ?? 0,
    JSON.stringify(m.attachments ?? []),
    now,
    now,
    m.askedBy ?? null,
  );
  ctx.db.run(
    "INSERT INTO chat_thread_last (thread, at) VALUES (?, ?) ON CONFLICT(thread) DO UPDATE SET at = MAX(at, excluded.at)",
    thread,
    now,
  );
  return messageBy(ctx.db, id)!;
}

// ---- channels ---------------------------------------------------------------------------------------------------------------------------------------

export interface ChannelRec {
  id: string;
  mainThread: string;
  name: string;
  topic?: string;
  visibility: "public" | "invite";
  folderId?: string;
  recordId?: string;
  archived: boolean;
  createdBy?: string;
  createdAt: number;
}
export function channelOf(r: Row): ChannelRec {
  const o: ChannelRec = {
    id: str(r["id"]),
    mainThread: str(r["mainThread"]),
    name: str(r["name"]),
    visibility: str(r["visibility"]) === "public" ? "public" : "invite",
    archived: flag(r["archived"]),
    createdAt: num(r["createdAt"]),
  };
  const topic = optStr(r["topic"]);
  if (topic !== undefined) o.topic = topic;
  const folderId = optStr(r["folderId"]);
  if (folderId !== undefined) o.folderId = folderId;
  const recordId = optStr(r["recordId"]);
  if (recordId !== undefined) o.recordId = recordId;
  const createdBy = optStr(r["createdBy"]);
  if (createdBy !== undefined) o.createdBy = createdBy;
  return o;
}
export function channelBy(db: Db, id: string): ChannelRec | null {
  const r = (db.all("SELECT * FROM chat_channel WHERE id = ?", id) as Row[])[0];
  return r ? channelOf(r) : null;
}
/** The live channel of a record (a Project or Journey channel), or null. */
export function channelOfRecord(db: Db, recordId: string): ChannelRec | null {
  const r = (
    db.all(
      "SELECT * FROM chat_channel WHERE recordId = ? AND archived = 0 ORDER BY createdAt LIMIT 1",
      recordId,
    ) as Row[]
  )[0];
  return r ? channelOf(r) : null;
}
/** A name compared the way people read it: case and runs of spaces do not make two channels. */
export const nameKey = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();
export function channelByName(db: Db, name: string): ChannelRec | null {
  const r = (
    db.all("SELECT * FROM chat_channel WHERE nameKey = ? AND archived = 0 LIMIT 1", nameKey(name)) as Row[]
  )[0];
  return r ? channelOf(r) : null;
}

export function insertChannel(
  ctx: Pick<ChatCtx, "db" | "now">,
  c: {
    id?: string;
    mainThread: string;
    name: string;
    topic?: string | undefined;
    visibility: "public" | "invite";
    folderId?: string | undefined;
    recordId?: string | undefined;
    createdBy: string;
  },
): ChannelRec {
  const now = ctx.now();
  const id = c.id ?? mintId("chn", now);
  ctx.db.run(
    `INSERT INTO chat_channel (id, mainThread, name, nameKey, topic, visibility, folderId, recordId, archived, createdBy, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    id,
    c.mainThread,
    c.name,
    nameKey(c.name),
    c.topic ?? null,
    c.visibility,
    c.folderId ?? null,
    c.recordId ?? null,
    c.createdBy,
    now,
    now,
  );
  return channelBy(ctx.db, id)!;
}

/** The channel row of the contract. Read cursors belong to threads.mark_read, so unread is 0 here. */
export function channelOut(db: Db, c: ChannelRec): Record<string, unknown> {
  const t = threadBy(db, c.mainThread);
  return {
    channelId: c.id,
    mainThreadId: c.mainThread,
    name: c.name,
    ...(c.topic !== undefined ? { topic: c.topic } : {}),
    visibility: c.visibility,
    ...(c.folderId !== undefined ? { folderId: c.folderId } : {}),
    ...(c.recordId !== undefined ? { recordId: c.recordId } : {}),
    archived: c.archived,
    members: membersOf(db, c.mainThread)
      .filter((p) => !p.startsWith("agt_"))
      .map(refOf),
    agents: t ? (threadOut(db, t)["agents"] as unknown[]) : [],
    unread: 0,
    createdAt: c.createdAt,
  };
}

// ---- waiting blocks and plans -----------------------------------------------------------------------------------------------------------------------

export interface BlockRec {
  id: string;
  thread: string;
  message: string;
  type: string;
  state: "waiting" | "done";
  data: Record<string, unknown>;
  answer?: unknown;
  answeredBy?: string;
  answeredAt?: number;
  createdAt: number;
}
export function blockBy(db: Db, id: string): BlockRec | null {
  const r = (db.all("SELECT * FROM chat_block WHERE id = ?", id) as Row[])[0];
  if (!r) return null;
  const o: BlockRec = {
    id: str(r["id"]),
    thread: str(r["thread"]),
    message: str(r["message"]),
    type: str(r["type"]),
    state: str(r["state"]) === "done" ? "done" : "waiting",
    data: parseJson(r["data"], {}),
    createdAt: num(r["createdAt"]),
  };
  if (r["answer"] !== null && r["answer"] !== undefined) o.answer = parseJson<unknown>(r["answer"], null);
  const by = optStr(r["answeredBy"]);
  if (by !== undefined) o.answeredBy = by;
  const at = optNum(r["answeredAt"]);
  if (at !== undefined) o.answeredAt = at;
  return o;
}
export function insertBlock(
  ctx: Pick<ChatCtx, "db" | "now">,
  b: { id: string; thread: string; message: string; type: string; data: Record<string, unknown> },
): void {
  ctx.db.run(
    "INSERT INTO chat_block (id, thread, message, type, state, data, createdAt) VALUES (?, ?, ?, ?, 'waiting', ?, ?)",
    b.id,
    b.thread,
    b.message,
    b.type,
    JSON.stringify(b.data),
    ctx.now(),
  );
}

export interface PlanStep {
  stepId: string;
  text: string;
  state: "todo" | "doing" | "done" | "skipped";
  detail?: string;
}
export interface PlanRec {
  id: string;
  thread: string;
  block: string;
  title: string;
  state: "proposed" | "approved" | "rejected" | "done";
  steps: PlanStep[];
  docFileId?: string;
  createdAt: number;
}
export function planBy(db: Db, id: string): PlanRec | null {
  const r = (db.all("SELECT * FROM chat_plan WHERE id = ?", id) as Row[])[0];
  if (!r) return null;
  const o: PlanRec = {
    id: str(r["id"]),
    thread: str(r["thread"]),
    block: str(r["block"]),
    title: str(r["title"]),
    state: str(r["state"]) as PlanRec["state"],
    steps: parseJson(r["steps"], []),
    createdAt: num(r["createdAt"]),
  };
  const doc = optStr(r["docFileId"]);
  if (doc !== undefined) o.docFileId = doc;
  return o;
}
export function insertPlan(
  ctx: Pick<ChatCtx, "db" | "now">,
  p: { id: string; thread: string; block: string; title: string; steps: PlanStep[]; docFileId?: string | undefined },
): void {
  ctx.db.run(
    "INSERT INTO chat_plan (id, thread, block, title, state, steps, docFileId, createdAt) VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?)",
    p.id,
    p.thread,
    p.block,
    p.title,
    JSON.stringify(p.steps),
    p.docFileId ?? null,
    ctx.now(),
  );
}

/** Change one block inside its message's blocks JSON (the answer, the plan state) so a replica reading only messages sees it. */
export function patchBlockInMessage(
  db: Db,
  messageId: string,
  blockId: string,
  patch: (block: Record<string, unknown>) => Record<string, unknown>,
): void {
  const m = messageBy(db, messageId);
  if (!m) return;
  const blocks = m.blocks.map((b) => (b["id"] === blockId ? patch(b) : b));
  db.run("UPDATE chat_message SET blocks = ? WHERE id = ?", JSON.stringify(blocks), messageId);
}
