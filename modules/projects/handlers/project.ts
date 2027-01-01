// Projects: make, read, list, people and the Overview (spec 3.4, 2.4; ARCH 7.4).
// A project is made with exactly one channel and one folder (Projects/<name>) and an empty plan. Project roles write grants through access.share with source `project:<id>` and are revoked
// by that source: Lead manage, Member edit, Reviewer and Guest view.
// DECISION: the Overview's recent decisions and linked records come from modules this one does not call yet; both lists are empty until those modules offer a read, never made up.
// DECISION: a read-only link is a token the host serves at /share/project/<token>; it lives in projects_share until it expires or is revoked.
import { chatNameOf, folderNameOf, nameTaken } from "./names.ts";
import { makingNew } from "./making.ts";
import { endManaging } from "./taken-out.ts";
import {
  isoOf,
  msOf,
  LEVEL_OF,
  addFiled,
  addLink,
  addPin,
  allProjects,
  archivedAt,
  allows,
  buildStages,
  call,
  clean,
  codeOf,
  dropMember,
  dropPin,
  emitP,
  ensure,
  isMember,
  keyed,
  ownKey,
  kindOfPrincipal,
  linksOf,
  loadTasks,
  archivedIds,
  clearArchived,
  setArchived,
  me,
  membersOf,
  memberOf,
  newId,
  page,
  pinsOf,
  planTask,
  plansOf,
  projectBy,
  moveOfRecord,
  projectRow,
  raise,
  readRecord,
  shownFields,
  remember,
  replaceStages,
  saveMember,
  saveMove,
  savePlan,
  saveProject,
  saveUpdate,
  isSpaceAdmin,
  stagesOf,
  tolerant,
  followRecord,
  followProject,
  updateOf,
  visible,
  writeRecord,
  draftOf,
  saveDraft,
  attachesOf,
  templateBy,
} from "../projections.ts";
import { makesForAPerson, namesOtherAgent, rolesFrom, splitStarters } from "../../../lib/project-starters.ts";
import { isHostService } from "../../../lib/trust.ts";
import { oneAtATime as queued } from "../../../lib/one-at-a-time.ts";
import { asTheChannelIs } from "./channel-now.ts";
import { seedTemplates, startPage } from "./overview.ts";
import type { In, Member, Project, ProjectsCtx, Role, Source, TaskView } from "../projections.ts";

export interface Made {
  projectId: string;
  recordId: string;
  channelId: string;
  folderId: string;
  /** Adopting a page: its folder was closed by somebody, so it was left as it is. */
  folderClosed?: true;
}
interface FolderOut {
  folderId: string;
  parentId?: string;
  name: string;
  path?: string;
}

const subjectOf = (m: Pick<Member, "kind" | "principal">): { kind: string; id: string } => ({
  kind: m.kind,
  id: m.principal,
});
export const sourceTag = (projectId: string): string => `project:${projectId}`;

/** The resources a project role is granted on: the project, its folder and its channel, and the record of a project that was a channel, which is closed to everybody else (handlers/from-channel.ts). */
function resourcesOf(ctx: ProjectsCtx, p: Project): Array<{ type: string; id: string }> {
  return [
    { type: "project", id: p.projectId },
    ...(p.folderId ? [{ type: "folder", id: p.folderId }] : []),
    ...(p.channelId ? [{ type: "channel", id: p.channelId }] : []),
    ...(moveOfRecord(ctx.db, p.recordId) ? [{ type: "record", id: p.recordId }] : []),
  ];
}

/**
 * The grants on the project itself for the people it started with. A new project becomes a resource in access only when the call that made it commits, so projects.create grants on its folder
 * and channel (which exist already) and the host runs this for `project.created` right after the commit. The project resource itself is only ever shared here (applyRole skips it while a project is being made).
 */
export async function grantOnProject(ctx: ProjectsCtx, projectId: string): Promise<void> {
  // in the project's queue: the members it reads are still the members when its grants land, so a remove or a role change made meanwhile is never undone by it
  await oneAtATime(ctx, projectId, async () => {
    const p = projectBy(ctx.db, projectId);
    if (!p) return;
    // first, so the project is closed with its record from the start (an adopted record may be closed already); a failure is thrown after the roles are written, and the event is tried again
    const follows = await followProject(ctx, projectId, p.recordId);
    const matrix = await tolerant<{ kind?: string }>(ctx, "spaces.matrix", {}, {});
    const move = moveOfRecord(ctx.db, p.recordId);
    // a stop between putting it away and noting that: it wakes, or the steps below are refused
    if (move?.asleep && !move.done) clearArchived(ctx.db, projectId);
    const share = (resource: { type: string; id: string }, subject: { kind: string; id: string }, level: string): Promise<unknown> =>
      call(
        ctx,
        "access.share",
        { resource, subject, level, source: sourceTag(projectId) },
        { idempotencyKey: `prj-share:${projectId}:${subject.id}:${level}:${resource.type}:${globalThis.crypto.randomUUID()}` },
      );
    const maker = move?.who;
    const things = resourcesOf(ctx, p).filter((r) => r.type !== "channel");
    const roles = async (): Promise<void> => {
      for (const m of membersOf(ctx.db, projectId)) {
        if (matrix.kind === "personal" && m.principal === me(ctx)) continue;
        await unlessPersonalAgent(m, async () => {
          await share({ type: "project", id: projectId }, subjectOf(m), LEVEL_OF[m.role]);
          // a project that was a channel: its people are in the chat already, and its maker gave themselves the rest
          if (!move || m.principal === maker) return;
          for (const r of things) if (r.type !== "project") await share(r, subjectOf(m), LEVEL_OF[m.role]);
        });
      }
    };
    // once it is done its people decide who it is open to, and the same event told twice changes nothing of that
    if (move && !move.done)
      await asTheChannelIs(ctx, projectId, move, {
        things,
        record: { type: "record", id: p.recordId },
        share,
        unshare: (resource, subject) => call(ctx, "access.unshare", { resource, subject, source: sourceTag(projectId) }),
        roles,
        personal: matrix.kind === "personal",
      });
    else await roles();
    if (!follows) throw new Error("The project does not follow its record yet.");
    if (move && !move.done) {
      // last of all: a project that is put away takes no more changes
      if (move.asleep) setArchived(ctx.db, projectId, ctx.now(), move.who);
      saveMove(ctx.db, { ...move, done: true });
    }
  });
}

/**
 * One queue per project for everything that writes its role grants: the starting-roles consumer (grantOnProject), a role given or changed (applyRole) and a role taken away (removeMember). Each reads the
 * members and then awaits its access.share and access.unshare calls; run side by side, a write planned from an older read landed after a newer change and gave back access that had just been taken
 * away. In the queue each one reads and writes as a whole, so a call that takes a role away answers only when nothing still running can write that role back. Nothing in the queue waits for
 * another entry of the same project (the calls it makes go to other modules), so it cannot wait on itself.
 */
export function oneAtATime<T>(ctx: Pick<ProjectsCtx, "space">, projectId: string, work: () => Promise<T>): Promise<T> {
  return queued(`project:${ctx.space}:${projectId}`, work, {
    onLimit: (key, ms) =>
      (ctx as Partial<ProjectsCtx>).log?.warn("projects: a role change took too long; the next one runs", {
        key,
        limitMs: ms,
      }),
  });
}

