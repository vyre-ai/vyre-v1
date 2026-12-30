// Ask for access (spec 4.8, 2.3, ARCH 4.13): access.request, the requests list, approve and decline.
// A request grants nothing. The grant exists only once somebody who may decide approves, as that person.
// Any member may ask for any resource id. The request is written down the same way for a thing that is there and for one that is not: same answer, same event, same row in the asker's own list, same count
// towards the limit. Only afterwards the server puts a Needs you card in front of each person who may decide (request-cards.ts), so neither the answer nor its speed says what exists.
import { checkSpaceGiven } from "./places.ts";
import { authorize } from "../../../kernel/src/authorize/index.ts";
import type { Level } from "../../../kernel/src/authorize/index.ts";
import { grantView, nid, page, raise, storeOf, decisionSnapshot, isPrivateAgent, isTrashed } from "../projections.ts";
import { thingName } from "../../../lib/thing-name.ts";
import { chatSaysYes } from "./check.ts";
import { keptByItsPerson, mineInVault, PRIVATE_AGENT_FILES, PRIVATE_AGENT_STAYS, writesPrivateHome } from "./share.ts";
import { mayReadNote, noteFrom } from "./request-note.ts";
import type { NoteCtx } from "./request-note.ts";
import type { AccessCtx, AccessStore, GrantRec, ResourceRef } from "../projections.ts";

/** The part of the host Ctx these handlers use besides AccessCtx. */
export interface AskCtx extends AccessCtx {
  actingFor?: string;
  /** The chat the ask was made from, when it was made in one. */
  thread?: string;
  call(cap: string, input: unknown): Promise<unknown>;
  log: { warn(msg: string, attrs?: Record<string, unknown>): void };
}

const LEVELS: readonly Level[] = ["view", "use", "edit", "manage"];
const RANK: Record<string, number> = { view: 1, use: 2, edit: 3, manage: 4 };

export interface RequestRow {
  id: string;
  requester: string;
  /** The person it was made for: an agent can ask for more than one. */
  asked_for?: string | null;
  resource_type: string;
  resource_id: string;
  level: Level;
  note: string | null;
  /** What an agent had read when it wrote the note (request-note.ts); null when a person wrote it. */
  note_from?: string | null;
  state: "waiting" | "granted" | "declined";
  idem_key: string;
  approvers_json: string;
  task_ids_json: string;
  at: number;
  decided_by: string | null;
  decided_at: number | null;
  decision_note: string | null;
  grant_id: string | null;
}

/** The person a call is for: the signed-in person, or the person an agent acts for. */
export function personOf(ctx: AskCtx): string {
  if (ctx.principal.kind === "person") return ctx.principal.id;
  if (ctx.actingFor) return ctx.actingFor;
  return raise(ctx.trace.traceId, "permission.no_grant", "Only a person can ask for access.");
}

export const asRow = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
export const strOf = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

/** The note of an ask, for the places that many read or that keep it: only what a person wrote. An agent's is read in the list, where each reader is checked. */
export const plainNote = (r: RequestRow): string | null => (r.note_from ? null : r.note);

/** An agent is always told that the ask is its person's. Told the truth, it would learn from its own name there that its person has the thing. */
const seenBy = (ctx: AskCtx, r: RequestRow, me: string) =>
  ctx.principal.kind === "agent" && r.requester === ctx.principal.id
    ? { ...requestOut(r, r.requester), requester: me }
    : requestOut(r, me);

/** The same without the note, when this reader may not have it. */
const shownTo = async (ctx: AskCtx & NoteCtx, r: RequestRow, me: string) =>
  seenBy(ctx, (await mayReadNote(ctx, r.note_from, me)) ? r : { ...r, note: null }, me);

/** An own ask of `me`: made by them, or made for them by the agent that calls. What the same agent asked for somebody else is not theirs. */
const isOwn = (ctx: AskCtx, r: RequestRow, me: string): boolean =>
  r.requester === me || (r.requester === ctx.principal.id && r.asked_for === me);

/** `me`: who reads it. Somebody who decides gets the id of their own card; the asker gets an id made from the request, so it says nothing about whether anybody has a card. */
export function requestOut(r: RequestRow, me: string) {
  const at = (JSON.parse(r.approvers_json) as string[]).indexOf(me);
  return {
    id: r.id,
    requester: r.requester,
    resource: { type: r.resource_type, id: r.resource_id },
    level: r.level,
    ...(r.note ? { note: r.note } : {}),
    state: r.state,
    taskId: (JSON.parse(r.task_ids_json) as string[])[at] ?? `tsk_${r.id.slice(4)}`,
    at: r.at,
  };
}

