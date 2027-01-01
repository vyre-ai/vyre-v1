// Where an agent's own folder sits in the access tree. The Agents folder is open to the Space, and what sits in it inherits that. So:
// - who may open the agent may open its folder, nobody else. Unless everybody may use the agent, its folder is taken off the tree: no Space role reaches it. What remains are the grants of its
//   person, the agent, and a copy of each grant the agent was given (none for an Assistant or a connected app);
// - a project helper's folder hangs under its project, so it is open to who may open the project;
// - the folder of an agent everybody may use stays where Files has it.
// The host writes the difference as ordinary events, at start and after any change that can move a folder. It reads the answer from what is true now, so running it again writes nothing.
import { belongsToOnePerson, givenToOthers } from "../../../lib/agent-home.ts";

export interface HomeAgent {
  id: string;
  ownerId: string;
  folderId: string;
  kind: string;
  runtime: string;
  projectId: string | null;
  threadId: string | null;
  deleted: boolean;
  /** a chat took this agent in, and opens and closes its folder with itself */
  followedByChat: boolean;
  /** that chat is closed to the Space now: a private chat, or one under a channel for invited people */
  chatClosed?: boolean;
}
export interface HomeResource {
  id: string;
  type: string;
  parent_id: string | null;
  owner_id: string | null;
  label: number;
  holds: number;
  /** set by this file when it takes a folder off the tree */
  outside?: boolean | undefined;
  /** where it sits when "Only people added" has cut it off (the snapshot then shows no parent) */
  home?: string | undefined;
  agentHome?: string;
  agentShut?: boolean;
}
export interface HomeGrant {
  id: string;
  /** "actor:usr_..", "group:..", "role:.." */
  key: string;
  level: string;
  /** who gave it, and by what choice */
  by?: string;
  source?: string;
}
export interface HomeWorld {
  resource(id: string): HomeResource | undefined;
  grantsOn(id: string): readonly HomeGrant[];
  /** the folder Files keeps this one in */
  filedIn(folderId: string): string | null;
  /** every folder and file under this folder, Trash included */
  under(folderId: string): readonly string[];
}
export interface HomeEvent {
  type: "resource.created" | "grant.revoked" | "grant.created";
  entity: "resource" | "grant";
  id: string;
  payload: Record<string, unknown>;
}

const mine = (a: HomeAgent): readonly string[] => [
  `actor:${a.ownerId}`,
  `person:${a.ownerId}`,
  `actor:${a.id}`,
  `agent:${a.id}`,
];

const registration = (r: HomeResource, to: Record<string, unknown>): HomeEvent => ({
  type: "resource.created",
  entity: "resource",
  id: r.id,
  payload: {
    id: r.id,
    type: r.type,
    parent_id: r.parent_id,
    owner_id: r.owner_id,
    label: r.label,
    holds: r.holds,
    ...to,
  },
});

const EVERYONE_KEY = "group:grp_everyone";
/** an earlier build kept copies of the agent's grants on the folder; they go */
const COPY = "gnt_agf";
const revoke = (id: string): HomeEvent => ({ type: "grant.revoked", entity: "grant", id, payload: { grantId: id } });
/** a role an audience choice added to keep the thing (Only people added) */
const keeper = (g: HomeGrant): boolean => g.key.startsWith("role:") && g.source === "audience";

/** In a closed folder only its person gives access: copies, the keeper roles, and what somebody else passed on all go. */
function passedOn(world: HomeWorld, a: HomeAgent, under: readonly string[]): HomeEvent[] {
  const keep = mine(a);
  const out: HomeEvent[] = world.grantsOn(a.id).filter(keeper).map((g) => revoke(g.id));
  for (const id of [a.folderId, ...under])
    for (const g of world.grantsOn(id)) {
      const byOther = g.by !== undefined && g.by !== a.ownerId && g.by !== a.id && !g.by.startsWith("svc");
      if (g.id.startsWith(COPY) || keeper(g) || (byOther && !keep.includes(g.key))) out.push(revoke(g.id));
    }
  return out;
}

function handBack(world: HomeWorld, a: HomeAgent, under: readonly string[]): HomeEvent[] {
  const out: HomeEvent[] = [];
  for (const id of under) {
    const r = world.resource(id);
    if (r && r.owner_id !== a.ownerId && r.owner_id !== a.id) out.push(registration(r, { owner_id: a.ownerId }));
  }
  return out;
}

/** A folder closing for the first time: what others made or were given inside it goes back to its person. */
function takeBack(world: HomeWorld, a: HomeAgent, under: readonly string[]): HomeEvent[] {
  const keep = mine(a);
  const out: HomeEvent[] = [];
  for (const id of [a.folderId, ...under])
    for (const g of world.grantsOn(id)) if (!keep.includes(g.key)) out.push(revoke(g.id));
  return out;
}

