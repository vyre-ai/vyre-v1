import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// projects module entry (lane L3). The host loads the generated stubs while host/modules.json says `status: 'stub'` and this file once it says `live` (ruling 25).
import type { Handler } from "../../host/src/invoke.ts";
import { handlers as table } from "./handlers/index.ts";
import { followChat } from "./handlers/follow-chat.ts";
import type { ChatEvent } from "./handlers/follow-chat.ts";
import { grantOnProject, leaderless } from "./handlers/project.ts";
import { backfill, onFolderUnfollowed, onProjectDeleted, onRecordEvent, sweepNeeded } from "./handlers/folders.ts";
import { finishBegun, moveChannels } from "./handlers/move-channels.ts";
import { takeOver } from "./handlers/from-channel.ts";
import { madeByNow, ownedThings } from "./handlers/owned-things.ts";
import type { OldChannels } from "../../host/src/seams/old-channels.ts";
import type { OwnedProject } from "../../host/src/seams/closed-projects.ts";
import { itemOf, offer } from "./handlers/attach.ts";
import { finishNewChats, newChats, onChatErased, seatRestored } from "./handlers/rechat.ts";
import { projectBy, projectRow, shownFields } from "./projections.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";

export const handlers: Record<string, Handler> = table as unknown as Record<string, Handler>;

export { planCascade, propose } from "./handlers/cascade.ts";
export { grantOnProject } from "./handlers/project.ts";

/** After `project.created` commits the project is a resource in access: its starting members get their grants on it (the folder and channel were granted while it was made). */
export const consumers = {
  "projects.initial_roles": {
    on: ["project.created"],
    async run(ctx: Ctx, event: { payload: Record<string, unknown> }): Promise<void> {
      const id = event.payload["projectId"];
      if (typeof id === "string") await grantOnProject(ctx as never, id);
    },
  },
  /** A project whose chat was erased for good gets a new, empty one for its people; one in the Trash gets it when it is brought back (handlers/rechat.ts). */
  "projects.new_chat": {
    on: ["channel.erased", "thread.erased", "record.restored"],
    async run(ctx: Ctx, event: { id?: string; name: string; payload: Record<string, unknown> }): Promise<void> {
      await onChatErased(ctx as never, event);
    },
  },
  /** An agent back from the Trash takes its seat in a project chat that was made while it lay there (handlers/rechat.ts). */
  "projects.agent_back": {
    on: ["agent.restored"],
    async run(ctx: Ctx, event: { payload: Record<string, unknown> }): Promise<void> {
      const agent = event.payload["agentId"];
      if (typeof agent === "string") await seatRestored(ctx as never, agent);
    },
  },
  /** Whoever closes the main chat of a project, or takes somebody out of it, means the project too (handlers/follow-chat.ts). */
  "projects.follow_chat": {
    on: ["channel.member_removed", "channel.updated"],
    async run(ctx: Ctx, event: ChatEvent): Promise<void> {
      await followChat(ctx as never, event);
    },
  },
  /** A new pull request, commit, record or email that a project's rule takes is linked to that project, with the rule's id (handlers/attach.ts). */
  "projects.auto_link": {
    on: ["pull_request.opened", "repo.pushed", "record.created", "mail.received"],
    async run(ctx: Ctx, event: { name: string; payload: Record<string, unknown> }): Promise<void> {
      const item = await itemOf(ctx as never, event);
      if (item) await offer(ctx as never, item);
    },
  },
  /**
   * A folder that could not follow its record is narrowed to the people added by the host's own service (the caller that was refused has no Manage, so it cannot narrow either), the original caller
   * is named in the log line, and the owner gets a task that says whether it was narrowed: the person who asked if it was a person, else the record's owner, else the Space's admins.
   */
  "projects.folder_unfollowed": {
    on: ["project.folder_unfollowed"],
    async run(ctx: Ctx, event: { id?: string; payload: Record<string, unknown> }): Promise<void> {
      await onFolderUnfollowed(ctx as never, event.payload, (event as { id?: string }).id);
    },
  },
  /** Every project record has its folder in Files > Projects: made with the record, renamed and brought back with it (handlers/folders.ts). */
  "projects.record_folder": {
    on: ["record.created", "record.updated", "record.restored"],
    async run(ctx: Ctx, event: { name: string; payload: Record<string, unknown>; actor?: string }): Promise<void> {
      await onRecordEvent(ctx as never, event);
    },
  },
  /** A project a person deleted takes its own folder to the Trash, without a second question. Apart from the one above, because only this one may (host/src/daemon/gate-nesting.ts). */
  "projects.deleted_folder": {
    on: ["record.deleted"],
    async run(ctx: Ctx, event: { name: string; payload: Record<string, unknown>; actor?: string }): Promise<void> {
      await onProjectDeleted(ctx as never, event);
    },
  },
};

/**
 * At boot the full sweep runs: project records with an empty folder field get one, and the folders' access is brought back in line with their records. Every ten minutes after that a cheap count
 * looks for work (sweepNeeded) and the full sweep runs only when there is some; the sweep works in 20 ms slices, so it never holds the event loop on a big Space.
 */