export const requestById = (ctx: AccessCtx, id: string): RequestRow | undefined =>
  ctx.db.all(`SELECT * FROM access_requests WHERE id = ?`, id)[0] as RequestRow | undefined;

export function allows(
  ctx: AccessCtx,
  store: AccessStore,
  principal: string,
  perm: string | null,
  level: Level,
  resource: ResourceRef,
): boolean {
  return (
    authorize(decisionSnapshot(store), { principal, action: { perm, level }, resource, now: ctx.now() }).effect ===
    "allow"
  );
}

function activePeople(store: AccessStore): string[] {
  return [...store.principals.values()]
    .filter((p) => p.kind === "person" && p.status === "active")
    .map((p) => p.id)
    .sort();
}

/** The admins: people whose roles carry access.manage. They decide requests for the Space, and stand in when a resource has no Manage holder. A role carries the permission for the whole Space, so the roles decide this, not a grant on one resource. */
export function adminsOf(_ctx: AccessCtx, store: AccessStore): string[] {
  const snap = store.snapshot();
  return activePeople(store).filter((id) => snap.info(id)?.perms.has("access.manage") === true);
}

const onlyItsPerson = (store: AccessStore, resource: ResourceRef): string | null => {
  const res = store.resources.get(resource.id);
  return res && res.type === resource.type ? keptByItsPerson(store, res) : null;
};

/** Who may decide a request for this resource: its Manage holders, or the admins for the Space and when nobody holds Manage. The requester never decides their own. */
export function approversFor(ctx: AccessCtx, store: AccessStore, resource: ResourceRef, requester: string): string[] {
  const people = activePeople(store).filter((id) => id !== requester);
  const only = onlyItsPerson(store, resource);
  if (only !== null) return people.includes(only) ? [only] : [];
  const holders =
    resource.type === "space" ? [] : people.filter((id) => allows(ctx, store, id, null, "manage", resource));
  if (holders.length > 0) return holders;
  return adminsOf(ctx, store).filter((id) => id !== requester);
}

/** What a thing is called in front of somebody who may not know its name. */
const plainTitle = (resource: ResourceRef): string => `this ${resource.type === "thread" ? "chat" : resource.type}`;

/** The name of a thing as the caller of this action may read it, else "this folder". */
export async function titleOf(ctx: AskCtx, resource: ResourceRef): Promise<string> {
  const plain = plainTitle(resource);
  try {
    return (await thingName((cap, input) => ctx.call(cap, input), resource)) ?? plain;
  } catch (e) {
    ctx.log.warn("access request: the name of the thing could not be read", {
      type: resource.type,
      error: e instanceof Error ? e.message : String(e),
    });
    return plain;
  }
}

/** Asks per requester in the last hour, real or not. Memory only: a restart forgets it, which costs a requester a fresh allowance and leaks nothing. */
export const ASK_LIMIT = 20;
export const ASK_WINDOW_MS = 3_600_000;
const asks = new Map<string, number[]>();
function countAsk(ctx: AskCtx, requester: string): void {
  const now = ctx.now();
  const recent = (asks.get(requester) ?? []).filter((t) => now - t < ASK_WINDOW_MS);
  if (recent.length >= ASK_LIMIT)
    raise(
      ctx.trace.traceId,
      "rate_limit.exceeded",
      "You have asked for access many times in the last hour. Try again later.",
    );
  recent.push(now);
  asks.set(requester, recent);
}
/** Test hook: forget every requester's count. */
export const resetAskLimit = (): void => asks.clear();

const exists = (ctx: AccessCtx, store: AccessStore, r: ResourceRef): boolean =>
  r.type === "space" ? r.id === ctx.space : store.resources.get(r.id)?.type === r.type;

/** May this person reach the thing at this level, by the grants and, for a chat, by being in it? */
async function sees(ctx: AccessCtx, store: AccessStore, who: string, level: Level, r: ResourceRef): Promise<boolean> {
  return (
    exists(ctx, store, r) &&
    allows(ctx, store, who, null, level, r) &&
    (await chatSaysYes(ctx, { principal: { kind: "person", id: who }, action: { level }, resource: r }))
  );
}