/** Tasks for counts; a project still opens when Tasks does not answer. */
async function tasksOrNone(ctx: ProjectsCtx, p: Project): Promise<TaskView[]> {
  try {
    return await loadTasks(ctx, p);
  } catch (e) {
    ctx.log.warn("projects: tasks did not answer", { project: p.projectId, error: codeOf(e) });
    return [];
  }
}

// ---- people ----

/** The project as it stands now. Read it in the queue: while a call waited there, the project may have got a new chat, and the role belongs on that one. */
const asItIs = (ctx: ProjectsCtx, p: Project): Project => projectBy(ctx.db, p.projectId) ?? p;

/**
 * A project always has somebody who leads it: the last one steps down, or is taken off, only after another one is in (examiner, 26 Dec 2026: an agent asked for both at once, the first was refused, and nobody led).
 * An agent in the Trash and a person who is suspended keep their role, because they can come back, but they lead nothing now. A group that was deleted leads nothing either; one that is there counts, also when nobody is in it.
 */
async function keepALead(ctx: ProjectsCtx, p: Project, leaving: string, then: string): Promise<void> {
  const others = membersOf(ctx.db, p.projectId).filter((m) => m.role === "lead" && m.principal !== leaving);
  for (const m of others) if (m.kind === "person" && (await isActive(ctx, m.principal))) return;
  const agents = others.filter((m) => m.kind === "agent").map((m) => m.principal);
  if (agents.length > 0) {
    const gone = await agentsGone(ctx, agents);
    if (agents.some((id) => !gone.has(id))) return;
  }
  for (const m of others) if (m.kind === "group" && (await groupIsThere(ctx, m.principal))) return;
  raise(ctx, "validation.precondition_failed", `Choose who leads this project first. ${then}`, { reason: "last_lead" });
}
/** Is this person here and not suspended? */
async function isActive(ctx: ProjectsCtx, id: string): Promise<boolean> {
  try {
    const got = await call<{ principal?: { status?: string } }>(ctx, "access.principals.get", { principal: { kind: "person", id } });
    return got.principal?.status === "active";
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return false;
    throw e;
  }
}
/** Is this group still there? A deleted one keeps its row here. */
async function groupIsThere(ctx: ProjectsCtx, id: string): Promise<boolean> {
  try {
    await call(ctx, "access.groups.get", { groupId: id });
    return true;
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return false;
    throw e;
  }
}
/** Which of these agents are in the Trash or erased. */
export async function agentsGone(ctx: ProjectsCtx, ids: string[]): Promise<Set<string>> {
  return new Set((await call<{ gone: string[] }>(ctx, "host.hook.call.agents.gone", { input: { ids } })).gone);
}
/** The projects where every one who leads is an agent or a group that is gone. One that nobody leads yet is still being made. */
export async function leaderless(ctx: ProjectsCtx): Promise<{ projects: string[] }> {
  const leads = new Map<string, string[]>();
  for (const m of ctx.db.all(`SELECT "projectId", "principal" FROM projects_member WHERE "role" = 'lead' ORDER BY "projectId", "principal"`) as Array<{ projectId: string; principal: string }>)
    leads.set(m.projectId, [...(leads.get(m.projectId) ?? []), m.principal]);
  const noPerson = [...leads].filter(([, who]) => who.every((id) => /^(agt|grp)_/.test(id)));
  const ids = [...new Set(noPerson.flatMap(([, who]) => who))];
  const agents = ids.filter((id) => id.startsWith("agt_"));
  const gone = agents.length > 0 ? await agentsGone(ctx, agents) : new Set<string>();
  for (const id of ids) if (id.startsWith("grp_") && !(await groupIsThere(ctx, id))) gone.add(id);
  return { projects: noPerson.filter(([, who]) => who.every((id) => gone.has(id))).map(([projectId]) => projectId) };
}

/** Give a principal a role: the previous grants of that source go, the new ones are written on the project, its folder and its channel. */
export function applyRole(
  ctx: ProjectsCtx,
  p: Project,
  principal: string,
  role: Role,
  announce = true,
  deferProject = false,
  folderClosed = false,
): Promise<{ member: Member; previous?: Role }> {
  return oneAtATime(ctx, p.projectId, () => applyRoleNow(ctx, asItIs(ctx, p), principal, role, announce, deferProject, folderClosed));
}
async function applyRoleNow(
  ctx: ProjectsCtx,
  p: Project,
  principal: string,
  role: Role,
  announce: boolean,
  deferProject: boolean,
  folderClosed: boolean,
): Promise<{ member: Member; previous?: Role }> {
  const kind = kindOfPrincipal(principal);
  if (!kind) raise(ctx, "validation.bad_input", "A person, an agent or a group holds a project role.", { principal });
  const before = memberOf(ctx.db, p.projectId, principal);
  if (before?.role === "lead" && role !== "lead") await keepALead(ctx, p, principal, "Then this role can change.");
  const member: Member = { principal, role, kind, since: before?.since ?? ctx.now() };
  const matrix = await tolerant<{ kind?: string }>(ctx, "spaces.matrix", {}, {});
  const ownPersonal = matrix.kind === "personal" && principal === me(ctx);
  const touched: Array<{ type: string; id: string }> = [];
  let wasLed: { lead: unknown } | undefined;
  try {
    for (const r of ownPersonal ? [] : resourcesOf(ctx, p)) {
      // a project that is being made is not a resource yet: it becomes one when this call commits, so the grants on it follow (grantOnProject)
      if (deferProject && r.type === "project") continue;
      if (folderClosed && r.type === "folder") continue;
      touched.push(r);
      await replaceRole(ctx, p, r, member, before);
    }
    // the page before the chat: a page in the Trash refuses, and then nobody sits in the chat yet
    if (role === "lead") {
      const led = (await readRecord(ctx, p))["lead"] ?? null;
      await writeRecord(ctx, p, { lead: principal });
      wasLed = { lead: led };
    }
    await seat(ctx, p, member, ownPersonal);
  } catch (e) {
    // all of it or nothing: whoever was refused part way holds what they held before. A project that is being made is taken away whole (makeProject)
    if (!deferProject) await putBack(ctx, p, touched, member, before, wasLed);
    throw e;
  }
  saveMember(ctx.db, p.projectId, member);
  // projects.create and projects.from_channel declare project.created, not project.member_set: the first people on a project are part of its creation
  if (announce) emitP(ctx, "project.member_set", p.projectId, { principal, role, previous: before?.role });
  return { member, ...(before ? { previous: before.role } : {}) };
}

/**
 * The project's channel is invite-only: a grant lets a person read it, but they are only IN it (and the Chat tab opens it, channels.get answers) once they are added. A refusal is said, never swallowed
 * (a member or teammate silently missing from the channel). Only a channel that is gone is let pass.
 */
async function seat(ctx: ProjectsCtx, p: Project, m: Member, ownPersonal: boolean): Promise<void> {
  if (!p.channelId) return;
  if (m.kind === "person" && !ownPersonal)
    await intoChannel(ctx, "channels.members.add", { channelId: p.channelId, personIds: [m.principal] });
  if (m.kind === "agent")
    await intoChannel(ctx, "channels.agents.add", {
      channelId: p.channelId,
      agentId: m.principal,
      mode: m.role === "lead" ? "lead" : "listen",
    });
}