const SWEPT = new WeakSet<object>();
export const periodic = {
  "projects.folder_backfill": {
    everyMs: 10 * 60_000,
    immediate: true,
    async run(ctx: Ctx): Promise<void> {
      // first of all: what a stop left half made is finished before the sweep looks at records without a project
      await moveChannels(ctx as never);
      if (SWEPT.has(ctx.db as object) && !(await sweepNeeded(ctx as never))) return;
      SWEPT.add(ctx.db as object);
      await backfill(ctx as never);
    },
  },
  /** What was begun and not finished, looked at far more often: whoever takes a half-made project over from somebody who is removed waits for nothing else. */
  "projects.finish_begun": {
    everyMs: 20_000,
    async run(ctx: Ctx): Promise<void> {
      // first, because it never throws
      await finishNewChats(ctx as never);
      await finishBegun(ctx as never);
    },
  },
};

/** Host calls for the removal wizard (members.owned): the projects the person leads, and handing the lead to someone else through projects.members.set and .remove as the person doing the removal. */
const leads = (ctx: Ctx, person: string): { projectId: string }[] => {
  try {
    return ctx.db.all(`SELECT "projectId" FROM projects_member WHERE "principal" = ? AND "role" = 'lead'`, person) as {
      projectId: string;
    }[];
  } catch {
    return [];
  }
};
export const hostCalls = {
  /** The chats of a fresh start went: each project that had one of them gets its new one now. */
  "projects.new_chats": (ctx: Ctx, i: { ids: string[] }) => newChats(ctx as never, i),
  /** The projects only an agent leads that is gone: the host gives each back to whoever owns it (host/src/seams/lead-gone.ts). */
  "projects.leaderless": (ctx: Ctx) => leaderless(ctx as never),
  "projects.erase_agent": (ctx: EraseCtx, i: EraseIn): Footprint => {
    const named: NonNullable<Footprint["named"]> = tryAll(
      ctx.db,
      `SELECT p.projectId AS id, p.name AS name FROM projects_member m JOIN projects_project p ON p.projectId = m.projectId WHERE m.principal = ?`,
      i.agentId,
    ).map((r) => ({ kind: "project" as const, id: String(r["id"]), title: String(r["name"] ?? "") }));
    if (i.dry !== true) {
      tryRun(ctx.db, `DELETE FROM projects_member WHERE principal = ?`, i.agentId);
      tryRun(ctx.db, `DELETE FROM projects_seat_owed WHERE agentId = ?`, i.agentId);
    }
    return { named };
  },
  "projects.owned_by": async (ctx: Ctx, i: { person: string }) => {
    const p = leads(ctx, i.person);
    // the name as the one looking may read it; the host leaves out a project they can not open (host/src/seams/owned-names.ts)
    const named = async (projectId: string): Promise<string> => {
      const project = projectBy(ctx.db as never, projectId);
      if (!project) return projectId;
      try {
        return projectRow(ctx as never, project, await shownFields(ctx as never, project), []).title || projectId;
      } catch (e) {
        // it still counts: a project must not drop out of the list because its name could not be read
        ctx.log.warn("the name of a project somebody leads could not be read", {
          projectId,
          code: (e as { error?: { code?: string } } | null)?.error?.code ?? "internal.unexpected",
        });
        return projectId;
      }
    };
    return {
      projects: {
        count: p.length,
        sample: await Promise.all(
          p.slice(0, 5).map(async (x) => ({ type: "project", id: x.projectId, title: await named(x.projectId) })),
        ),
        ids: p.slice(0, 500).map((x) => x.projectId),
      },
    };
  },
  /** Every project with who is in it, and the channels this person was making a project of: the host finds the closed ones among them (host/src/seams/closed-projects.ts). */
  "projects.owned_things": (ctx: Ctx, i: { person: string }): { projects: OwnedProject[]; halfMade: string[] } => ownedThings(ctx as never, i.person),
  "projects.reassign_owned": async (
    ctx: Ctx,
    i: { person: string; kind: string; action: string; to?: string; /** only that they made this one */ projectId?: string; /** only the project this channel is becoming */ channelId?: string },
  ): Promise<number> => {
    if (i.channelId) {
      const old = (ctx as { oldChannels?: OldChannels }).oldChannels;
      return old && (await takeOver(ctx as never, old, i.channelId, i.person)) ? 1 : 0;
    }
    if (i.projectId) return i.to ? madeByNow(ctx as never, i.projectId, i.person, i.to) : 0;
    if (i.kind !== "projects" || i.action !== "reassign" || !i.to) return 0;
    let n = 0;
    for (const p of leads(ctx, i.person)) {
      await ctx.call("projects.members.set", {
        projectId: p.projectId,
        principal: i.to,
        role: "lead",
        idempotencyKey: `own-${i.person}-${p.projectId}`,
      });
      await ctx.call("projects.members.remove", { projectId: p.projectId, principal: i.person });
      n++;
    }
    return n;
  },
};
