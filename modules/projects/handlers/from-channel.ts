// projects.from_channel: a channel becomes the main chat of a new project, and the project is open to exactly the people the channel was open to.
//
// A project is several things in several modules (a record, a folder, the project itself), and the server can stop between any two of them. So the first thing written is a row that says this channel is
// becoming a project. Every step after it looks at what is there already, so asking again finishes the same project and never makes a second one. Until the record is closed it carries no name: a new
// record is open to the whole Space, and the name of a closed channel is not for everybody.
//   1 the row            2 the folder and the record, unnamed        3 the record is closed, the folder follows it
//   4 the project, with everybody of the channel but its guests on it, and its maker's own access                           5 its real name
//   6 after the call commits the host gives the others their access, to whoever is in the channel at that moment (channel-now.ts), puts the project away if the channel was, and marks the row done (grantOnProject)
import type { OldChannels } from "../../../host/src/seams/old-channels.ts";
import { oneAtATime } from "../../../lib/one-at-a-time.ts";
import {
  call,
  clearArchived,
  codeOf,
  emitP,
  ensure,
  followRecord,
  keyed,
  me,
  memberOf,
  moveOf,
  newId,
  projectByChannel,
  raise,
  remember,
  saveMember,
  saveMove,
  saveProject,
  writeRecord,
} from "../projections.ts";
import type { ChannelMove, In, Member, Project, ProjectsCtx } from "../projections.ts";
import { followName, isHere } from "./folders.ts";
import { applyRole, projectsRoot, requireProjectType } from "./project.ts";
import type { Made } from "./project.ts";

const CAP = "projects.from_channel";
/** The name while it is still open to everybody. */
const UNNAMED = "New project";
/** Every name under Projects is taken once, so the folder's ends in the key of the move. */
const folderName = (move: ChannelMove): string => `${UNNAMED} ${move.key.slice(-6)}`;

/** The same key on another channel asks for another project. */
const keyFor = (input: In): string | undefined =>
  input.idempotencyKey === undefined ? undefined : `${input.channelId} ${input.idempotencyKey}`;

interface Channel {
  mainThreadId?: string;
  name?: string;
  visibility?: string;
  recordId?: string;
  archived?: boolean;
  members?: Array<{ id: string }>;
  agents?: Array<{ agentId: string }>;
}

export async function fromChannel(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const again = keyed<Made>(ctx, keyFor(input), CAP);
  if (again) return again;
  // two presses at once make one project
  return oneAtATime(`from_channel:${ctx.space}:${input.channelId}`, () => become(ctx, input));
}

/**
 * Whoever answers for a channel is no longer in it, so nobody in it may make it a project, or finish the one that was begun: that is only for whoever holds what is half made. The next in line takes it
 * over, with everything made so far. `leaving`: whoever began it is being removed from the company, and it changes hands before they are out of the channel. Who may do what goes first and our own rows last: a stop in between is found again, and the same person gets it. Answers who, or nothing when there is nobody.
 */
export async function takeOver(ctx: ProjectsCtx, old: OldChannels, channelId: string, leaving?: string): Promise<string | undefined> {
  // in the queue of the call itself, so nothing is taken from under one that is running
  return oneAtATime(`from_channel:${ctx.space}:${channelId}`, async () => {
    const move = moveOf(ctx.db, channelId);
    if (move?.done || (leaving !== undefined && move?.who !== leaving)) return undefined;
    const to = await old.heir(channelId, move?.who, leaving !== undefined);
    if (!to) return undefined;
    const folderId = move && (move.folderId ?? old.folderNamed(folderName(move)));
    const recordId = move && (move.recordId ?? (folderId ? await recordOn(ctx, move.type, folderId) : undefined));
    const project = projectByChannel(ctx.db, channelId);
    const things = [
      ...(folderId ? [{ type: "folder", id: folderId }] : []),
      ...(recordId ? [{ type: "record", id: recordId }] : []),
      ...(project ? [{ type: "project", id: project.projectId }] : []),
    ];
    await old.handOver(channelId, things, to);
    if (project) ctx.db.run("UPDATE projects_project SET createdBy = ? WHERE projectId = ?", to, project.projectId);
    if (move) saveMove(ctx.db, { ...move, folderId, recordId, who: to });
    return to;
  });
}

/** The unnamed record made for this folder: the server can stop before it is written down. */
async function recordOn(ctx: ProjectsCtx, type: string, folderId: string): Promise<string | undefined> {
  const filter = { and: [{ field: "folder", op: "eq", value: folderId }, { field: "title", op: "eq", value: UNNAMED }] };
  return (await call<{ rows?: Array<{ id: string }> }>(ctx, "records.query", { type, filter, limit: 1 })).rows?.[0]?.id;
}

