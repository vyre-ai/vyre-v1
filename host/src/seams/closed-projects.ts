// Somebody is removed who made, leads or kept files in a project the admin can not open, or who leads one the admin is in without a say in who leads it. What they had in it goes to somebody who can: whom the admin picked when they are in it, else another Lead, else the
// first in line in its chat, else the first of its people. With nobody left it goes to the owner of the company, as a closed channel does. An AI teammate made for it goes along. The admin's own plan (people.ts, apply) then finds none of it.
// A closed chat stays among its own people: whoever takes the project over from outside leads it without a seat there. With nobody left in the chat it is theirs too.
// A project whose folder lies in a closed project is closed too, whatever its own page says: its files go to somebody who can open that folder, and the people of the project around it come after its own.
//
// Who may open a thing moves first and the rows it is found by go last, so what a stop leaves halfway is found again when the removal is done a second time.
import { ifLive } from "../../../lib/host-call.ts";
import { authorize } from "../../../kernel/src/authorize/index.ts";
import { fail } from "../routes/errors.ts";
import { moveAccess } from "./chat-agents.ts";
import type { FolderedAgent } from "./chat-agents.ts";
import type { PeopleDeps } from "./people.ts";

type As = NonNullable<Parameters<PeopleDeps["call"]>[2]>;
/** One project as projects.owned_things tells it. */
export interface OwnedProject {
  projectId: string;
  recordId: string;
  folderId?: string;
  channelId?: string;
  /** made or led by the person who goes */
  theirs: boolean;
  /** they lead it now: only then does the plan choose a new Lead */
  led?: boolean;
  /** still being made of a channel, by this person: nobody else has their access yet, so whether they can open it says nothing */
  making?: string | undefined;
  leads: string[];
  /** its people without the guests, the first to come first */
  people: string[];
}
interface Thing {
  type: "folder" | "file";
  id: string;
  /** the nearest folder of a project, or of a teammate made for one, that it lies in */
  under: string;
}

export async function handOnClosedProjects(d: PeopleDeps, gone: string, takers: readonly string[], spaceOwner: string | null, as: As): Promise<void> {
  const read = (): Promise<{ projects: OwnedProject[]; halfMade: string[] }> => ifLive(d.call("projects.owned_things", { person: gone }, as), { projects: [], halfMade: [] });
  const { halfMade, ...first } = await read();
  // a channel they were making a project of: the next in it goes on with that
  for (const channelId of halfMade) await d.call("projects.reassign_owned", { person: gone, kind: "projects", action: "reassign", channelId }, as);
  // that waited for whoever was making one, so by now there may be a project that was not there before
  const projects = halfMade.length ? (await read()).projects : first.projects;
  const mates = await agentsOf(d, gone, as);
  const theirFolders = await ifLive<Array<{ projectId: string; folderId: string }>>(d.call("agents.project_folders", {}, as), []);
  const foldersOf = (p: OwnedProject): string[] => [...(p.folderId ? [p.folderId] : []), ...theirFolders.filter((f) => f.projectId === p.projectId).map((f) => f.folderId)];
  const under = projects.flatMap(foldersOf);
  const things = under.length ? await ifLive<Thing[]>(d.call("files.owned_things", { person: gone, under }, as), []) : [];
  const around = projectsAround(d, projects);
  // the outer one first: whoever has that now is in line for what lies in it
  for (const p of [...projects].sort((a, b) => (around.get(a)?.length ?? 0) - (around.get(b)?.length ?? 0))) {
    const folders = foldersOf(p);
    const inIt = things.filter((t) => folders.includes(t.under));
    if (!p.theirs && inIt.length === 0 && !mates.some((a) => a.madeFor === p.projectId)) continue;
    const next = await nextIn(d, p, around.get(p), { gone, takers, spaceOwner, as });
    if (!next) continue;
    const { to, opens, owners } = next;
    await moveMates(d, p, mates, gone, to, as);
    const move = (type: string, id: string | undefined): Promise<unknown> =>
      id === undefined ? Promise.resolve() : d.call("access.transfer_ownership", { resource: { type, id }, from: gone, to }, as);
    const left = p.theirs ? await lineOf(d, p, gone) : null;
    if (p.theirs) {
      for (const [type, id] of [["folder", p.folderId], ["record", p.recordId], ["project", p.projectId]] as const) await move(type, id);
      // nobody is left in its chat, so it is the owner's too, by the same rule (modules/chat/handlers/hand-on-channels.ts)
      if (left?.length === 0 || !(await opens(to)) || to === spaceOwner) await move("channel", p.channelId);
      if (left?.length === 0) await d.call("chat.reassign_owned", { person: gone, kind: "channels", action: "reassign", heirs: { [p.channelId!]: to } }, as);
    }
    // their files: a second try may pick somebody else, so what changed hands already keeps the owner it has
    const heirs = new Map<string, Thing[]>();
    for (const t of inIt) {
      const has = owners.get(`${t.type}:${t.id}`);
      const heir = has && has !== gone ? has : to;
      heirs.set(heir, [...(heirs.get(heir) ?? []), t]);
    }
    for (const [heir, list] of heirs) {
      await d.call("access.transfer_ownership", { resources: list.map(({ type, id }) => ({ type, id })), from: gone, to: heir }, as);
      await d.call("files.reassign_owned", { person: gone, kind: "files", action: "reassign", to: heir, ids: list.map((t) => t.id) }, as);
    }
    if (!p.theirs) continue;
    // the project is theirs now, so they take the lead with their own right: the admin has none here
    if (!d.asPerson) throw new Error("projects cannot be reached");
    // a new key each time: done twice it changes nothing, and an answer from an earlier removal must not stand in for it
    if (!p.leads.includes(to)) await d.asPerson("projects.members.set", { projectId: p.projectId, principal: to, role: "lead", idempotencyKey: globalThis.crypto.randomUUID() }, to);
    await d.asPerson("projects.members.remove", { projectId: p.projectId, principal: gone }, to);
    await d.call("projects.reassign_owned", { person: gone, kind: "projects", action: "reassign", to, projectId: p.projectId }, as);
  }
}