/** A role that was refused part way: what it gave is taken back, and the role held before is given again. A step that fails is logged and the rest still runs; the refusal itself is what the caller hears. */
async function putBack(
  ctx: ProjectsCtx,
  p: Project,
  touched: ReadonlyArray<{ type: string; id: string }>,
  member: Member,
  before: Member | undefined,
  wasLed: { lead: unknown } | undefined,
): Promise<void> {
  const failed = (on: string, e: unknown): void =>
    ctx.log.warn("projects: a refused role could not be put back", { project: p.projectId, on, error: codeOf(e) });
  if (wasLed) await writeRecord(ctx, p, wasLed).catch((e: unknown) => failed("lead", e));
  for (const r of touched) {
    try {
      if (before) await replaceRole(ctx, p, r, before, member);
      else await call(ctx, "access.unshare", { resource: r, subject: subjectOf(member), source: sourceTag(p.projectId) });
    } catch (e) {
      failed(r.type, e);
    }
  }
}

/**
 * The role's grant on one thing, in place of the one held now. Access changes the grant of the same source where it stands, so a refusal leaves the old one: taken away first, it could be the last grant
 * the project has there, and then the host may not write it again. An agent's old grant does go first, because its reach as the maker of the thing goes with it.
 */
async function replaceRole(
  ctx: ProjectsCtx,
  p: Project,
  r: { type: string; id: string },
  member: Member,
  now: Member | undefined,
): Promise<void> {
  if (now && member.kind === "agent")
    await unlessPersonalAgent(member, () => call(ctx, "access.unshare", { resource: r, subject: subjectOf(member), source: sourceTag(p.projectId) }));
  await shareRole(ctx, p, r, member, member.role);
}

/**
 * A Personal Space shares with nobody, and lets only the person give their own agents a grant. When an agent is the one asking (it made the project, or it changes a role after a yes), the grant is
 * refused. Nothing is lost by leaving it out: in a Personal Space an agent already holds Edit on the whole Space.
 */
const isPersonalAgent = (member: Member, e: unknown): boolean => member.kind === "agent" && codeOf(e) === "permission.needs_team";

async function unlessPersonalAgent(member: Member, grant: () => Promise<unknown>): Promise<void> {
  try {
    await grant();
  } catch (e) {
    if (!isPersonalAgent(member, e)) throw e;
  }
}

/**
 * One role grant. A person's own assistant holds at most Edit on what it makes, so it cannot hand out Manage, but the person who made the project already owns its folder and its channel and
 * holds Manage through that. A grant the owner does not need is skipped for the owner, never an error: making a project is all or nothing, and the maker is not the one to be refused.
 */
export async function shareRole(
  ctx: ProjectsCtx,
  p: Project,
  r: { type: string; id: string },
  member: Member,
  role: Role,
): Promise<void> {
  try {
    await call(
      ctx,
      "access.share",
      { resource: r, subject: subjectOf(member), level: LEVEL_OF[role], source: sourceTag(p.projectId) },
      {
        idempotencyKey: `prj-share:${p.projectId}:${member.principal}:${role}:${r.type}:${globalThis.crypto.randomUUID()}`,
      },
    );
  } catch (e) {
    const code = codeOf(e);
    if (isPersonalAgent(member, e)) return;
    if (code !== "permission.not_contained" && code !== "permission.no_grant") throw e;
    if (member.kind === "person" && (await ownsResource(ctx, r, member.principal))) return;
    throw e;
  }
}

/** Does this person own the resource (and so hold Manage on it whatever is granted)? */
async function ownsResource(ctx: ProjectsCtx, r: { type: string; id: string }, person: string): Promise<boolean> {
  const got = await tolerant<{ shares?: Array<{ through?: string; grant?: { subject?: { id?: string } } }> }>(
    ctx,
    "access.shares_of",
    { resource: r },
    {},
  );
  return (got.shares ?? []).some((s) => s.through === "owner" && s.grant?.subject?.id === person);
}

export async function membersList(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "view");
  return { members: membersOf(ctx.db, p.projectId) };
}

/**
 * Roles change for someone who manages the project (its Lead, its owner) and for a Space owner or admin (the Console's own right), whoever leads it. A Space admin holds no grant on the project's
 * things, so the host writes the grants for them: the daemon runs the access.share and access.unshare of these two calls as the host, and only for a grant with source project:<id> on the
 * project's own things. Anyone else is told so in one plain line, before anything is written.
 */
function manageToChangeRoles(ctx: ProjectsCtx, projectId: string, cap: string): Project {
  const known = isSpaceAdmin(ctx) ? projectBy(ctx.db, projectId) : undefined;
  if (known) return known;
  try {
    return visible(ctx, projectId, "manage", cap); // the call by its name: the Assistant of a lead holds this one and no other (kernel, asksForLead)
  } catch (e) {
    if (codeOf(e) === "permission.no_grant")
      raise(
        ctx,
        "permission.no_grant",
        "You need to manage this project to change roles. Ask its Lead or the Space owner.",
        { reason: "needs_level", level: "manage" },
      );
    throw e;
  }
}

/**
 * Whoever brings an agent into a project opens it to everybody there, so they must be able to use it themselves. Knowing it (it sits in a chat they read) is not enough. The answer is the one for an
 * agent that never was, word for word as the door says it (host/src/invoke.ts). An agent just made for this project does not pass here: it is no resource yet (teammatesCreate).
 */
function refuseUnusable(ctx: ProjectsCtx, principal: string, cap: string): void {
  if (kindOfPrincipal(principal) !== "agent") return;
  if (ctx.authorize?.({ perm: null, level: "use" }, { type: "agent", id: principal }).effect === "allow") return;
  raise(ctx, "permission.not_found", "That agent does not exist.", { cap, reason: "not_found" });
}

export async function membersSet(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = manageToChangeRoles(ctx, input.projectId, "projects.members.set");
  const again = keyed<{ member: Member }>(ctx, input.idempotencyKey, "projects.members.set");
  if (again) return again;
  refuseUnusable(ctx, input.principal, "projects.members.set");
  let member: Member;
  try {
    ({ member } = await applyRole(ctx, p, input.principal, input.role));
  } catch (e) {
    const x = e as { error?: { details?: { reason?: string } }; details?: { reason?: string } };
    // a closed chat has its own sentence (host/src/seams/project-chat-people.ts); the words of the access rules are not for a person
    if (codeOf(e) !== "permission.no_grant" || (x.error?.details?.reason ?? x.details?.reason) === "not_in_chat") throw e;
    raise(ctx, "permission.no_grant", "You can not add people to this project. Ask the person who made it.", {
      reason: "needs_level",
      level: "manage",
    });
  }
  const res = { member };
  remember(ctx, input.idempotencyKey, "projects.members.set", res);
  return res;
}

/** Take a principal off a project: its grants of this project go, the lead field is cleared if it was the lead, and the project says so. */
async function removeMemberNow(ctx: ProjectsCtx, p: Project, asked: Member, by?: string): Promise<void> {
  const m = memberOf(ctx.db, p.projectId, asked.principal) ?? asked; // the role as it stands now, in the queue (a change may have run while this waited)
  if (m.role === "lead") await keepALead(ctx, p, m.principal, "Then they can be taken off.");
  await endManaging(ctx, p, m.principal, by);
  for (const r of resourcesOf(ctx, p))
    await call(ctx, "access.unshare", { resource: r, subject: subjectOf(m), source: sourceTag(p.projectId) });
  // out of the project's channel too, and plainly: a refusal fails the remove (the role stays, so a retry finishes it), never "removed" while they are still in. A channel that is gone is no refusal.
  // The daemon runs these two as the host for projects.members.remove and the teammates calls, on this project's own channel only (host/src/daemon/daemon.ts), whoever the caller is.
  if (m.kind === "person" && p.channelId)
    await outOfChannel(ctx, "channels.members.remove", { channelId: p.channelId, personId: m.principal });
  if (m.kind === "agent" && p.channelId)
    await outOfChannel(ctx, "channels.agents.remove", { channelId: p.channelId, agentId: m.principal });
  dropMember(ctx.db, p.projectId, m.principal);
  // an agent's workspace stops mounting the project before this answers (12 Nov: in force when the call returns); a terminal that does not answer never fails the removal, its consumer finishes the job
  if (m.kind === "agent")
    await tolerant(
      ctx,
      "host.hook.call.terminal.workspace_revoke",
      { input: { agentId: m.principal, projectId: p.projectId } },
      null,
    );
  if (m.role === "lead") {
    const fields = await readRecord(ctx, p);
    if (fields["lead"] === m.principal) await writeRecord(ctx, p, { lead: null });
  }
  emitP(ctx, "project.member_removed", p.projectId, { principal: m.principal });
}