async function become(ctx: ProjectsCtx, input: In): Promise<Made> {
  const channelId = String(input.channelId);
  // the caller's own read: somebody outside a closed channel is refused here
  const { channel: ch } = await call<{ channel?: Channel }>(ctx, "channels.get", { channelId });
  if (!ch) raise(ctx, "validation.not_found", "That channel does not exist.");
  const have = projectByChannel(ctx.db, channelId);
  let move = moveOf(ctx.db, channelId);
  // begun before: the chat may be open again by now, and only the first row knows it was asleep
  const asleep = ch.archived === true || move?.asleep === true;
  if (have && (!move || move.done)) return madeOf(have, channelId);
  if (!have && ch.recordId)
    raise(ctx, "validation.bad_input", "That channel already belongs to a record.", { reason: "channel_has_record" });

  // what is half made is closed to whoever began it, so only they can finish it, or who takes it over once they are gone (takeOver, at the next look of the mover)
  if (move && move.who !== me(ctx))
    raise(ctx, "validation.precondition_failed", "This channel is already being made a project. Try again in a few minutes.", {
      reason: "already_started",
    });
  if (!move) {
    const type = input.type ?? "project";
    await requireProjectType(ctx, type);
    move = {
      key: newId("mov", ctx.now()),
      channelId,
      who: me(ctx),
      type,
      title: (input.title ?? ch.name ?? "").trim() || "Project",
      open: ch.visibility === "public",
      asleep,
      done: false,
    };
    saveMove(ctx.db, move);
  }

  const { folderId, recordId } = await closedRecord(ctx, move);
  const p: Project = have ?? {
    projectId: newId("prj", ctx.now()),
    recordId,
    type: move.type,
    channelId,
    folderId,
    threadId: ch.mainThreadId,
    source: "channel",
    createdBy: move.who,
    createdAt: ctx.now(),
  };
  if (!have) saveProject(ctx.db, p);
  // the chat of a project opens and closes with its project, so it wakes here; the host puts the project away when everybody has their access
  if (move.asleep) clearArchived(ctx.db, p.projectId);
  if (ch.archived) await reopenChat(ctx, channelId);
  for (const m of await peopleOf(ctx, move.who, ch)) if (!memberOf(ctx.db, p.projectId, m.principal)) saveMember(ctx.db, p.projectId, m);
  if (move.who.startsWith("usr_")) await applyRole(ctx, p, move.who, "lead", false, true);
  await writeRecord(ctx, p, { title: move.title, channel: channelId, folder: folderId });
  await followName(ctx, move.type, recordId);
  emitP(ctx, "project.created", p.projectId, { recordId, type: move.type, channelId, folderId, source: "channel" });
  const made = madeOf(p, channelId);
  remember(ctx, keyFor(input), CAP, made);
  return made;
}

const madeOf = (p: Project, channelId: string): Made => ({
  projectId: p.projectId,
  recordId: p.recordId,
  channelId,
  folderId: p.folderId ?? "",
});

/**
 * The folder and the record, made once, still without a name, and closed before this answers. The folder is always the project's own: one the channel only lay in may be other people's too, or lie in
 * a folder that is, and closing it would take it from them. It stays as it is.
 */
async function closedRecord(ctx: ProjectsCtx, move: ChannelMove): Promise<{ folderId: string; recordId: string }> {
  let folderId = move.folderId;
  if (!folderId) {
    const key = `prj-folder:${move.key}`;
    const made = await call<{ folder: { folderId: string } }>(
      ctx,
      "files.folder.create",
      { parentId: await projectsRoot(ctx), name: folderName(move), idempotencyKey: key },
      { idempotencyKey: key },
    );
    folderId = made.folder.folderId;
    saveMove(ctx.db, Object.assign(move, { folderId }));
  }
  let recordId = move.recordId;
  if (!recordId) {
    const lead = move.who.startsWith("usr_") ? { lead: move.who } : {};
    const made = await call<{ record?: { id?: string } }>(
      ctx,
      "records.create",
      // with its folder from the start: a project record without one gets one made for it (onRecordEvent)
      { type: move.type, fields: { title: UNNAMED, status: "planning", ...lead, stages: [], folder: folderId } },
      { idempotencyKey: `prj-rec:${move.key}` },
    );
    recordId = made.record?.id;
    if (!recordId) raise(ctx, "internal.unexpected", "The project record was not created.");
    saveMove(ctx.db, Object.assign(move, { recordId }));
  }
  try {
    await call(ctx, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "me" });
  } catch (e) {
    // a Personal Space has nobody to close it to
    if (codeOf(e) !== "permission.needs_team") throw e;
  }
  await followRecord(ctx, folderId, recordId);
  return { folderId, recordId };
}

/** A channel whose name was taken while it slept cannot come back: it stays readable, and the project is made all the same. */
async function reopenChat(ctx: ProjectsCtx, channelId: string): Promise<void> {
  try {
    await call(ctx, "channels.unarchive", { channelId });
  } catch (e) {
    if (codeOf(e) !== "validation.bad_input") throw e;
    ctx.log.warn("projects: the chat of a project that was put away stays closed", { channelId });
  }
}

/**
 * Everybody of the channel who is still in the Space. A guest was asked into one chat and stays in that chat only: the project, its folder and what is put there later is theirs once somebody adds them.
 */
async function peopleOf(ctx: ProjectsCtx, maker: string, ch: Channel): Promise<Member[]> {
  const out: Member[] = [];
  const ids = [...(ch.members ?? []).map((m) => m.id), ...(ch.agents ?? []).map((a) => a.agentId)];
  for (const id of new Set(ids)) {
    if (id === maker || !(await isHere(ctx, id))) continue;
    const kind = id.startsWith("agt_") ? "agent" : "person";
    if (kind === "person" && (await isGuest(ctx, id))) continue;
    out.push({ principal: id, kind, role: "member", since: ctx.now() });
  }
  return out;
}
async function isGuest(ctx: ProjectsCtx, id: string): Promise<boolean> {
  const got = await call<{ principal?: { roles?: string[] } }>(ctx, "access.principals.get", { principal: { kind: "person", id } });
  return (got.principal?.roles ?? []).includes("rol_guest");
}