/** Somebody leaves by themselves: their projects stay as they are, and their agents go to `owner`. The AI teammate of a project the owner can not open goes to somebody who can, by the same rule. */
export async function handOnClosedMates(d: PeopleDeps, gone: string, owner: string): Promise<void> {
  const mates = await agentsOf(d, gone);
  if (!mates.some((a) => a.madeFor !== undefined)) return;
  const { projects } = await ifLive<{ projects: OwnedProject[] }>(d.call("projects.owned_things", { person: gone }), { projects: [] });
  const around = projectsAround(d, projects);
  for (const p of projects.filter((p) => mates.some((a) => a.madeFor === p.projectId))) {
    const next = await nextIn(d, p, around.get(p), { gone, takers: [owner], spaceOwner: owner });
    if (next) await moveMates(d, p, mates, gone, next.to);
  }
}

const agentsOf = (d: PeopleDeps, gone: string, as?: As): Promise<FolderedAgent[]> => ifLive<FolderedAgent[]>(d.call("agents.folders_of", { person: gone }, as), []);

/** The teammates made for this project, each with its own row last (chat-agents.ts, moveAccess). A second try may pick somebody else, so one that access already gave to somebody goes there. */
async function moveMates(d: PeopleDeps, p: OwnedProject, all: readonly FolderedAgent[], gone: string, to: string, as?: As): Promise<void> {
  for (const a of all.filter((x) => x.madeFor === p.projectId)) {
    const has = [...d.access().allResources()].find((r) => r.type === "agent" && r.id === a.agentId)?.owner_id;
    const heir = has && has !== gone ? has : to;
    await moveAccess(d, a, gone, heir, as);
    await d.call("agents.reassign_owned", { person: gone, kind: "agents", action: "reassign", to: heir, keep: all.filter((x) => x !== a).map((x) => x.agentId) }, as);
  }
}

interface Next {
  to: string;
  opens: (who: string) => Promise<boolean>;
  /** who owned each thing before anything moved */
  owners: Map<string, string | undefined>;
}
/** The door's own rule for projects.members.set: may the one who removes choose who leads this project? */
const choosesLead = (d: PeopleDeps, projectId: string, as: As): boolean =>
  authorize(d.access(), { principal: as.principal.id, action: { perm: null, level: "manage" }, resource: { type: "project", id: projectId }, now: d.now() }).effect === "allow";