/**
 * Out of the project's own channel. A not-found is believed only when the channel itself reads as gone: an invite-only channel also answers not_found to someone outside it, so the channel is read
 * again (in the daemon this read, like the removal, runs as the host on the project's own channel, host/src/daemon/daemon.ts CHANNEL_FOLLOWS) and a channel that is still there fails the remove.
 */
async function outOfChannel(
  ctx: ProjectsCtx,
  cap: string,
  input: Record<string, unknown> & { channelId: string },
): Promise<void> {
  try {
    await call(ctx, cap, input);
  } catch (e) {
    if (codeOf(e) !== "validation.not_found") throw e;
    let gone = false;
    try {
      await call(ctx, "channels.get", { channelId: input.channelId });
    } catch (g) {
      gone = codeOf(g) === "validation.not_found";
    }
    if (!gone) throw e;
  }
}

/** Take this principal off the project if they are on it, reading the row in the project's queue: a role still waiting there (behind the consumer) lands first, and this remove then takes it. */
export function removeIfMember(
  ctx: ProjectsCtx,
  p: Project,
  principal: string,
  only?: (m: Member) => boolean,
  /** who takes them off it, when it is not the caller */
  by?: string,
): Promise<boolean> {
  return oneAtATime(ctx, p.projectId, async () => {
    const m = memberOf(ctx.db, p.projectId, principal);
    if (!m || (only && !only(m))) {
      // who made it and left it by themselves may still manage it: this ends that
      if (!m && !only) await endManaging(ctx, asItIs(ctx, p), principal, by);
      return false;
    }
    await removeMemberNow(ctx, asItIs(ctx, p), m, by);
    return true;
  });
}

export async function membersRemove(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = manageToChangeRoles(ctx, input.projectId, "projects.members.remove");
  const removed = await removeIfMember(ctx, p, input.principal);
  if (!String(input.principal).startsWith("usr_")) return { removed };
  // a chat given by name is not held by the role, so it stays: whoever ends the role is told, also when they ask a second time because the first answer got lost. The role is gone by now; when the chats cannot be read this says nothing about them and never undoes the removal
  const { chats } = await tolerant<{ chats: unknown[] }>(
    ctx,
    "threads.given_to",
    { projectId: p.projectId, personId: input.principal },
    { chats: [] },
  );
  return { removed, ...(chats.length > 0 ? { stillIn: chats } : {}) };
}

// ---- making a project ----

export async function requireProjectType(ctx: ProjectsCtx, type: string): Promise<void> {
  try {
    const r = await call<{ type?: { template?: string } }>(ctx, "schema.types.get", { type });
    if (r.type?.template !== "project")
      raise(ctx, "validation.bad_input", `${type} is not a project type. Journeys and the Projects type are.`, {
        type,
      });
  } catch (e) {
    if (codeOf(e) === "validation.not_found")
      raise(ctx, "validation.bad_input", `There is no record type called ${type}.`, { type });
    throw e;
  }
}

/** The Projects folder of the Space (the root key `projects` of the Files tree). */
export async function projectsRoot(ctx: ProjectsCtx): Promise<string> {
  const found = await call<{ folders?: FolderOut[] }>(ctx, "files.folder.search", {
    q: "Projects",
    scope: "folders",
    limit: 20,
  });
  const root =
    (found.folders ?? []).find((f) => f.name === "Projects" && f.parentId === undefined) ??
    (found.folders ?? []).find((f) => f.path === "Projects");
  if (!root) raise(ctx, "internal.unexpected", "The Projects folder is missing from this Space.");
  return root.folderId;
}

/**
 * Everyone a new project starts with must be someone access.share could give that role to, checked here under the caller's own ctx, before anything is made. A person or agent must be in the
 * Space and not removed, a group must exist, and the role must be a project role. The caller holds Manage on what they make (they own it), the most any role grants, so the ceiling for the roles
 * they hand out is theirs by construction; the later grants are written by the host after the commit and add only these people (grantOnProject).
 */
async function vetStarters(ctx: ProjectsCtx, members: ReadonlyMap<string, Role>): Promise<void> {
  for (const [id, role] of members) {
    if (!Object.hasOwn(LEVEL_OF, role))
      raise(ctx, "validation.bad_input", "That is not a project role.", { principal: id, role });
    const kind = kindOfPrincipal(id)!;
    try {
      if (kind === "group") await call(ctx, "access.groups.get", { groupId: id });
      else {
        const got = await call<{ principal?: { status?: string } }>(ctx, "access.principals.get", {
          principal: { kind, id },
        });
        if (got.principal?.status === "removed")
          raise(ctx, "validation.precondition_failed", "That person was removed.", { principal: id });
      }
    } catch (e) {
      const code = codeOf(e);
      if (
        code === "validation.not_found" ||
        code === "validation.bad_input" ||
        code === "validation.precondition_failed"
      )
        raise(ctx, "validation.bad_input", `${id} is not in this Space, so it cannot hold a project role.`, {
          principal: id,
        });
      throw e;
    }
  }
}

export interface Plan {
  type: string;
  title: string;
  summary?: string | undefined;
  goal?: string | undefined;
  lead?: string | undefined;
  start?: number | undefined;
  due?: number | undefined;
  stages: Array<{ key: string; title: string }>;
  members: Array<{ principal: string; role: Role }>;
  source: Source;
  key: string;
  /** From a channel: the channel that already exists and its folder, if it has one. */
  channel?: { channelId: string; threadId?: string | undefined; folderId?: string | undefined } | undefined;
  /** Adopting a record that exists (adoptRecord): its id, and the folder it already has if any. No new record is made. */
  existing?: { recordId: string; folderId?: string | undefined } | undefined;
}

/** Whether somebody closed this folder to the people they add. */
async function folderIsClosed(ctx: ProjectsCtx, folderId: string): Promise<boolean> {
  const { audience } = await call<{ audience?: string }>(ctx, "access.shares_of", { resource: { type: "folder", id: folderId } });
  return audience === "added";
}

/** While it is at work on a new record, nobody else makes a folder for that record (making.ts). For a record that exists, whoever adopts it says so. */
export function makeProject(ctx: ProjectsCtx, o: Plan): Promise<Made> {
  return o.existing ? build(ctx, o) : makingNew(ctx.space, (named) => build(ctx, o, named));
}

