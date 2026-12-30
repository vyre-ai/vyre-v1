// gate.matter.*: one agent holds a matter before a message leaves (lib/matter.ts). take checks and writes in one go, with no await between, so of two in the same second only one gets it.
import { ITSELF, SOMEONE, addressKey, namedMatter, writingLine } from "../../../lib/matter.ts";
import { mintUuid } from "../../../lib/ids.ts";
import { isHostService } from "../../../lib/trust.ts";
import { getHold, mayHandle, raise } from "../projections.ts";
import type { GateCtx, Hold } from "../projections.ts";

const DAY = 86_400_000;
/** Longer than a card lives (impl.ts), so a row can not outlive its card unnoticed. */
const CARD = 8 * DAY;

interface Row {
  attempt: string;
  person_key: string;
  subject: string;
  agent_id: string;
  thread_id: string;
  /** Whose agent it was. */
  person: string | null;
  state: "sending" | "sent" | "waiting";
  task_id: string | null;
  until_at: number;
}

const serverOnly = (ctx: GateCtx): void => {
  if (!isHostService(ctx.principal) && !(ctx.origin === "gate" && (ctx.depth ?? 0) === 0))
    raise(ctx, "permission.role_lacks_permission", "Only the server marks this.", { reason: "system_only" });
};

/** Whoever makes this try wait for a person: another agent, or this one on the same subject from another chat. */
const otherOf = (held: Row[], agentId: string, thread: string, subjects: string[]): Row | undefined =>
  held.find((r) => r.agent_id !== agentId || (thread !== "" && r.thread_id !== "" && r.thread_id !== thread && subjects.includes(r.subject)));

/** Every key a recipient is known by: the address, and the contact it belongs to. */
async function keysOf(ctx: GateCtx, address: string): Promise<string[]> {
  const key = addressKey(address);
  const got = (await ctx.call?.("contacts.resolve", address.includes("@") ? { email: key } : { phone: address }).catch(() => null)) as { sure?: { recordId?: string }[] } | null | undefined;
  const record = got?.sure?.[0]?.recordId;
  return record === undefined ? [key] : [key, record];
}

const marks = (n: number): string => Array.from({ length: n }, () => "?").join(", ");

/** A waiting row counts until its card is turned down or runs out. A yes sends it, and from then on it counts for a day. */
function live(ctx: GateCtx, r: Row, now: number): boolean {
  if (r.until_at <= now) return false;
  if (r.state !== "waiting" || r.task_id === null) return true;
  const hold = ctx.db.all(`SELECT state, decided_at FROM gate_holds WHERE task_id = ?`, r.task_id)[0] as { state?: unknown; decided_at?: unknown } | undefined;
  if (hold?.state === "approved" && typeof hold.decided_at === "number") return hold.decided_at + DAY > now;
  return hold?.state !== "denied" && hold?.state !== "expired";
}