export function agentHomeChanges(world: HomeWorld, agents: readonly HomeAgent[]): HomeEvent[] {
  const out: HomeEvent[] = [];
  for (const a of agents) {
    const home = world.resource(a.folderId);
    if (!home) continue;
    const always = a.kind === "assistant" || a.runtime === "outside";
    // a deleted team agent loses its grants, which says nothing about who its folder was for: it stays as it was
    if (a.deleted && !always) continue;
    const madeFor = a.projectId ?? a.threadId ?? undefined;
    const ofChat = a.threadId !== null || a.projectId?.startsWith("thr_") === true;
    const given = givenToOthers(
      world.grantsOn(a.id).filter((g) => !keeper(g)),
      a.ownerId,
      a.id,
    );
    const sharedBeyondOwner = given.length > 0;
    // made for a chat that never took it in: nothing would ever close its folder, so it is its maker's alone
    const alone =
      belongsToOnePerson({ kind: a.kind, runtime: a.runtime, sharedBeyondOwner, ...(madeFor ? { madeFor } : {}) }) ||
      (ofChat && !a.followedByChat);
    const toSome = a.kind === "agent" && !ofChat && !always && !given.some((g) => g.key === EVERYONE_KEY);
    if (alone || toSome) {
      const closed = home.parent_id === null && home.owner_id === a.ownerId;
      const first = !closed && home.parent_id !== null;
      // "outside": an agent working for this person elsewhere does not get in through the rule for a person's own folders
      if (!closed || home.agentHome !== a.id || (home.agentShut === true) !== alone)
        out.push(
          registration(home, { parent_id: null, owner_id: a.ownerId, outside: true, agent_home: a.id, agent_shut: alone }),
        );
      const under = world.under(a.folderId);
      const gone = [...(first ? takeBack(world, a, under) : []), ...passedOn(world, a, under), ...handBack(world, a, under)];
      const seen = new Set<string>();
      for (const e of gone) if (!seen.has(e.id) && seen.add(e.id)) out.push(e);
      continue;
    }
    // closed by its chat: a closed chat is closed to the Space's owners and admins too, so the folder is not theirs either
    if (ofChat && home.home !== undefined) {
      for (const g of world.grantsOn(a.folderId))
        if (g.key.startsWith("role:"))
          out.push({ type: "grant.revoked", entity: "grant", id: g.id, payload: { grantId: g.id } });
      continue;
    }
    // closed since it was made, and its chat is closed: it stays off the tree. The chat gives its readers their hold and marks the folder closed a moment after it took the agent in; opened in between,
    // every colleague could write the new agent's instructions
    if (ofChat && a.chatClosed === true && home.parent_id === null) {
      if (home.agentHome !== a.id || home.owner_id !== a.ownerId)
        out.push(registration(home, { owner_id: a.ownerId, outside: true, agent_home: a.id, agent_shut: true }));
      for (const g of world.grantsOn(a.folderId)) if (g.key.startsWith("role:")) out.push(revoke(g.id));
      continue;
    }
    // open with the tree again: the folder is nobody's private one any more
    for (const g of world.grantsOn(a.folderId)) if (g.id.startsWith(COPY)) out.push(revoke(g.id));
    const filed = world.filedIn(a.folderId);
    const project = a.kind === "teammate" && a.projectId?.startsWith("prj_") ? a.projectId : undefined;
    const parent = project && world.resource(project) ? project : home.parent_id === null ? filed : home.parent_id;
    const moves = parent !== null && parent !== home.parent_id && world.resource(parent);
    if (moves) {
      // closed until now: it was its maker's while the agent was made, and it opens as its person's, with everything in it
      const closed = home.parent_id === null;
      if (closed) out.push(...handBack(world, a, world.under(a.folderId)));
      out.push(
        registration(home, {
          parent_id: parent,
          ...(closed && home.owner_id !== a.id ? { owner_id: a.ownerId } : {}),
          ...(home.agentHome ? { agent_home: null } : {}),
        }),
      );
    }
    else if (home.agentHome) out.push(registration(home, { agent_home: null }));
  }
  return out;
}

/**
 * An earlier build could write a folder down as the Space owner's while its agent was being made (files/handlers/roots.ts), and it stayed so: the owner could open it inside a closed project. Each goes
 * back to its agent's person, where it is. Deleted agents too, when a project or chat holds the folder. For the start only, before anybody calls: later an agent can be halfway to another person.
 */
export function homesOfOthers(world: HomeWorld, agents: readonly HomeAgent[]): HomeEvent[] {
  const out: HomeEvent[] = [];
  for (const a of agents) {
    const home = world.resource(a.folderId);
    if (!home || home.owner_id === a.ownerId || home.owner_id === a.id) continue;
    if (a.deleted && a.projectId === null && a.threadId === null) continue; // its folder stays as it was
    // closed by its chat, the snapshot shows no parent: the real one is written back, or the folder would lose its place
    out.push(registration(home, { parent_id: home.parent_id ?? home.home ?? null, owner_id: a.ownerId }));
  }
  return out;
}