async function build(ctx: ProjectsCtx, o: Plan, named?: (recordId: string) => void): Promise<Made> {
  const now = ctx.now();
  const projectId = newId("prj", now);
  const maker = me(ctx);
  const lead = o.lead ?? (maker.startsWith("usr_") ? maker : undefined);
  const members: Map<string, Role> = rolesFrom<Role>(maker, lead, o.members);
  for (const id of members.keys())
    if (!kindOfPrincipal(id))
      raise(ctx, "validation.bad_input", "A person, an agent or a group holds a project role.", { principal: id });

  // a record that becomes a project keeps the agents it already had; nobody brings them in
  if (!o.existing) for (const id of members.keys()) refuseUnusable(ctx, id, "projects.create");
  await vetStarters(ctx, members);

  let recordId = o.existing?.recordId;
  if (!recordId) {
    const rec = await call<{ record?: { id?: string } }>(
      ctx,
      "records.create",
      {
        type: o.type,
        fields: clean({
          title: o.title,
          summary: o.summary,
          status: "planning",
          lead,
          start: o.start === undefined ? undefined : isoOf(o.start),
          due: o.due === undefined ? undefined : isoOf(o.due),
          goal: o.goal,
          stages: o.stages.map((s) => s.key),
        }),
      },
      { idempotencyKey: `prj-rec:${o.key}` },
    );
    recordId = rec.record?.id;
  }
  if (!recordId) raise(ctx, "internal.unexpected", "The project record was not created.");
  named?.(recordId);

  let folderId = o.channel?.folderId ?? o.existing?.folderId;
  if (!folderId) {
    const root = await projectsRoot(ctx);
    try {
      folderId = (
        await call<{ folder: FolderOut }>(
          ctx,
          "files.folder.create",
          { parentId: root, name: folderNameOf(o.title), idempotencyKey: `prj-folder:${o.key}` },
          { idempotencyKey: `prj-folder:${o.key}` },
        )
      ).folder.folderId;
    } catch (e) {
      if (codeOf(e) !== "validation.duplicate") throw e;
      // two projects may share a name; the folder takes the end of the record id to stay apart
      folderId = (
        await call<{ folder: FolderOut }>(
          ctx,
          "files.folder.create",
          { parentId: root, name: `${folderNameOf(o.title)} ${recordId.slice(-4)}`, idempotencyKey: `prj-folder2:${o.key}` },
          { idempotencyKey: `prj-folder2:${o.key}` },
        )
      ).folder.folderId;
    }
  }
  let channelId = o.channel?.channelId;
  let threadId = o.channel?.threadId;
  if (!channelId) {
    const ids = [...members.keys()];
    const make = (name: string, key: string) => call<{ channel?: { channelId?: string; mainThreadId?: string } }>(
      ctx,
      "channels.create",
      {
        name,
        visibility: "invite",
        recordId,
        folderId,
        memberIds: ids.filter((i) => i.startsWith("usr_")),
        agentIds: ids.filter((i) => i.startsWith("agt_")),
        // the first AI teammate leads, so a plain message is answered (a channel's listeners wait to be named). Without one nobody leads, and each writer's own Assistant answers (modules/chat/handlers/no-lead.ts)
        ...(ids.some((i) => i.startsWith("agt_")) ? { leadAgentId: ids.find((i) => i.startsWith("agt_")) } : {}),
      },
      { idempotencyKey: key },
    );
    const ch = await make(chatNameOf(o.title), `prj-channel:${o.key}`).catch((e: unknown) => {
      if (!nameTaken(e)) throw e;
      return make(chatNameOf(o.title, recordId.slice(-4)), `prj-channel:${o.key}:apart`);
    });
    channelId = ch.channel?.channelId;
    threadId = ch.channel?.mainThreadId;
    if (!channelId) raise(ctx, "internal.unexpected", "The project channel was not created.");
  }

  const p: Project = {
    projectId,
    recordId,
    type: o.type,
    channelId,
    folderId,
    threadId,
    source: o.source,
    createdBy: maker,
    createdAt: now,
  };
  saveProject(ctx.db, p);
  let closed = false;
  try {
    replaceStages(
      ctx.db,
      projectId,
      o.stages.map((s, order) => ({ key: s.key, title: s.title, order })),
    );
    await writeRecord(ctx, p, { channel: channelId, folder: folderId });
    // the project's folder follows its record: a project record set apart takes its files with it (the roles on the folder still add their people)
    await followRecord(ctx, folderId, recordId);
    emitP(ctx, "project.created", projectId, { recordId, type: o.type, channelId, folderId, source: o.source });
    // a page's folder that somebody closed stays as it is: who is in it is theirs to say. Not knowing is an error, never "open"
    closed = o.existing?.folderId ? await folderIsClosed(ctx, folderId) : false;
    for (const [principal, role] of members) await applyRole(ctx, p, principal, role, false, true, closed);
  } catch (e) {
    // all or nothing: a project that failed half way must not be listed, found or counted. What this call made in other modules goes to Trash where it can; the project's own rows go.
    for (const t of ["projects_member", "projects_stage", "projects_project"]) {
      try {
        ctx.db.run(`DELETE FROM ${t} WHERE projectId = ?`, projectId);
      } catch {
        /* the rows are gone or were never made */
      }
    }
    // (an agent deleting a record is held at the Gate for a person; a half-made project is not worth a card, so only a person's own call tidies the record)
    if (!o.existing && ctx.principal.kind === "person")
      await tolerant(ctx, "records.delete", { type: o.type, recordId }, {});
    throw e;
  }
  return { projectId, recordId, channelId, folderId, ...(closed ? { folderClosed: true } : {}) };
}

/** What a copy takes along, read before anything is made. */
interface CopyFrom {
  from: Project;
  fields: Record<string, unknown>;
  tasks: TaskView[];
}

/**
 * The project a new one is copied from, read with the caller's own rights. One they may not see, or one in the Trash, is answered like an id that does not exist.
 * All of it is read here, before the new project is made, so a refusal leaves no half-made project with the stage names of a closed one (guard, 26 Dec 2026).
 */
async function sourceOf(ctx: ProjectsCtx, template: string): Promise<CopyFrom> {
  const missing = (): never =>
    raise(ctx, "validation.bad_input", `There is no project template called ${template}.`, { template });
  const from = template.startsWith("prj_") ? projectBy(ctx.db, template) : undefined;
  if (!from || !allows(ctx, "view", from.projectId)) return missing();
  try {
    return { from, fields: await readRecord(ctx, from), tasks: await loadTasks(ctx, from) };
  } catch (e) {
    const code = codeOf(e);
    if (code === "validation.not_found") return missing();
    if (code === "permission.no_grant" || code === "permission.not_found")
      raise(ctx, "permission.no_grant", "You cannot open the page of this project, so you cannot make a copy of it.");
    throw e;
  }
}

/** Copy the open tasks of a template project into a new one, for whoever makes the copy; dates keep their distance from the template's start. */
async function copyTemplate(ctx: ProjectsCtx, source: CopyFrom, made: Made, start: number | undefined): Promise<void> {
  const { from, fields } = source;
  const base = msOf(fields["start"]);
  const shift = start !== undefined && base !== undefined ? start - base : 0;
  const plans = plansOf(ctx.db, from.projectId);
  const ids = new Map<string, string>();
  for (const t of source.tasks) {
    if (t.state === "canceled") continue;
    const plan = plans.get(t.taskId);
    const out = await call<{ task?: { id?: string } }>(
      ctx,
      "tasks.create",
      clean({
        title: t.title,
        assigned: { kind: "person", id: me(ctx) },
        recordId: made.recordId,
        due: t.due === undefined ? undefined : t.due + shift,
      }),
      { idempotencyKey: `prj-tpl:${made.projectId}:${t.taskId}` },
    );
    const id = out.task?.id;
    if (!id) continue;
    ids.set(t.taskId, id);
    if (plan)
      savePlan(ctx.db, made.projectId, id, {
        stage: plan.stage ?? null,
        start: plan.start === undefined ? null : plan.start + shift,
        ord: plan.ord ?? null,
      });
  }
  for (const l of linksOf(ctx.db, from.projectId)) {
    const a = ids.get(l.from),
      b = ids.get(l.to);
    if (a && b) {
      await call(ctx, "tasks.dependencies.add", { taskId: b, dependsOnId: a });
      addLink(ctx.db, made.projectId, { from: a, to: b });
    }
  }
}