export async function matterTake(
  ctx: GateCtx,
  input: { people: string[][]; subjects: string[]; agentId: string; threadId?: string; person?: string; sendAt?: number; yes?: boolean; peek?: boolean },
): Promise<{ result: "ok" | "asks" | "taken"; attempt?: string; agentId?: string; address?: string }> {
  serverOnly(ctx);
  const now = ctx.now();
  const thread = input.threadId ?? "";
  ctx.db.run(`DELETE FROM gate_matter WHERE until_at <= ?`, now);
  const keys = [...new Set(input.people.flat())];
  if (keys.length === 0) return { result: "ok" };
  const held = (ctx.db.all(`SELECT * FROM gate_matter WHERE person_key IN (${marks(keys.length)})`, ...keys) as unknown as Row[]).filter((r) => live(ctx, r, now));
  // somebody else on the same subject: never a second message. A text has no subject, so nothing says two are about one thing: a person decides
  const taken = held.find((r) => r.agent_id !== input.agentId && r.subject !== "" && input.subjects.includes(r.subject));
  if (taken) return { result: "taken", agentId: taken.agent_id, address: input.people.find((p) => p.includes(taken.person_key))?.[0] ?? taken.person_key };
  // somebody else on another subject, or this agent on the same one from another chat: a person says yes first
  const other = otherOf(held, input.agentId, thread, input.subjects);
  const result = !other || input.yes === true ? ("ok" as const) : ("asks" as const);
  const who = other ? { agentId: other.agent_id, address: input.people.find((p) => p.includes(other.person_key))?.[0] ?? other.person_key } : {};
  // nothing is written for a try that will not go on
  if (input.peek === true || result === "asks") return { result, ...who };
  const attempt = mintUuid(now);
  const until = Math.max(input.sendAt ?? now, now) + DAY;
  for (const key of keys)
    for (const subject of new Set(input.subjects))
      ctx.db.run(
        `INSERT INTO gate_matter (attempt, person_key, subject, agent_id, thread_id, person, state, task_id, until_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        attempt, key, subject, input.agentId, thread, input.person ?? null, "sending", until,
      );
  return { result, attempt, ...who };
}

/** How a try ended. sent: it left (or waits for its time). free: nobody can have got it. dropped: as free, and no later press can send it either, so its card holds nothing. waiting: a card waits for a yes. A try nobody settles stays held, as one that may have left. */
export async function matterSettle(ctx: GateCtx, input: { attempt: string; outcome: "sent" | "free" | "waiting" | "dropped"; taskId?: string }): Promise<{ ok: boolean }> {
  serverOnly(ctx);
  // the card this message waited on is answered: its rows go, so only the message holds from here, or nothing does when it was dropped
  const answered = (): void => {
    ctx.db.run(
      `DELETE FROM gate_matter WHERE state = ? AND EXISTS (SELECT 1 FROM gate_matter s WHERE s.attempt = ? AND s.person_key = gate_matter.person_key AND s.subject = gate_matter.subject AND s.agent_id = gate_matter.agent_id)`,
      "waiting", input.attempt,
    );
  };
  if (input.outcome === "free" || input.outcome === "dropped") {
    if (input.outcome === "dropped") answered();
    ctx.db.run(`DELETE FROM gate_matter WHERE attempt = ?`, input.attempt);
  } else if (input.outcome === "waiting")
    ctx.db.run(`UPDATE gate_matter SET state = ?, task_id = ?, until_at = MAX(until_at, ?) WHERE attempt = ?`, "waiting", input.taskId ?? null, ctx.now() + CARD, input.attempt);
  else {
    ctx.db.run(`UPDATE gate_matter SET state = ? WHERE attempt = ?`, "sent", input.attempt);
    answered();
  }
  return { ok: true };
}

/** A person lets an agent write to someone again. Only for what is theirs to decide: a waiting card they may answer, or their own agent. An owner or admin for all. What is not theirs counts as nothing there. */
export async function matterFree(ctx: GateCtx, input: { address: string }): Promise<{ freed: number }> {
  if (ctx.principal.kind !== "person") raise(ctx, "permission.role_lacks_permission", "Only a person can do this.", { reason: "person_only" });
  const me = (await ctx.call?.("identity.whoami", {}).catch(() => null)) as { roles?: unknown } | null | undefined;
  const all = Array.isArray(me?.roles) && me.roles.some((r) => r === "owner" || r === "admin");
  const rows = ctx.db.all(`SELECT * FROM gate_matter WHERE person_key = ?`, addressKey(input.address)) as unknown as Row[];
  const mine = rows.filter((r) => {
    if (all) return true;
    const card = r.state === "waiting" && r.task_id !== null ? getHoldByTask(ctx, r.task_id) : undefined;
    return card ? mayHandle(ctx, card) : r.person === ctx.principal.id;
  });
  for (const a of new Set(mine.map((r) => r.attempt))) ctx.db.run(`DELETE FROM gate_matter WHERE attempt = ?`, a);
  return { freed: mine.length };
}

function getHoldByTask(ctx: GateCtx, taskId: string): Hold | undefined {
  const row = ctx.db.all(`SELECT id FROM gate_holds WHERE task_id = ?`, taskId)[0] as { id?: string } | undefined;
  return row?.id ? getHold(ctx, row.id) : undefined;
}

/**
 * A waiting message is changed to go to somebody else: the hold moves with it, so the old person is free and the new one is held while the card waits.
 * Refused when another agent already writes to the new person about this. Returns how to move it back.
 */
export async function matterMove(ctx: GateCtx, h: Hold, next: unknown, refused = "Another agent is already writing to that person about this, so the change was not saved."): Promise<() => void> {
  const rows = ctx.db.all(`SELECT * FROM gate_matter WHERE task_id = ? AND state = ?`, h.taskId, "waiting") as unknown as Row[];
  const first = rows[0];
  if (!first) return () => undefined;
  const was = namedMatter(h.input);
  const now = namedMatter(next);
  const same = (a: string[], b: string[]): boolean => JSON.stringify(a.map(addressKey).sort()) === JSON.stringify(b.map(addressKey).sort());
  if (same(was.to, now.to) && was.subjects[0] === now.subjects[0]) return () => undefined;
  const keys: string[] = [];
  for (const address of now.to) keys.push(...(await keysOf(ctx, address)));
  // the old subject goes, the subject of a mail being answered stays
  const subjects = [...new Set([...rows.map((r) => r.subject).filter((s) => s !== was.subjects[0]), ...now.subjects])];
  const clash = keys.length
    ? (ctx.db.all(`SELECT * FROM gate_matter WHERE person_key IN (${marks(keys.length)}) AND agent_id != ?`, ...keys, first.agent_id) as unknown as Row[]).find(
        (r) => live(ctx, r, ctx.now()) && r.subject !== "" && subjects.includes(r.subject),
      )
    : undefined;
  if (clash) raise(ctx, "validation.precondition_failed", refused, { reason: "matter_taken" });
  const put = (list: Row[]): void => {
    ctx.db.run(`DELETE FROM gate_matter WHERE attempt = ?`, first.attempt);
    for (const r of list)
      ctx.db.run(
        `INSERT INTO gate_matter (attempt, person_key, subject, agent_id, thread_id, person, state, task_id, until_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r.attempt, r.person_key, r.subject, r.agent_id, r.thread_id, r.person, r.state, r.task_id, r.until_at,
      );
  };
  put([...new Set(keys)].flatMap((person_key) => subjects.map((subject) => ({ ...first, person_key, subject }))));
  return () => put(rows);
}

