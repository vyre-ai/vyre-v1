// An agent is a principal of the Space the moment it is made (spec 4.5; the seeded Spaces do the same). The agents module emits `agent.created`; nothing in it can create an access principal, so without this
// the agent is unknown to `authorize`: every call the engine makes as that agent (reading the Vault for the asker's account, posting its reply) is refused as "not a member" (auth.unauthenticated).
// Like the resource registrar (resources.ts, P-H_16) this runs inside the invoke pipeline and adds to the same commit, so the agent is authorizable at once and the access module hears of it through the
// same events as for a seeded agent: principal.created, principal.role_set (the Member role) and an edit grant on the Space. The grant is the reach of the agent itself; an agent still acts for its asker, so the
// reach of a call is the intersection of the two (ARCH 4.5 rule 5).
// The agent is never above the person who made it: its role is Member only when its maker may edit the Space, else Guest, and its Space grant is the maker's own level (edit, view, or none).
import { decodePayload } from "../../../lib/decode-payload.ts";
import { tvService } from "../../../lib/tv-service.ts";
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";

export interface PrincipalEvent {
  type: "principal.created" | "principal.role_set" | "grant.created" | "principal.suspended" | "principal.reactivated";
  entity: string;
  id: string;
  payload: Record<string, unknown>;
}
export interface PrincipalRegistrar {
  /** The access events to add to this commit for the agents the handler's events brought into being. `maker` is the person the call acts for. */
  register(a: {
    events: readonly Pick<EventEnvelope, "type" | "payload">[];
    space: string;
    maker: string;
  }): PrincipalEvent[];
}

/** The roles an agent may hold, as the seeded Spaces name them. */
export const AGENT_ROLE = "rol_member";
export const AGENT_ROLE_LOW = "rol_guest";
export type SpaceLevel = "edit" | "view" | "none";

/** Contract-valid, deterministic ids for grants synthesized from an agent birth. */
export const agentGrantId = (agentId: string, purpose: "space" | "home" | "owner" | "grown" | "own" | "all"): string =>
  `gnt_${agentId.slice(4)}${purpose}`;

/**
 * Local changes just happen: a person's Assistant holds Edit on that person's own Files, in any Space, and in a Personal Space so does every agent the person made there. A Team Space agent keeps its Can reach grants.
 * The grant is the agent's reach, so a call still stops at what the asker has (ARCH 4.5 rule 5), and it is granted by the owner of the folder. The event id is made from the agent and the folder, so a boot pass
 * repeats nothing and a grant the person revoked stays revoked.
 */
export function ownPlaceGrant(a: {
  agentId: string;
  ownerId: string;
  agentKind: string;
  spaceKind: "personal" | "team";
  rootId: string;
}): { eventId: string; grantId: string; payload: Record<string, unknown> } | null {
  if (!/^agt_[a-z0-9]+$/.test(a.agentId) || !/^usr_[a-z0-9]+$/.test(a.ownerId) || !/^fld_[a-z0-9]+$/.test(a.rootId))
    return null;
  if (a.agentKind === "outside") return null;
  if (a.agentKind !== "assistant" && a.spaceKind !== "personal") return null;
  const grantId = agentGrantId(a.agentId, "own");
  return {
    eventId: `evt_own_${a.agentId.slice(4)}${a.rootId.slice(4)}`,
    grantId,
    payload: {
      id: grantId,
      subject_kind: "actor",
      subject_id: a.agentId,
      resource_type: "folder",
      resource_id: a.rootId,
      level: "edit",
      by: a.ownerId,
    },
  };
}

export interface OwnPlaceAgent {
  id: string;
  kind: string;
  runtime: string | null;
  chiefAt: number | null;
  chiefMoves: number | null;
}

/**
 * What the reach on the own Files of `owner` should be for one of their agents, as the one event that says so. Of the assistants only the Chief of Staff holds it: a former one has it taken back in a
 * Team Space. Each time the mark moves away is counted, so giving it back is a new event and not a repeat of the first.
 */
