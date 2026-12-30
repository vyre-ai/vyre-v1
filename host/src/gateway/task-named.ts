// Who is named on a task that lives under an agent or a chat. A private agent's task is closed to colleagues, so a colleague a person puts on it (to do it, review it or approve it) is let into that one task and its chat, by a grant
// on the task itself, and nothing else of the agent. Out of every slot, or the task moved into a project, and the grant goes. An agent lets nobody in there: only what a person does gives one.
// A task made from a chat is closed to who is not in the chat. Whoever is put on it, by a person or an agent, and also an agent, is let into that one task in the same way: somebody has to do it, or to say yes.
// So is whoever is put on a task that a run of an automation made: the automation can be closed to them, and the task is still theirs to do.
// A request for a yes lives under nothing (task-home.ts). Its slots are let in the same way, whoever put them there, and so are the agent that asks and the person it asks for. The Space's owner and
// admins are let in only when the question is put to them: the words can come from something they may not read (Guard, 25 Dec 2026). The person it is for gets Use and never Manage: Manage on a request is the right to say yes to it (modules/gate decides).
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import { roleIdOf } from "../../../lib/seat.ts";
import { ON_TASK } from "../../../lib/trust.ts";
import type { HomeEvent, HomeGrant } from "./agent-homes.ts";
import { pointer } from "../routes/resource.ts";

/** Somebody in a slot of a task. */
export interface Named {
  kind: string;
  id: string;
  /** which slot it is in: assigned, reviewer or approver */
  slot?: string;
}
/** Who a request for a yes is from: the agent, automation or person that asks, and the person it asks for when it named one. */
export interface Asking {
  from: readonly string[];
  person: string | null;
}
interface LetIn extends Named {
  level: "use" | "edit" | "manage";
}
/** The roles that decide a request put to one of them. What waits on the admins may be answered by the owner too, never the other way round. */
const DECIDERS: Readonly<Record<string, readonly string[]>> = { rol_owner: ["rol_owner"], rol_admin: ["rol_owner", "rol_admin"] };
/** A Space writes a role as "owner" or as "rol_owner" (lib/seat.ts): both are let in, and only one of them is ever held. */
const spelled = (id: string): string[] => [id, id.slice("rol_".length)];
/** Who holds a role a task for its own people is given to, under each spelling. What is put to the admins the owner is asked too. */
const holders = (n: Named): LetIn[] => (DECIDERS[roleIdOf(n.id)] ?? [roleIdOf(n.id)]).flatMap(spelled).map((id) => ({ kind: "role", id, level: "edit" }));
/** Only the approver slot counts: a request passed up from the admins to the owner still names the admins as the ones it was first put to. */
const deciders = (slots: readonly Named[]): LetIn[] =>
  slots.filter((n) => n.slot === "approver").flatMap((n) => (n.kind === "role" ? (DECIDERS[roleIdOf(n.id)] ?? []) : [])).flatMap(spelled).map((id) => ({ kind: "role", id, level: "manage" }));

export interface NamedWorld {
  /** the people, groups and roles in the slots of a task now */
  namedOn(taskId: string): readonly Named[];
  /** set when the task is a request for a yes */
  askingOf?(taskId: string): Asking | null;
  /** true when the task is for its own people only (task-home.ts aloneHome) */
  alone?(taskId: string): boolean;
  grantsOn(id: string): readonly HomeGrant[];
  resource(id: string): ResourceRow | undefined;
}

const subjectKind = (kind: string, fromChat: boolean): "actor" | "group" | "role" | null =>
  kind === "person" || (fromChat && kind === "agent") ? "actor" : kind === "group" || kind === "role" ? kind : null;
/** does what lives here come from a chat, or from a run of an automation? */
const isChat = (home: ResourceRow | undefined): boolean => home?.type === "thread" || home?.type === "run";
/** the keys the access snapshot files this subject's grants under */
const keysOf = (n: Named): string[] => (n.kind === "person" || n.kind === "agent" ? [`actor:${n.id}`, `${n.kind}:${n.id}`] : [`${n.kind}:${n.id}`]);

/** Do these grants on a task let this one in by name, now: as the one in a slot, the one who asks or the one it is asked for? A role they have, or a grant somebody gave for another reason, does not count. */
export const letInByName = (grants: readonly { key: string; nb: number; na: number; exp: number; row: { source?: string | null | undefined } }[], id: string, now: number): boolean =>
  grants.some((g) => g.row.source === ON_TASK && now < g.exp && now >= g.nb && now <= g.na && keysOf({ kind: id.startsWith("agt_") ? "agent" : "person", id }).includes(g.key));