export async function requestCreate(
  ctx: AskCtx & NoteCtx,
  input: { resource: ResourceRef; level: Level; note?: string; idempotencyKey: string },
) {
  const store = storeOf(ctx);
  // an agent asks for itself when its person already has that level: the person who decides shares the thing with the agent, one press. An agent never asks for more than its person has; then the ask is the person's, as before
  const asker = personOf(ctx);
  const requester =
    ctx.principal.kind === "agent" && (await sees(ctx, store, asker, input.level, input.resource))
      ? ctx.principal.id
      : asker;
  if (!LEVELS.includes(input.level))
    raise(ctx.trace.traceId, "validation.bad_input", "level is view, use, edit or manage");
  const roles = store.rolesOf(requester);
  if (roles.length > 0 && roles.every((r) => r === "rol_guest"))
    raise(
      ctx.trace.traceId,
      "permission.guest_cannot_request",
      "Guests work inside the access they were given and cannot ask for more.",
    );

  // an agent's asks for this person and the person's own together: a second one next to the first would tell it that its person has the thing
  const whose = ctx.principal.kind === "agent" ? [ctx.principal.id, asker] : [asker];
  const mine = whose
    .flatMap((who) => ctx.db.all(`SELECT * FROM access_requests WHERE requester = ?`, who) as RequestRow[])
    .filter((r) => isOwn(ctx, r, asker));
  const again = mine.find((r) => r.idem_key === input.idempotencyKey);
  if (again) return { request: await shownTo(ctx, again, asker) };
  countAsk(ctx, asker);
  const resource = { type: input.resource.type, id: input.resource.id };
  const waiting = mine.find(
    (r) => r.state === "waiting" && r.resource_type === resource.type && r.resource_id === resource.id,
  );
  const able = approversFor(ctx, store, resource, waiting?.requester ?? requester);
  const approvers = exists(ctx, store, resource) ? able : [];
  const open = await sees(ctx, store, asker, "view", resource);
  // said only to somebody who can open the thing: to anybody else it would say that it is there
  if (approvers.length === 0 && open)
    raise(ctx.trace.traceId, "validation.precondition_failed", "Nobody can decide this request.");
  const inChat = {
    ...(ctx.thread ? { threadId: ctx.thread } : {}),
    ...(ctx.thread && ctx.principal.kind === "agent" ? { agentId: ctx.principal.id } : {}),
  };
  const tell = (r: RequestRow): void => {
    const { taskId } = requestOut(r, r.requester);
    ctx.emit("access.requested", r.id, {
      requestId: r.id,
      resource,
      level: r.level,
      requester: r.requester,
      taskId,
      ...inChat,
    });
  };

  if (waiting) {
    // asked again: the same request, and whoever may decide by now and has no card yet gets one
    const before = JSON.parse(waiting.approvers_json) as string[];
    const all = [...before, ...approvers.filter((id) => !before.includes(id))];
    ctx.db.run(`UPDATE access_requests SET approvers_json = ? WHERE id = ?`, JSON.stringify(all), waiting.id);
    const row = requestById(ctx, waiting.id)!;
    tell(row);
    return { request: await shownTo(ctx, row, asker) };
  }

  const id = nid("arq");
  ctx.db.run(
    `INSERT INTO access_requests (id, requester, asked_for, resource_type, resource_id, level, note, note_from, state, idem_key, approvers_json, task_ids_json, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    requester,
    asker,
    resource.type,
    resource.id,
    input.level,
    input.note ?? null,
    noteFrom(ctx, asker),
    "waiting",
    input.idempotencyKey,
    JSON.stringify(approvers),
    "[]",
    ctx.now(),
  );
  const row = requestById(ctx, id)!;
  tell(row);
  // asked in a chat: the ask lands there as a card the deciders can answer in place (Needs you has its own). Everybody in the chat reads it, so it never names the thing
  if (ctx.thread) {
    const block = requestBlock(row, plainTitle(resource), inChat);
    try {
      await ctx.call("chat.post", { threadId: ctx.thread, body: "", blocks: [block], idempotencyKey: `${id}:card` });
    } catch (e) {
      ctx.log.warn("access request: the chat card was not posted", {
        requestId: id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return { request: await shownTo(ctx, row, asker) };
}

/** The card of a request, in Needs you and in the chat it was asked in. */
export const requestBlock = (
  r: RequestRow,
  resourceTitle: string,
  inChat: { threadId?: string; agentId?: string },
) => ({
  type: "access_request",
  v: 1,
  data: {
    requestId: r.id,
    requester: r.requester,
    resource: { type: r.resource_type, id: r.resource_id },
    resourceTitle,
    level: r.level,
    ...(plainNote(r) ? { note: plainNote(r)! } : {}),
    state: "waiting",
    ...inChat,
  },
});

export async function requestsList(
  ctx: AskCtx & NoteCtx,
  input: { mine?: boolean; state?: "waiting" | "granted" | "declined"; cursor?: string; limit?: number },
) {
  const me = personOf(ctx);
  const all = (ctx.db.all(`SELECT * FROM access_requests`) as RequestRow[])
    .filter((r) =>
      input.mine
        ? isOwn(ctx, r, me)
        : r.requester !== ctx.principal.id && (JSON.parse(r.approvers_json) as string[]).includes(me),
    )
    .filter((r) => !input.state || r.state === input.state)
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  const p = page(all, input.cursor, input.limit);
  const requests = await Promise.all(p.rows.map((r) => shownTo(ctx, r, me)));
  return { requests, total: p.total, ...(p.next ? { next: p.next } : {}) };
}

/** Load a waiting request the caller may decide. Anyone else gets "not found", so request ids leak nothing. */
function decidable(ctx: AskCtx, requestId: string): { row: RequestRow; me: string } {
  const me = personOf(ctx);
  const row = requestById(ctx, requestId);
  const store = storeOf(ctx);
  const only = row ? onlyItsPerson(store, { type: row.resource_type, id: row.resource_id }) : null;
  const may =
    row &&
    (only === null || only === me) &&
    ((JSON.parse(row.approvers_json) as string[]).includes(me) ||
      (row.requester !== me &&
        exists(ctx, store, { type: row.resource_type, id: row.resource_id }) &&
        approversFor(ctx, store, { type: row.resource_type, id: row.resource_id }, row.requester).includes(me)));
  if (!row || !may) return raise(ctx.trace.traceId, "validation.not_found", "No such request.");
  if (row.state !== "waiting") return raise(ctx.trace.traceId, "validation.precondition_failed", "Already decided.");
  return { row, me };
}

/** The chat an agent asked in, read back from the request's own card: the caller holds one of the tasks, not necessarily the first. Empty for a request made anywhere else. */
async function chatOf(ctx: AskCtx, row: RequestRow): Promise<{ threadId?: string; agentId?: string }> {
  for (const taskId of JSON.parse(row.task_ids_json) as string[]) {
    try {
      const t = asRow(asRow(await ctx.call("tasks.get", { taskId }))?.["task"]);
      const d = asRow(asRow(Array.isArray(t?.["blocks"]) ? (t!["blocks"] as unknown[])[0] : undefined)?.["data"]);
      const threadId = strOf(d?.["threadId"]),
        agentId = strOf(d?.["agentId"]);
      return { ...(threadId ? { threadId } : {}), ...(agentId ? { agentId } : {}) };
    } catch {
      /* another approver's card: the next one is the caller's */
    }
  }
  return {};
}

/** Close the card of the person who decided. The cards of the others are theirs alone and close from the event (tasks.source_settle). A card that cannot close is logged; the decision stands. */
async function closeCard(ctx: AskCtx, row: RequestRow, to: "done" | "canceled", note: string): Promise<void> {
  const at = (JSON.parse(row.approvers_json) as string[]).indexOf(personOf(ctx));
  const taskId = (JSON.parse(row.task_ids_json) as string[])[at];
  if (taskId === undefined) return;
  try {
    await ctx.call("tasks.transition", { taskId, to, note });
  } catch (e) {
    ctx.log.warn("access request card did not close", {
      requestId: row.id,
      taskId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

export async function requestsApprove(ctx: AskCtx, input: { requestId: string; level?: Level }) {
  const { row, me } = decidable(ctx, input.requestId);
  const store = storeOf(ctx);
  const level = input.level ?? row.level;
  if (!LEVELS.includes(level)) raise(ctx.trace.traceId, "validation.bad_input", "level is view, use, edit or manage");
  const resource = { type: row.resource_type, id: row.resource_id };
  // the ask can be older than the Trash, and something deleted for good keeps the same mark (consumers.ts): a yes to something nobody can open would say "given" and mean nothing
  const that = `That ${resource.type === "thread" ? "chat" : resource.type}`;
  if (!exists(ctx, store, resource))
    raise(ctx.trace.traceId, "validation.precondition_failed", `${that} is not there any more.`);
  if (isTrashed(store.resources.get(resource.id)))
    raise(ctx.trace.traceId, "validation.precondition_failed", `${that} was deleted.`);
  // yes to a request is giving, so the private rule holds here too: a person's Assistant and an outside agent they connected are never given to anyone
  if (resource.type === "agent" && isPrivateAgent(store, resource.id))
    raise(ctx.trace.traceId, "validation.precondition_failed", PRIVATE_AGENT_STAYS);
  const asked = store.resources.get(resource.id);
  const mine = asked ? mineInVault(store, asked) : null;
  if (mine) raise(ctx.trace.traceId, "validation.precondition_failed", mine);
  const asker = { kind: row.requester.startsWith("agt_") ? "agent" : "person", id: row.requester } as const;
  if (asked && writesPrivateHome(store, asked, asker, level))
    raise(ctx.trace.traceId, "validation.precondition_failed", PRIVATE_AGENT_FILES);
  // a delegated grant stays inside the approver's own: a Manage holder may give any level, an admin deciding for the Space gives what the request asked
  const ownLevel =
    resource.type === "space" || allows(ctx, store, me, null, "manage", resource)
      ? 4
      : LEVELS.reduce((best, l) => (allows(ctx, store, me, null, l, resource) ? Math.max(best, RANK[l]!) : best), 0);
  if (RANK[level]! > ownLevel)
    raise(ctx.trace.traceId, "permission.not_contained", "You cannot give more access than you hold yourself.");

  checkSpaceGiven(ctx, store, resource.type, {
    kind: row.requester.startsWith("agt_") ? "agent" : "person",
    id: row.requester,
  });
  // somebody who left, or is paused, gets nothing from a request they made before that
  if (store.principals.get(row.requester)?.status !== "active")
    raise(ctx.trace.traceId, "validation.precondition_failed", "The one who asked is not active in this company any more.");
  // a yes lets nobody into a chat its giver is not in: the call below runs inside this one, past the door that would have said so. That they manage it, that call asks itself
  if (!(await chatSaysYes(ctx, { principal: { kind: "person", id: me }, action: { level: "manage" }, resource })))
    raise(ctx.trace.traceId, "permission.no_grant", "Only somebody who is in this chat can let others in.");
  // who is in a chat is the chat's own list, and a grant alone opens nothing there: the yes puts the person in it, as Add people does. No place in it means no yes
  if (row.requester.startsWith("usr_")) {
    if (resource.type === "channel")
      await ctx.call("channels.members.add", { channelId: resource.id, personIds: [row.requester] });
    if (resource.type === "thread")
      await ctx.call("threads.members.add", { threadId: resource.id, personId: row.requester });
  }
  const grant: GrantRec = {
    id: nid("gnt"),
    subject: { kind: row.requester.startsWith("agt_") ? "agent" : "person", id: row.requester },
    resource,
    level,
    conditions: {},
    by: me,
    source: `request:${row.id}`,
    createdAt: ctx.now(),
  };
  store.grants.set(grant.id, grant);
  store.bump();
  ctx.emit("grant.created", grant.id, {
    grantId: grant.id,
    subject: grant.subject,
    resource,
    level,
    source: grant.source,
  });
  ctx.emit("access.changed", String(store.epoch), { epoch: store.epoch, what: "assignment", by: me });
  try {
    store.persist(ctx.db);
  } catch (e) {
    store.grants.delete(grant.id);
    store.bump();
    throw e;
  }
  ctx.db.run(
    `UPDATE access_requests SET state = ?, decided_by = ?, decided_at = ?, grant_id = ? WHERE id = ?`,
    "granted",
    me,
    ctx.now(),
    grant.id,
    row.id,
  );
  ctx.emit("access.granted", row.id, {
    requestId: row.id,
    resource,
    level,
    requester: row.requester,
    grantId: grant.id,
    ...(await chatOf(ctx, row)),
  });
  await closeCard(ctx, row, "done", "Approved");
  return { grant: grantView(grant) };
}

export async function requestsDecline(ctx: AskCtx, input: { requestId: string; note?: string }) {
  const { row, me } = decidable(ctx, input.requestId);
  ctx.db.run(
    `UPDATE access_requests SET state = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?`,
    "declined",
    me,
    ctx.now(),
    input.note ?? null,
    row.id,
  );
  ctx.emit("access.declined", row.id, {
    requestId: row.id,
    resource: { type: row.resource_type, id: row.resource_id },
    requester: row.requester,
    ...(input.note ? { note: input.note } : {}),
    ...(await chatOf(ctx, row)),
  });
  await closeCard(ctx, row, "canceled", input.note ? `Declined: ${input.note}` : "Declined");
  return { ok: true };
}