interface Reads {
  all(sql: string, ...params: string[]): unknown[];
}
interface Snap {
  resource(id: string): (HomeResource & { agent_home?: string | undefined; agent_shut?: boolean | undefined }) | undefined;
  grantsOn(
    id: string,
  ):
    | readonly { key: string; derived?: boolean; row: { id: string; level: string; by?: string | undefined; source?: string | undefined } }[]
    | undefined;
}

/** What is still to be written for this Space, read from its tables and the access snapshot. Nothing before the agents and Files tables exist. */
/** The grants on a resource as the access snapshot holds them. */
export function liveGrants(snap: Pick<Snap, "grantsOn">, id: string): HomeGrant[] {
  return (snap.grantsOn(id) ?? [])
    .filter((g) => !g.derived)
    .map((g) => ({
      id: g.row.id,
      key: g.key,
      level: g.row.level,
      ...(g.row.by ? { by: g.row.by } : {}),
      ...(g.row.source ? { source: g.row.source } : {}),
    }));
}

/**
 * The agents a chat made that belong to a closed chat now, by the chat's own rule (modules/chat/handlers/owned.ts homeIsClosed): the topmost chat is a private one, or its channel is for invited people. An
 * agent of more than one chat is as closed as the most closed one, and a chat or channel that is not there counts as closed.
 */
function closedChatAgents(db: Reads): Set<string> {
  const rows = db.all(
    `WITH RECURSIVE up(agent, id, depth) AS (
       SELECT "agentId", "thread", 0 FROM chat_thread_agent WHERE "owned" = 1
       UNION SELECT up.agent, t."parentThreadId", up.depth + 1 FROM up JOIN chat_thread t ON t."id" = up.id WHERE t."parentThreadId" IS NOT NULL AND up.depth < 8
     )
     SELECT DISTINCT up.agent AS id FROM up LEFT JOIN chat_thread t ON t."id" = up.id LEFT JOIN chat_channel c ON c."id" = t."channelId"
     WHERE t."id" IS NULL OR (t."parentThreadId" IS NULL AND CASE WHEN t."channelId" IS NULL THEN t."kind" IN ('chat', 'ask') ELSE c."id" IS NULL OR c."visibility" = 'invite' END)`,
  ) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/** `atStart`: also give back the folders an earlier build wrote down as somebody else's. */
export function pendingHomeChanges(db: Reads, snap: Snap, atStart = false): HomeEvent[] {
  const tables = db.all(
    `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('agents_agent', 'files_folder', 'files_file')`,
  );
  if (tables.length < 3) return [];
  const chats =
    db.all(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_thread_agent'`).length > 0;
  const taken = new Set(
    chats
      ? (db.all(`SELECT "agentId" AS id FROM chat_thread_agent WHERE "owned" = 1`) as { id: string }[]).map((r) => r.id)
      : [],
  );
  const closed = chats ? closedChatAgents(db) : new Set<string>();
  const agents = (
    db.all(
      `SELECT "id", "ownerId", "folderId", "kind", "runtime", "projectId", "threadId", "deletedAt" FROM agents_agent WHERE "folderId" IS NOT NULL`,
    ) as (Omit<HomeAgent, "deleted" | "followedByChat"> & { deletedAt: number | null })[]
  )
    // An agent is written in its table a moment before access hears of it and of who it is shared with. Judged in that moment it looks like one person's: its folder was closed and handed to that person for good.
    .filter((a) => snap.resource(a.id) !== undefined)
    .map(({ deletedAt, ...a }) => ({ ...a, deleted: deletedAt !== null, followedByChat: taken.has(a.id), chatClosed: closed.has(a.id) }));
  const world: HomeWorld = {
    resource: (id) => {
      const r = snap.resource(id);
      return (
        r && {
          ...r,
          ...(r.agent_home ? { agentHome: r.agent_home } : {}),
          ...(r.agent_shut ? { agentShut: true } : {}),
        }
      );
    },
    grantsOn: (id) => liveGrants(snap, id),
    filedIn: (id) =>
      (db.all(`SELECT parent_id FROM files_folder WHERE id = ?`, id)[0] as { parent_id: string | null } | undefined)
        ?.parent_id ?? null,
    // CROSS JOIN keeps the order: this folder's few folders first, then their files by index. Left to choose, SQLite reads every file of the Space, for every agent, after every change of access
    under: (id) =>
      (
        db.all(
          `WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT f.id FROM files_folder f JOIN t ON f.parent_id = t.id)
           SELECT id FROM t WHERE id <> ? UNION ALL SELECT x.id FROM t CROSS JOIN files_file x ON x.folder_id = t.id`,
          id,
          id,
        ) as { id: string }[]
      ).map((r) => r.id),
  };
  const changes = agentHomeChanges(world, agents);
  if (!atStart) return changes;
  const moved = new Set(changes.filter((e) => e.type === "resource.created").map((e) => e.id));
  return [...changes, ...homesOfOthers(world, agents).filter((e) => !moved.has(e.id))];
}