/**
 * Everybody a request for a yes is about, beside its slots. An agent that asks for nobody asks for the person it belongs to. With a person behind the request, whoever made the agent has no part in it:
 * a shared agent works for colleagues, and what it writes for one of them is not its maker's to read (Guard, 25 Dec 2026).
 */
function aboutRequest(world: NamedWorld, asking: Asking): LetIn[] {
  const hasPerson = asking.person !== null || asking.from.some((id) => id.startsWith("usr_"));
  const people = hasPerson ? [asking.person] : asking.from.map((id) => world.resource(id)?.owner_id);
  const actors = [...asking.from, ...people].filter((id): id is string => typeof id === "string" && /^(usr|agt)_/.test(id));
  return actors.map((id): LetIn => ({ kind: id.startsWith("usr_") ? "person" : "agent", id, level: "use" }));
}

/** The grants to make and take away for one task. `letIn`: may the ones in a slot be let in now, all of them or only this one? */
export function namedChanges(
  world: NamedWorld,
  task: Pick<ResourceRow, "id" | "parent_id">,
  letIn: (n: Named) => boolean,
  by: string,
  newId: () => string,
): HomeEvent[] {
  const home = task.parent_id === null ? undefined : world.resource(task.parent_id);
  const asking = task.parent_id === null ? (world.askingOf?.(task.id) ?? null) : null;
  const alone = world.alone?.(task.id) === true;
  const fromChat = isChat(home) || asking !== null || alone;
  // an item about somebody's own routine lives nowhere (resources.ts): whoever they hand it to is let in as well
  const slots = fromChat || home?.type === "agent" || task.parent_id === null ? world.namedOn(task.id).filter((n) => subjectKind(n.kind, fromChat) !== null) : [];
  // whoever a request waits on may also hand it on. A task for its own people: they work it as on any open task (Edit), which is what adds a taker to its chat
  const inSlots = slots.flatMap((n): LetIn[] => (alone && n.kind === "role" ? holders(n) : [{ ...n, level: asking === null && !alone ? "use" : "edit" }]));
  const named = asking === null ? inSlots : [...deciders(slots), ...inSlots, ...aboutRequest(world, asking)];
  const have = world.grantsOn(task.id).filter((g) => g.source === ON_TASK);
  // on a request the level says who may decide, so one that changed is taken away and given anew
  const kept = have.filter((g) => {
    const n = named.find((x) => keysOf(x).includes(g.key));
    return n !== undefined && (asking === null || g.level === n.level);
  });
  const out: HomeEvent[] = have
    .filter((g) => !kept.includes(g))
    .map((g) => ({ type: "grant.revoked", entity: "grant", id: g.id, payload: { grantId: g.id } }));
  const done = new Set<string>();
  for (const n of named) {
    const key = keysOf(n)[0]!;
    if (done.has(key) || !letIn(n) || kept.some((g) => keysOf(n).includes(g.key))) continue;
    done.add(key);
    const id = newId();
    out.push({
      type: "grant.created",
      entity: "grant",
      id,
      payload: { id, subject_kind: subjectKind(n.kind, fromChat), subject_id: n.id, resource_type: "task", resource_id: task.id, level: n.level, by, source: ON_TASK },
    });
  }
  return out;
}

/** What the events of one call change. `moved`: the rows the call registers, so a task that has just come under an agent lets in whoever a person had already put on it. */
export function namedByCall(
  world: NamedWorld,
  events: readonly Pick<EventEnvelope, "type" | "payload">[],
  moved: readonly ResourceRow[],
  caller: { kind: string; id: string },
  newId: () => string,
): HomeEvent[] {
  const rows = new Map(moved.filter((r) => r.type === "task").map((r) => [r.id, r]));
  const to = new Map<string, string[]>();
  for (const e of events) {
    if (e.type !== "task.assigned") continue;
    const id = String(pointer(e.payload, "/taskId"));
    to.set(id, [...(to.get(id) ?? []), String(pointer(e.payload, "/to/id"))]);
  }
  const out: HomeEvent[] = [];
  for (const id of new Set([...rows.keys(), ...to.keys()])) {
    const task = rows.get(id) ?? world.resource(id);
    if (!task) continue;
    const asks = task.parent_id === null && (world.askingOf?.(id) ?? null) !== null;
    const fromChat = isChat(world.resource(task.parent_id ?? ""));
    const letIn = (n: Named): boolean => asks || world.alone?.(id) === true || (fromChat || caller.kind === "person") && (rows.has(id) || to.get(id)?.includes(n.id) === true);
    out.push(...namedChanges({ ...world, resource: (x) => rows.get(x) ?? world.resource(x) }, task, letIn, caller.id, newId));
  }
  return out;
}