/** Who gets what they had in this project. Undefined when the plan can do it: everybody it gives something to can open the project, and the admin may choose its new Lead when it needs one. */
async function nextIn(d: PeopleDeps, p: OwnedProject, outer: OwnedProject[] | undefined, o: { gone: string; takers: readonly string[]; spaceOwner: string | null; as?: As }): Promise<Next | undefined> {
  const maker = p.making === o.gone ? undefined : p.making;
  // Somebody else is still making it: what they had in it is that person's, whatever the access rules know by now. Only the background job finishes it, so waiting here would refuse the removal.
  const othersToMake = maker !== undefined && !p.theirs;
  // a project the access rules do not know yet looks closed to everybody, and would go to the owner of the company
  if (!othersToMake) await d.projectKnown?.(p.projectId);
  if (!othersToMake && ![...d.access().allResources()].some((r) => r.type === "project" && r.id === p.projectId))
    throw fail("internal.unavailable", globalThis.crypto.randomUUID(), { message: "A project of theirs is still being made. Try again in a moment." });
  // `outer` is nothing when it has no folder, or that is in the bin: then its page alone decides
  const opens = async (who: string): Promise<boolean> => {
    const by = { principal: { kind: "person" as const, id: who } };
    if (who === o.gone || (await d.reads?.("projects.get", { projectId: p.projectId }, by)) !== true) return false;
    return !outer || (await d.reads?.("files.folder.get", { folderId: p.folderId }, by)) === true;
  };
  const closedTo = await Promise.all([...new Set(o.takers)].map(async (t) => !(await opens(t))));
  const planIsRefused = p.led === true && o.as !== undefined && !choosesLead(d, p.projectId, o.as);
  if (!closedTo.includes(true) && !planIsRefused) return undefined;
  const owners = new Map([...d.access().allResources()].map((r) => [`${r.type}:${r.id}`, r.owner_id ?? undefined]));
  const line = [owners.get(`project:${p.projectId}`), ...o.takers];
  for (const q of [p, ...(outer ?? [])]) line.push(owners.get(`project:${q.projectId}`), ...q.leads, ...((await lineOf(d, q, o.gone)) ?? []), ...q.people);
  const to = maker ?? (await firstWho(opens, line)) ?? o.spaceOwner;
  return to && to !== o.gone ? { to, opens, owners } : undefined;
}

/** For each project with a folder that is there: the projects its folder lies in, the nearest first. */
function projectsAround(d: PeopleDeps, projects: readonly OwnedProject[]): Map<OwnedProject, OwnedProject[]> {
  const byFolder = new Map(projects.flatMap((p) => (p.folderId ? [[p.folderId, p] as const] : [])));
  if (byFolder.size === 0) return new Map();
  const up = d.db.all(
    `WITH RECURSIVE up(start, at, n) AS (
       SELECT id, parent_id, 1 FROM files_folder WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))
       UNION ALL SELECT up.start, f.parent_id, up.n + 1 FROM up JOIN files_folder f ON f.id = up.at
     ) SELECT start, at FROM up ORDER BY n`,
    JSON.stringify([...byFolder.keys()]),
  ) as Array<{ start: string; at: string | null }>;
  const around = new Map<OwnedProject, OwnedProject[]>();
  for (const { start, at } of up) {
    const p = byFolder.get(start)!;
    const outer = at === null ? undefined : byFolder.get(at);
    around.set(p, [...(around.get(p) ?? []), ...(outer ? [outer] : [])]);
  }
  return around;
}

async function firstWho(opens: (who: string) => Promise<boolean>, line: ReadonlyArray<string | undefined>): Promise<string | undefined> {
  for (const who of new Set(line)) if (who?.startsWith("usr_") && (await opens(who))) return who;
  return undefined;
}

/** Who can take over its chat, the first in line first. Null when it has no chat, or one that is open to more than its own people. */
async function lineOf(d: PeopleDeps, p: OwnedProject, gone: string): Promise<string[] | null> {
  if (!p.channelId) return null;
  const thread = (d.db.all("SELECT mainThread FROM chat_channel WHERE id = ?", p.channelId) as Array<{ mainThread: string }>)[0]?.mainThread;
  if (!thread) return null;
  return ((await d.call("chat.next_in", { threads: [thread], gone })) as Record<string, string[] | null>)[thread] ?? null;
}