export function ownPlaceChange(
  agent: OwnPlaceAgent,
  ownerId: string,
  spaceKind: "personal" | "team",
  rootId: string,
): { type: "grant.created" | "grant.revoked"; eventId: string; grantId: string; payload: Record<string, unknown> } | null {
  const moves = spaceKind === "team" ? (agent.chiefMoves ?? 0) : 0;
  const assistant = agent.kind === "assistant";
  const agentKind =
    agent.runtime === "outside" ? "outside" : agent.chiefAt !== null ? "assistant" : assistant ? "agent" : agent.kind;
  const grant = ownPlaceGrant({ agentId: agent.id, ownerId, agentKind, spaceKind, rootId });
  if (grant)
    return { type: "grant.created", ...grant, ...(moves > 0 ? { eventId: `${grant.eventId}_${moves}` } : {}) };
  if (moves === 0 || !assistant) return null;
  const held = ownPlaceGrant({ agentId: agent.id, ownerId, agentKind: "assistant", spaceKind, rootId });
  return held
    ? {
        type: "grant.revoked",
        eventId: `${held.eventId}_off${moves}`,
        grantId: held.grantId,
        payload: { grantId: held.grantId },
      }
    : null;
}

type EventLike = Pick<EventEnvelope, "type" | "payload">;
const recordOf = (value: unknown): Record<string, unknown> => {
  if (value instanceof Uint8Array) {
    try {
      return decodePayload(value) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
};

interface AgentBirth {
  id: string;
  owner: string;
  name: string;
}

interface GrantShape {
  subject: string;
  resource: string;
  level?: string;
}
const grantShape = (p: Record<string, unknown>): GrantShape | null => {
  const subject =
    p["subject_kind"] === "actor" && typeof p["subject_id"] === "string"
      ? p["subject_id"]
      : recordOf(p["subject"])["kind"] === "agent" && typeof recordOf(p["subject"])["id"] === "string"
        ? (recordOf(p["subject"])["id"] as string)
        : "";
  const resource =
    typeof p["resource_type"] === "string" && typeof p["resource_id"] === "string"
      ? `${p["resource_type"]}:${p["resource_id"]}`
      : typeof recordOf(p["resource"])["type"] === "string" && typeof recordOf(p["resource"])["id"] === "string"
        ? `${recordOf(p["resource"])["type"]}:${recordOf(p["resource"])["id"]}`
        : "";
  return subject !== "" && resource !== ""
    ? { subject, resource, ...(typeof p["level"] === "string" ? { level: p["level"] } : {}) }
    : null;
};
const sameSubjectResource = (a: GrantShape, b: GrantShape): boolean =>
  a.subject === b.subject && a.resource === b.resource;

/**
 * Reconstruct missing access effects for prototype/import-era `agent.created` events.
 * The birth supplies the owner; its owner is deliberately the synthesised grantor, so
 * boot never attributes access to svc_host or widens it. Folder ids are not trusted:
 * the agents module later proves and grants the actual agent home.
 */
export function missingAgentPrincipalEvents(a: {
  space: string;
  events: readonly EventLike[];
  levelOf(person: string, space: string): SpaceLevel;
}): PrincipalEvent[] {
  const births = new Map<string, AgentBirth>();
  const principals = new Set<string>();
  const roles = new Set<string>();
  const liveGrants = new Map<string, GrantShape>();
  const revokedGrantIds = new Set<string>();
  const revokedGrantShapes: GrantShape[] = [];
  const deleted = new Set<string>();
  for (const event of a.events) {
    const p = recordOf(event.payload);
    if (event.type === "principal.created" && typeof p["id"] === "string") {
      principals.add(p["id"]);
      continue;
    }
    if (event.type === "principal.role_set" && typeof p["holder"] === "string") {
      roles.add(p["holder"]);
      continue;
    }
    if (event.type === "grant.created") {
      const id = typeof p["id"] === "string" ? p["id"] : typeof p["grantId"] === "string" ? p["grantId"] : "";
      const shape = grantShape(p);
      if (id !== "" && shape) {
        liveGrants.set(id, shape);
        revokedGrantIds.delete(id);
      }
      continue;
    }
    if (event.type === "grant.revoked") {
      const id = typeof p["grantId"] === "string" ? p["grantId"] : "";
      const created = id === "" ? undefined : liveGrants.get(id);
      const shape = grantShape(p) ?? created;
      if (id !== "") {
        revokedGrantIds.add(id);
        liveGrants.delete(id);
      }
      if (shape) revokedGrantShapes.push(shape);
      continue;
    }
    const id = typeof p["agentId"] === "string" ? p["agentId"] : "";
    if (event.type === "agent.created") {
      const owner = typeof p["ownerId"] === "string" ? p["ownerId"] : "";
      if (/^agt_[a-z0-9]+$/.test(id) && /^usr_[a-z0-9]+$/.test(owner) && !births.has(id)) {
        births.set(id, { id, owner, name: typeof p["name"] === "string" && p["name"] !== "" ? p["name"] : id });
      }
    } else if (event.type === "agent.deleted" && /^agt_[a-z0-9]+$/.test(id)) deleted.add(id);
    else if (event.type === "agent.restored" && /^agt_[a-z0-9]+$/.test(id)) deleted.delete(id);
  }

  const out: PrincipalEvent[] = [];
  for (const birth of births.values()) {
    if (deleted.has(birth.id)) continue;
    if (!principals.has(birth.id))
      out.push({
        type: "principal.created",
        entity: "principal",
        id: birth.id,
        payload: { id: birth.id, kind: "agent", owner: birth.owner, status: "active", name: birth.name },
      });
    const level = a.levelOf(birth.owner, a.space);
    if (!roles.has(birth.id))
      out.push({
        type: "principal.role_set",
        entity: "principal",
        id: birth.id,
        payload: { holder: birth.id, role: level === "edit" ? AGENT_ROLE : AGENT_ROLE_LOW },
      });
    const addGrant = (purpose: "space", payload: Record<string, unknown>): void => {
      const id = agentGrantId(birth.id, purpose);
      const intended = grantShape({ id, ...payload });
      if (!intended) return;
      // A different level is deliberate state until an explicit level-change policy
      // exists; boot must never add a second grant that widens a legacy restriction.
      const hasLiveEquivalent = [...liveGrants.values()].some((grant) => sameSubjectResource(grant, intended));
      const wasRevoked =
        revokedGrantIds.has(id) || revokedGrantShapes.some((grant) => sameSubjectResource(grant, intended));
      if (!hasLiveEquivalent && !wasRevoked)
        out.push({ type: "grant.created", entity: "grant", id, payload: { id, ...payload } });
    };
    if (level !== "none")
      addGrant("space", {
        subject_kind: "actor",
        subject_id: birth.id,
        resource_type: "space",
        resource_id: a.space,
        level,
        by: birth.owner,
      });
  }
  return out;
}

/**
 * Ruling 99, the home of an agent: the agent holds Edit on its Agents/<name> folder and its owner holds Manage there. The gateway writes both at `agent.created` (createPrincipalRegistrar); this
 * repairs, once per boot, an agent whose home never had them: one born before that, one the agents module adopted from an access principal, one given a new folder by the agents boot check.
 * The folder comes from the agents module's own record (`agents_agent.folderId`), never from an event payload. A grant that exists for the same subject and folder (whatever its level or id) is
 * left as it is, and one that was ever revoked is never written again, so a person who lowers or removes these grants on purpose is not overruled. The grantor is the agent's owner, as at birth.
 */
export function missingAgentHomeEvents(a: {
  events: readonly EventLike[];
  agents: readonly { id: string; ownerId: string; folderId: string | null }[];
}): PrincipalEvent[] {
  const live: GrantShape[] = [];
  const liveById = new Map<string, GrantShape>();
  const revokedIds = new Set<string>();
  const revoked: GrantShape[] = [];
  for (const event of a.events) {
    const p = recordOf(event.payload);
    if (event.type === "grant.created") {
      const id = typeof p["id"] === "string" ? p["id"] : typeof p["grantId"] === "string" ? p["grantId"] : "";
      const shape = grantShape(p);
      if (id !== "" && shape) {
        liveById.set(id, shape);
        revokedIds.delete(id);
      }
    } else if (event.type === "grant.revoked") {
      const id = typeof p["grantId"] === "string" ? p["grantId"] : "";
      const shape = grantShape(p) ?? (id === "" ? undefined : liveById.get(id));
      if (id !== "") {
        revokedIds.add(id);
        liveById.delete(id);
      }
      if (shape) revoked.push(shape);
    }
  }
  live.push(...liveById.values());
  const out: PrincipalEvent[] = [];
  for (const agent of a.agents) {
    if (
      !/^agt_[a-z0-9]+$/.test(agent.id) ||
      !/^usr_[a-z0-9]+$/.test(agent.ownerId) ||
      agent.folderId === null ||
      !/^fld_[a-z0-9]+$/.test(agent.folderId)
    )
      continue;
    const want: Array<{ id: string; subject: string; level: "edit" | "manage" }> = [
      { id: agentGrantId(agent.id, "home"), subject: agent.id, level: "edit" },
      { id: agentGrantId(agent.id, "owner"), subject: agent.ownerId, level: "manage" },
    ];
    for (const w of want) {
      const shape: GrantShape = { subject: w.subject, resource: `folder:${agent.folderId}` };
      if (
        live.some((g) => sameSubjectResource(g, shape)) ||
        revokedIds.has(w.id) ||
        revoked.some((g) => sameSubjectResource(g, shape))
      )
        continue;
      // the id names the agent; a second home (a new folder) or a second owner keeps the id of the first only if that one is gone, so it never shadows a live grant. The longer id says which
      // folder and which holder, shortened because an event id has at most 80 characters: the event is named after it, and one name for two people stops the start of the server
      const id = liveById.has(w.id) ? `${w.id}${sha256Hex(`${agent.folderId}:${w.subject}`).slice(0, 16)}` : w.id;
      out.push({
        type: "grant.created",
        entity: "grant",
        id,
        payload: {
          id,
          subject_kind: "actor",
          subject_id: w.subject,
          resource_type: "folder",
          resource_id: agent.folderId,
          level: w.level,
          by: agent.ownerId,
        },
      });
    }
  }
  return out;
}

/**
 * An agent born while its maker's own access was not yet in the snapshot (the person's private assistant is made the moment their account exists, before the sync that makes the person
 * "active" has run) is born Guest with no Space grant, and then cannot read the maker's AI key or post a word. Once the maker may edit the Space, the agent gets what a Member agent gets: the
 * role and the edit grant, under ids made from the agent so running this again changes nothing. An agent the maker cannot edit for is left as it is (never above its person).
 */
export function lowAgentUpgradeEvents(a: {
  space: string;
  agents: readonly { id: string; owner: string; roleNames: string }[];
  levelOf(person: string, space: string): SpaceLevel;
}): PrincipalEvent[] {
  const out: PrincipalEvent[] = [];
  for (const agent of a.agents) {
    if (agent.roleNames !== "Guest" || !/^agt_[a-z0-9]+$/.test(agent.id) || !/^usr_[a-z0-9]+$/.test(agent.owner))
      continue;
    if (a.levelOf(agent.owner, a.space) !== "edit") continue;
    const gid = agentGrantId(agent.id, "grown");
    out.push({
      type: "principal.role_set",
      entity: "principal",
      id: agent.id,
      payload: { holder: agent.id, role: AGENT_ROLE },
    });
    out.push({
      type: "grant.created",
      entity: "grant",
      id: gid,
      payload: {
        id: gid,
        subject_kind: "actor",
        subject_id: agent.id,
        resource_type: "space",
        resource_id: a.space,
        level: "edit",
        by: agent.owner,
      },
    });
  }
  return out;
}

/**
 * The one-time pass at the first start on the build that began writing an agent's sharing with its birth: an ordinary agent made before it, sitting directly under the Space with no grant on it at all, is
 * shared with Everyone (use) when its owner could share with Everyone by hand, the rule a new agent is born by. Until that build every such agent was usable by every member (the Member role's Space grant), so this
 * only writes down what a team already had; an agent a plain member made is left to be its maker's. The event ids are made from the agent, so a repeat changes nothing.
 */
export function oldAgentShareEvents(a: {
  agents: readonly { id: string; ownerId: string; underSpace: boolean; hasGrant: boolean }[];
  mayShareAll(person: string): boolean;
}): PrincipalEvent[] {
  const out: PrincipalEvent[] = [];
  for (const agent of a.agents) {
    if (!agent.underSpace || agent.hasGrant || !a.mayShareAll(agent.ownerId)) continue;
    const id = agentGrantId(agent.id, "all");
    out.push({
      type: "grant.created",
      entity: "grant",
      id,
      payload: {
        id,
        subject_kind: "group",
        subject_id: "grp_everyone",
        resource_type: "agent",
        resource_id: agent.id,
        level: "use",
        by: agent.ownerId,
        source: `birth:${agent.id}`,
      },
    });
  }
  return out;
}

export function createPrincipalRegistrar(deps: {
  exists(id: string): boolean;
  /** what the person may do on the Space itself */ levelOf(person: string, space: string): SpaceLevel;
  /** may this person share with Everyone themselves? (an agent they make is born shared only if they could do it by hand) */
  mayShareAll?(person: string): boolean;
}): PrincipalRegistrar {
  return {
    register(a) {
      const out: PrincipalEvent[] = [];
      const seen = new Set<string>();
      for (const ev of a.events) {
        // A Space automation runs as its own service. Promote says the access was granted to that service, and a grant needs a principal that exists.
        if (ev.type === "automation.promoted") {
          const promoted = ev.payload as { automationId?: unknown; ownerId?: unknown } | null;
          const automationId = typeof promoted?.automationId === "string" ? promoted.automationId : "";
          const ownerId = typeof promoted?.ownerId === "string" ? promoted.ownerId : "";
          if (!/^aut_[a-z0-9]+$/.test(automationId) || !/^usr_[a-z0-9]+$/.test(ownerId)) continue;
          const serviceId = `svc_${automationId.slice(4)}`;
          if (seen.has(serviceId) || deps.exists(serviceId)) continue;
          seen.add(serviceId);
          out.push({
            type: "principal.created",
            entity: "principal",
            id: serviceId,
            payload: { id: serviceId, kind: "service", owner: ownerId, status: "active", name: serviceId },
          });
          continue;
        }
        // Deleting a Space automation stops its service, so every grant it holds stops with it. Restoring the automation starts the service again.
        if (ev.type === "automation.deleted" || ev.type === "automation.restored") {
          const gone = ev.payload as { automationId?: unknown } | null;
          const automationId = typeof gone?.automationId === "string" ? gone.automationId : "";
          if (!/^aut_[a-z0-9]+$/.test(automationId)) continue;
          const serviceId = `svc_${automationId.slice(4)}`;
          const type = ev.type === "automation.deleted" ? "principal.suspended" : "principal.reactivated";
          if (!deps.exists(serviceId) || seen.has(`${type}:${serviceId}`)) continue;
          seen.add(`${type}:${serviceId}`);
          out.push({ type, entity: "principal", id: serviceId, payload: { principalId: serviceId } });
          continue;
        }
        // A TV that an admin lets in signs in as its own service, which gets no role: it may see only what is shared with it. Stop suspends it.
        if (ev.type === "tv.paired" || ev.type === "tv.stopped") {
          const id = (ev.payload as { id?: unknown } | null)?.id;
          if (typeof id !== "string" || !/^tvp_[0-9a-f-]{36}$/.test(id)) continue;
          const serviceId = tvService(id);
          if (ev.type === "tv.stopped") {
            if (deps.exists(serviceId))
              out.push({
                type: "principal.suspended",
                entity: "principal",
                id: serviceId,
                payload: { principalId: serviceId },
              });
          } else if (!deps.exists(serviceId))
            out.push({
              type: "principal.created",
              entity: "principal",
              id: serviceId,
              payload: { id: serviceId, kind: "service", owner: a.maker, status: "active", name: "TV" },
            });
          continue;
        }
        if (ev.type !== "agent.created") continue;
        const p = ev.payload as { agentId?: unknown; name?: unknown; ownerId?: unknown; folderId?: unknown } | null;
        const id = typeof p?.agentId === "string" ? p.agentId : "";
        const owner = typeof p?.ownerId === "string" ? p.ownerId : "";
        if (!/^agt_[a-z0-9]+$/.test(id) || owner === "" || seen.has(id) || deps.exists(id)) continue;
        seen.add(id);
        const name = typeof p?.name === "string" && p.name !== "" ? p.name : id;
        const level = deps.levelOf(a.maker, a.space);
        out.push({
          type: "principal.created",
          entity: "principal",
          id,
          payload: { id, kind: "agent", owner, status: "active", name },
        });
        out.push({
          type: "principal.role_set",
          entity: "principal",
          id,
          payload: { holder: id, role: level === "edit" ? AGENT_ROLE : AGENT_ROLE_LOW },
        });
        if (level !== "none") {
          const gid = agentGrantId(id, "space");
          out.push({
            type: "grant.created",
            entity: "grant",
            id: gid,
            payload: {
              id: gid,
              subject_kind: "actor",
              subject_id: id,
              resource_type: "space",
              resource_id: a.space,
              level,
              by: a.maker,
            },
          });
        }
        // an agent a person made in the open Space is the team's: the birth says so (`shared`, set by agents.create for an ordinary agent made by a person, never an Assistant, an outside agent, a teammate, one a chat made or one an
        // agent made), and the explicit grant is written with the birth, so the Member role's Space grant never has to stand for it. The sharing sheet narrows it like any grant.
        if ((ev.payload as { shared?: unknown } | null)?.shared === true && deps.mayShareAll?.(a.maker) !== false) {
          const all = agentGrantId(id, "all");
          out.push({
            type: "grant.created",
            entity: "grant",
            id: all,
            payload: {
              id: all,
              subject_kind: "group",
              subject_id: "grp_everyone",
              resource_type: "agent",
              resource_id: id,
              level: "use",
              by: a.maker,
              source: `birth:${id}`,
            },
          });
        }
        if (typeof p?.folderId === "string" && /^fld_[a-z0-9]+$/.test(p.folderId)) {
          const home = agentGrantId(id, "home"),
            ownerGrant = agentGrantId(id, "owner");
          out.push({
            type: "grant.created",
            entity: "grant",
            id: home,
            payload: {
              id: home,
              subject_kind: "actor",
              subject_id: id,
              resource_type: "folder",
              resource_id: p.folderId,
              level: "edit",
              by: a.maker,
            },
          });
          out.push({
            type: "grant.created",
            entity: "grant",
            id: ownerGrant,
            payload: {
              id: ownerGrant,
              subject_kind: "actor",
              subject_id: owner,
              resource_type: "folder",
              resource_id: p.folderId,
              level: "manage",
              by: a.maker,
            },
          });
        }
      }
      return out;
    },
  };
}