type Starters = Array<{ principal: string; role: Role }>;

/**
 * An agent never lets others in, people or agents: who gets access stays with the person it works for. A project it is asked to make with others in it is made without them, and the answer says who is missing.
 * Only the agent itself and the person's own Assistant come in with it, as the Gate lets the project's chat through (host/src/daemon/auto-free.ts).
 * Without this the project's channel waited for a yes that made a channel and no project (lead, 24 Dec 2026).
 * An agent named as lead comes in as a member and the person leads: refused at the very end, it left a page and a chat behind. Who is in and who is not: lib/project-starters.ts, which the card reads too.
 */
async function withoutOthers(
  ctx: ProjectsCtx,
  askedLead: string | undefined,
  asked: Starters,
): Promise<{ lead?: string | undefined; members: Starters; note?: string }> {
  const maker = me(ctx);
  if (!makesForAPerson(ctx.principal.kind, maker)) return { lead: askedLead, members: asked };
  const own = namesOtherAgent(ctx.principal.id, askedLead, asked)
    ? (await call<{ agentId?: string }>(ctx, "agents.assistant_of", { personId: maker })).agentId
    : undefined;
  const { lead, members, missing: out, stay } = splitStarters<Role>({ maker, self: ctx.principal.id, own }, askedLead, asked);
  const nameOf = async (id: string): Promise<string> => {
    if (kindOfPrincipal(id) === "group")
      return (await call<{ group: { name: string } }>(ctx, "access.groups.get", { groupId: id })).group.name;
    const got = await call<{ principal: { name: string } }>(ctx, "access.principals.get", {
      principal: { kind: id.startsWith("agt_") ? "agent" : "person", id },
    });
    return got.principal.name;
  };
  const listed = async (ids: string[]): Promise<string> => {
    const names = await Promise.all(ids.map(nameOf));
    return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  };
  if (out.size === 0 && stay.length === 0) return { lead, members };
  // somebody who does not exist is refused as before, not named as missing
  if (out.size > 0) await vetStarters(ctx, out);
  const person = await nameOf(maker);
  const led = stay.length === 0 ? "" : ` ${await listed(stay)} ${stay.length === 1 ? "is" : "are"} in it as ${stay.length === 1 ? "a member" : "members"}, and ${lead === undefined || lead === maker ? person : await nameOf(lead)} leads it.`;
  const missing = out.size === 0 ? "" : ` ${await listed([...out.keys()])} ${out.size === 1 ? "is" : "are"} not in it yet. ${person} can add them under Add people.`;
  return {
    lead,
    members,
    note: `The project is ready.${led}${missing}`,
  };
}

export async function create(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const again = keyed<Made>(ctx, input.idempotencyKey, "projects.create");
  if (again) return again;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) raise(ctx, "validation.bad_input", "A project needs a name.");
  if (input.start !== undefined && input.due !== undefined && input.start > input.due)
    raise(ctx, "validation.bad_input", "A project cannot start after it is due.");
  await requireProjectType(ctx, input.type);
  const pageTemplate = typeof input.overviewTemplate === "string" ? input.overviewTemplate : undefined;
  if (pageTemplate !== undefined) {
    seedTemplates(ctx);
    if (!templateBy(ctx.db, pageTemplate))
      raise(ctx, "validation.bad_input", `There is no page template called ${pageTemplate}.`, {
        overviewTemplate: pageTemplate,
      });
  }
  const template = typeof input.template === "string" ? input.template : undefined;
  const source = template === undefined ? undefined : await sourceOf(ctx, template);
  const stages =
    input.stages !== undefined ? buildStages(ctx, input.stages) : source ? stagesOf(ctx.db, source.from.projectId) : [];
  const start = await withoutOthers(ctx, input.lead, (input.members ?? []) as Starters);
  const made = await makeProject(ctx, {
    type: input.type,
    title,
    summary: input.summary,
    goal: input.goal,
    lead: start.lead,
    start: input.start,
    due: input.due,
    stages: stages.map((s) => ({ key: s.key, title: s.title })),
    members: start.members,
    source: source ? "template" : "new",
    // the record, the folder and the chat are asked for with this key, and there too it is only the caller's own
    key: ownKey(ctx, String(input.idempotencyKey)),
  });
  if (source) await copyTemplate(ctx, source, made, input.start);
  // the project starts on the page template: its blocks, made now, authored by whoever made the project
  if (pageTemplate !== undefined) startPage(ctx, made.projectId, pageTemplate);
  const res = clean({ ...made, note: start.note });
  remember(ctx, input.idempotencyKey, "projects.create", res);
  return res;
}

// ---- reads ----

export async function get(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  // the server itself holds no grant: it reads the name for the card of somebody who decides on access
  const p = (isHostService(ctx.principal) && projectBy(ctx.db, String(input.projectId))) || visible(ctx, input.projectId, "view");
  const [fields, tasks] = await Promise.all([shownFields(ctx, p), tasksOrNone(ctx, p)]);
  return { project: projectRow(ctx, p, fields, tasks) };
}

/** The fields to show, or undefined when the project's record is in the Trash: such a project leaves the lists instead of failing them, and is back when the record is. Any other failure is still a failure. */
async function fieldsUnlessGone(ctx: ProjectsCtx, p: Project): Promise<Record<string, unknown> | undefined> {
  try {
    return await shownFields(ctx, p);
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return undefined;
    throw e;
  }
}

export async function list(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const who = me(ctx);
  const mine = input.mine === true;
  // an archived project leaves the lists (it stays readable by its id); `archived: true` lists those instead
  const gone = archivedIds(ctx.db);
  // a project is listed only when projects.get would open it: the same test, so an id that list gives always resolves (a member row without the grant behind it is not a project the caller can see)
  const rows = allProjects(ctx.db).filter(
    (p) =>
      (input.type === undefined || p.type === input.type) &&
      allows(ctx, "view", p.projectId) &&
      (input.archived === true ? gone.has(p.projectId) : !gone.has(p.projectId)) &&
      (mine ? isMember(ctx.db, p.projectId, who) || p.createdBy === who : true),
  );
  // a status lives on the record, so a status filter reads the records first; without one only the page is read
  const out = async (ps: Project[]) =>
    (
      await Promise.all(
        ps.map(async (p) => {
          const fields = await fieldsUnlessGone(ctx, p);
          return fields && projectRow(ctx, p, fields, await tasksOrNone(ctx, p));
        }),
      )
    ).filter((r) => r !== undefined);
  if (input.status !== undefined) {
    const all = (await out(rows)).filter((r) => r.status === input.status);
    const pg = page(all, input.cursor, input.limit);
    return clean({ projects: pg.rows, next: pg.next, total: pg.total });
  }
  // a page is filled up past the projects that are gone; the total leaves out the ones met on the way (the rest are not read, so it never costs a read of every record)
  let pg = page(rows, input.cursor, input.limit);
  const size = pg.rows.length;
  let looked = size;
  const shown = await out(pg.rows);
  while (shown.length < size && pg.next !== undefined) {
    pg = page(rows, pg.next, size - shown.length);
    looked += pg.rows.length;
    shown.push(...(await out(pg.rows)));
  }
  return clean({ projects: shown, next: pg.next, total: rows.length - (looked - shown.length) });
}