/**
 * What the card of a waiting message says about others writing to the same person, as things stand now: a card drawn again keeps or gains the warning. "" when nobody does.
 * The agent is named only to the person it writes for; anyone else who edits or allows the card reads "Someone else here".
 */
export async function matterLine(ctx: GateCtx, h: Hold, input: unknown = h.input): Promise<string> {
  const own = ctx.db.all(`SELECT * FROM gate_matter WHERE task_id = ?`, h.taskId) as unknown as Row[];
  const first = own[0];
  if (!first) return "";
  const to = namedMatter(input).to;
  const keys = [...new Set([...own.map((r) => r.person_key), ...(await Promise.all(to.map((a) => keysOf(ctx, a)))).flat()])];
  const held = (ctx.db.all(`SELECT * FROM gate_matter WHERE person_key IN (${marks(keys.length)})`, ...keys) as unknown as Row[]).filter((r) => r.task_id !== h.taskId && live(ctx, r, ctx.now()));
  // the row kept under an address the card names says it in the card's own words
  held.sort((a, b) => Number(to.some((t) => addressKey(t) === b.person_key)) - Number(to.some((t) => addressKey(t) === a.person_key)));
  const other = otherOf(held, first.agent_id, first.thread_id, own.map((r) => r.subject));
  if (!other) return "";
  let who = other.agent_id === first.agent_id ? ITSELF : SOMEONE;
  if (who === SOMEONE && ctx.principal.kind === "person" && ctx.principal.id === first.person) {
    const got = (await ctx.call?.("agents.get", { agentId: other.agent_id }).catch(() => null)) as { agent?: { name?: string } } | null | undefined;
    who = got?.agent?.name ?? SOMEONE;
  }
  return writingLine(who, to.find((a) => addressKey(a) === other.person_key) ?? to[0] ?? other.person_key);
}
