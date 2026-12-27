// A project and its main chat are one place for the people in it. Whoever closes the chat, or takes somebody out of it, means the project too, so the project follows (guard, 25 Dec 2026).
// Only ever less access: opening the chat or letting somebody in never opens the project. Read as things stand now, because an event can be told late, or twice.
//   Somebody is taken out     they are off the project. Who leaves by themselves stays on it, and so does its Lead: a project is handed on, never left without one.
//   The chat is closed        a project that was a channel got its openness from the chat, and loses it with it. The chat of any other project is closed from the start, so it says nothing about the project.
import type { OldChannels } from "../../../host/src/seams/old-channels.ts";
import { call, ensure, moveOfRecord, projectByChannel, raise } from "../projections.ts";
import type { ProjectsCtx } from "../projections.ts";
import { EVERYONE } from "./channel-now.ts";
import { oneAtATime, removeIfMember, sourceTag } from "./project.ts";

export interface ChatEvent {
  name: string;
  payload: Record<string, unknown>;
  at: number;
}

export async function followChat(ctx: ProjectsCtx, event: ChatEvent): Promise<void> {
  const { channelId, personId, by, fields } = event.payload;
  if (typeof channelId !== "string") return;
  ensure(ctx.db);
  const p = projectByChannel(ctx.db, channelId);
  if (!p) return;
  const chat = (ctx as { oldChannels?: OldChannels }).oldChannels;
  if (!chat) raise(ctx, "internal.unavailable", "The channel cannot be read.");
  const now = () => chat.now(channelId);

  if (event.name === "channel.member_removed") {
    if (typeof personId !== "string" || personId === by) return;
    // back in the chat, or given a role again since: that is newer than this
    await removeIfMember(ctx, p, personId, (m) => m.role !== "lead" && m.since <= event.at && now()?.members.includes(personId) !== true, typeof by === "string" ? by : undefined);
    return;
  }
  if (!Array.isArray(fields) || !fields.includes("visibility") || !moveOfRecord(ctx.db, p.recordId)) return;
  // in the project's queue, behind the last step of the move, which gives the openness this takes back
  await oneAtATime(ctx, p.projectId, async () => {
    if (now()?.open === true) return;
    await call(ctx, "access.unshare", { resource: { type: "record", id: p.recordId }, subject: EVERYONE, source: sourceTag(p.projectId) });
  });
}