/** The projects where one person holds a role, and which role, limited to the projects the asker can see: a profile says "Lead on Client portal launch" and never names a project the viewer has no way into. */
export async function rolesOf(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const who = me(ctx);
  const person = input.personId;
  if (typeof person !== "string" || !/^(usr|agt)_/.test(person))
    raise(ctx, "validation.bad_input", "That is not a person or an agent.");
  const shown = allProjects(ctx.db).filter(
    (p) =>
      memberOf(ctx.db, p.projectId, person) !== undefined &&
      (isMember(ctx.db, p.projectId, who) || p.createdBy === who || allows(ctx, "view", p.projectId)),
  );
  const roles = await Promise.all(
    shown.map(async (p) => {
      const fields = await fieldsUnlessGone(ctx, p);
      if (!fields) return undefined;
      const row = projectRow(ctx, p, fields, []);
      const archived = archivedAt(ctx.db, p.projectId) !== undefined;
      return { projectId: p.projectId, title: row.title, role: memberOf(ctx.db, p.projectId, person)!.role, ...(archived ? { archived } : {}) };
    }),
  );
  return { roles: roles.filter((r) => r !== undefined) };
}

export async function overview(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "view");
  const [fields, tasks] = await Promise.all([shownFields(ctx, p), tasksOrNone(ctx, p)]);
  const plans = plansOf(ctx.db, p.projectId);
  const now = ctx.now();
  const all = tasks.map((t) => planTask(t, plans.get(t.taskId)));
  const open = all.filter((t) => t.status !== "done" && t.status !== "canceled");
  const dueAt = (t: { due?: number | undefined }): number => t.due ?? Number.MAX_SAFE_INTEGER;
  const stillOpen = new Set(open.map((t) => t.taskId));
  const waitsOn = new Map(tasks.map((t) => [t.taskId, t.dependsOn] as const));
  const milestones = open
    .filter((t) => t.milestone && dueAt(t) >= now)
    .sort((a, b) => dueAt(a) - dueAt(b))
    .slice(0, 3);
  const late = open.filter((t) => t.due !== undefined && t.due < now).sort((a, b) => dueAt(a) - dueAt(b));
  const waiting = open.filter(
    (t) => t.ring !== undefined || (waitsOn.get(t.taskId) ?? []).some((d) => stillOpen.has(d)),
  );
  const u = updateOf(ctx.db, p.projectId);
  const threads: { threads?: Array<{ threadId: string; title?: string; createdAt?: number }> } = p.threadId
    ? await tolerant<{ threads?: Array<{ threadId: string; title?: string; createdAt?: number }> }>(
        ctx,
        "threads.list",
        { parentThreadId: p.threadId, limit: 5 },
        {},
      )
    : {};
  return clean({
    project: projectRow(ctx, p, fields, tasks),
    goal: typeof fields["goal"] === "string" && fields["goal"] ? fields["goal"] : undefined,
    statusUpdate: u ? { text: u.text, at: u.at, by: u.by, drafted: u.drafted } : undefined,
    milestones,
    late,
    waiting,
    decisions: [],
    people: membersOf(ctx.db, p.projectId),
    linked: await linkedRecords(ctx, p.projectId),
    pinnedFiles: pinsOf(ctx.db, p.projectId),
    updateDraft: ((d) => (d ? { text: d.text, at: d.at, by: d.by } : undefined))(draftOf(ctx.db, p.projectId)),
    recentThreads: (threads.threads ?? []).map((t) => ({
      threadId: t.threadId,
      title: t.title ?? "",
      at: t.createdAt ?? 0,
    })),
  });
}

/** The records linked to the project, as the Overview lists them: the type, the id and a title read from the record. */
async function linkedRecords(
  ctx: ProjectsCtx,
  projectId: string,
): Promise<Array<{ type: string; recordId: string; title: string }>> {
  const out: Array<{ type: string; recordId: string; title: string }> = [];
  for (const a of attachesOf(ctx.db, projectId, "record").slice(0, 20)) {
    const [type, recordId] = a.ref.includes("/")
      ? [a.ref.slice(0, a.ref.indexOf("/")), a.ref.slice(a.ref.indexOf("/") + 1)]
      : ["", a.ref];
    const got = await tolerant<{ record?: { id: string; type: string; fields: Record<string, unknown> } }>(
      ctx,
      "records.get",
      { ...(type ? { type } : {}), recordId },
      {},
    );
    if (!got.record) continue;
    const f = got.record.fields;
    out.push({
      type: got.record.type,
      recordId: got.record.id,
      title: String(f["title"] ?? f["name"] ?? got.record.id),
    });
  }
  return out;
}

export async function templatesList(ctx: ProjectsCtx, _input: In): Promise<unknown> {
  type FieldDef = { key?: string; options?: { stages?: Array<{ key?: string }> } };
  const described = await tolerant<{
    types?: Array<{ key: string; title: string; template?: string; fields?: FieldDef[] }>;
  }>(ctx, "schema.describe", {}, {});
  const builtin = (described.types ?? [])
    .filter((t) => t.template === "project")
    .map((t) => ({
      key: t.key,
      title: t.title,
      type: t.key,
      stages: ((t.fields ?? []).find((f) => f.key === "status")?.options?.stages ?? [])
        .map((s) => String(s.key ?? ""))
        .filter((k) => k !== ""),
      source: "builtin" as const,
    }));
  const starters = await tolerant<{ starters?: Array<{ templateId: string; title: string }> }>(
    ctx,
    "templates.project_starters",
    { kind: "project" },
    {},
  );
  const kit = (starters.starters ?? []).map((s) => ({
    key: s.templateId,
    title: s.title,
    type: "project",
    stages: [] as string[],
    source: "kit" as const,
  }));
  return { templates: [...builtin, ...kit] };
}

// ---- Overview upkeep ----

export async function postUpdate(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "edit");
  // Post with no text sends the draft the person has been editing; text sends that
  const given = typeof input.text === "string" ? input.text.trim() : "";
  const text = given || (draftOf(ctx.db, p.projectId)?.text ?? "").trim();
  if (!text) raise(ctx, "validation.bad_input", "Write the update first.");
  const at = ctx.now();
  const drafted = ctx.principal.kind === "agent";
  saveUpdate(ctx.db, p.projectId, { text, at, by: me(ctx), drafted });
  saveDraft(ctx.db, p.projectId, null);
  await writeRecord(ctx, p, clean({ status_update: text, status_update_at: at, status: input.status }));
  if (p.threadId) {
    // the update goes into the channel as the person who posted it, never as an agent speaking for them
    try {
      await call(
        ctx,
        "chat.post",
        { threadId: p.threadId, body: text },
        { idempotencyKey: `prj-update:${p.projectId}:${at}:${text.length}` },
      );
    } catch (e) {
      ctx.log.warn("projects: the update was kept but not posted to the channel", {
        project: p.projectId,
        error: codeOf(e),
      });
    }
  }
  emitP(ctx, "project.update_posted", p.projectId, { by: me(ctx), drafted });
  return { postedAt: at };
}

/** Archive or unarchive: a manager's call, audited. The project, its record, channel, folder and plan stay where they are and stay readable; it only leaves the lists. */
export async function archive(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "manage");
  const changed = setArchived(ctx.db, p.projectId, ctx.now(), ctx.principal.id);
  if (changed) emitP(ctx, "project.archived", p.projectId, { by: ctx.principal.id });
  return { archived: true, changed };
}
export async function unarchive(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "manage");
  const changed = clearArchived(ctx.db, p.projectId);
  if (changed) emitP(ctx, "project.unarchived", p.projectId, { by: ctx.principal.id });
  return { archived: false, changed };
}

export async function pinFile(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "edit");
  await call(ctx, "files.get", { fileId: input.fileId });
  if (addPin(ctx.db, p.projectId, input.fileId, ctx.now())) {
    await writeRecord(ctx, p, { pinned_files: pinsOf(ctx.db, p.projectId) });
    emitP(ctx, "project.file_pinned", p.projectId, { fileId: input.fileId });
  }
  return { ok: true };
}

export async function unpinFile(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "edit");
  if (!dropPin(ctx.db, p.projectId, input.fileId)) return { ok: false };
  await writeRecord(ctx, p, { pinned_files: pinsOf(ctx.db, p.projectId) });
  emitP(ctx, "project.file_unpinned", p.projectId, { fileId: input.fileId });
  return { ok: true };
}

export async function fileChat(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "edit");
  await call(ctx, "threads.get", { threadId: input.threadId });
  // the chat stays private; it gets the project's folder, and with it the project's memory and files
  if (p.folderId) await call(ctx, "threads.set_folder", { threadId: input.threadId, folderId: p.folderId });
  if (addFiled(ctx.db, p.projectId, input.threadId, ctx.now()))
    emitP(ctx, "project.chat_filed", p.projectId, { threadId: input.threadId });
  return { ok: true };
}

const DAY = 86_400_000;
const SHARE_DAYS = 30;
const SHARE_PREFIX = "/share/project/";
/** 144 random bits as hex: a link is its own key, so it cannot be guessed. */
const shareToken = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");

export async function shareOut(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "manage");
  // links to people outside the Space are off for a type until its Share sheet turns them on
  const outside = await call<{ outside?: boolean }>(ctx, "access.shares_of", {
    resource: { type: "record_type", id: p.type },
  }).catch(() => null);
  if (outside?.outside !== true)
    raise(
      ctx,
      "validation.precondition_failed",
      "Links outside the Space are off for this type. Turn them on in its Share sheet.",
    );
  if (input.expiresAt !== undefined && input.expiresInDays !== undefined)
    raise(ctx, "validation.bad_input", "Say when the link expires once: a time or a number of days.");
  if (input.expiresAt !== undefined && input.expiresAt <= ctx.now())
    raise(ctx, "validation.bad_input", "The link must expire in the future.");
  const expiresAt: number = input.expiresAt ?? ctx.now() + (input.expiresInDays ?? SHARE_DAYS) * DAY; // every link expires: a forgotten one stops working by itself
  const token = shareToken();
  ctx.db.run(
    "INSERT INTO projects_share (token, projectId, expiresAt, createdBy, createdAt) VALUES (?, ?, ?, ?, ?)",
    token,
    p.projectId,
    expiresAt,
    me(ctx),
    ctx.now(),
  );
  emitP(ctx, "project.shared_out", p.projectId, { expiresAt });
  return { url: `${SHARE_PREFIX}${token}`, expiresAt };
}

/** Revoke one link of the project. The row goes, so the host answers 404 for it from the next request. Revoking a link that is gone is `revoked: false`. */
export async function unshareOut(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const p = visible(ctx, input.projectId, "manage");
  const url = String(input.url);
  if (!url.startsWith(SHARE_PREFIX) || url.length === SHARE_PREFIX.length)
    raise(ctx, "validation.bad_input", "That is not a project link.");
  const token = url.slice(SHARE_PREFIX.length);
  const have = ctx.db.all("SELECT token FROM projects_share WHERE token = ? AND projectId = ?", token, p.projectId);
  if (have.length === 0) return { revoked: false };
  ctx.db.run("DELETE FROM projects_share WHERE token = ? AND projectId = ?", token, p.projectId);
  emitP(ctx, "project.unshared_out", p.projectId, {});
  return { revoked: true };
}

/**
 * What a client sees through a shared link, for the host's /share/project/<token> route (nobody else calls it). A link that is unknown, expired or revoked is the same `not_found`. The view is the title, status, goal,
 * the latest status update and the next milestones: no people, threads, files or task assignees, because the link holder is not a member.
 */
export async function sharedView(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  if (!isHostService(ctx.principal))
    raise(ctx, "permission.role_lacks_permission", "Only the server serves a shared link.", { reason: "system_only" });
  const token = String(input.token);
  const row = ctx.db.all("SELECT projectId, expiresAt FROM projects_share WHERE token = ?", token)[0] as
    | { projectId?: string; expiresAt?: number | null }
    | undefined;
  const p = row?.projectId ? projectBy(ctx.db, row.projectId) : undefined;
  if (!row || !p || (typeof row.expiresAt === "number" && row.expiresAt <= ctx.now()))
    raise(ctx, "validation.not_found", "That link does not work.");
  const [fields, tasks] = await Promise.all([readRecord(ctx, p), tasksOrNone(ctx, p)]);
  const plans = plansOf(ctx.db, p.projectId);
  const now = ctx.now();
  const next = tasks
    .map((t) => planTask(t, plans.get(t.taskId)))
    .filter(
      (t) => t.milestone && t.status !== "done" && t.status !== "canceled" && (t.due ?? Number.MAX_SAFE_INTEGER) >= now,
    )
    .sort((a, b) => (a.due ?? Number.MAX_SAFE_INTEGER) - (b.due ?? Number.MAX_SAFE_INTEGER))
    .slice(0, 3);
  const u = updateOf(ctx.db, p.projectId);
  const title =
    typeof fields["title"] === "string" && fields["title"]
      ? fields["title"]
      : typeof fields["name"] === "string"
        ? fields["name"]
        : "Project";
  return clean({
    title,
    status: typeof fields["status"] === "string" ? fields["status"] : "active",
    goal: typeof fields["goal"] === "string" && fields["goal"] ? fields["goal"] : undefined,
    statusUpdate: u ? { text: u.text, at: u.at } : undefined,
    milestones: next.map((t) => clean({ title: t.title, due: t.due, status: t.status })),
    expiresAt: typeof row.expiresAt === "number" ? row.expiresAt : undefined,
  });
}

/** A call that puts someone in the project's own channel: a refusal is thrown, so the role change does not report success with the person or agent missing from the channel; a channel that is gone is let pass. */
async function intoChannel(ctx: ProjectsCtx, cap: string, input: Record<string, unknown>): Promise<void> {
  if (!ctx.call) return;
  try {
    await ctx.call(cap, input);
  } catch (e) {
    if (codeOf(e) === "validation.not_found") {
      ctx.log.warn("projects: the project's channel is gone", { cap });
      return;
    }
    // an archived channel takes no one in until it is brought back (the project's roles still change; the project's channel is the one place they do not reach)
    const x = e as { error?: { details?: { reason?: string } }; details?: { reason?: string } };
    if ((x?.error?.details?.reason ?? x?.details?.reason) === "archived") {
      ctx.log.warn("projects: the project's channel is archived", { cap });
      return;
    }
    throw e;
  }
}
