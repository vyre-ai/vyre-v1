// A card in a message names a thing; whether the reader may open it is answered when the message is served, so the first draw is already right (owner, 4 Nov: never send anyone to a place they
// cannot open, and never let a link flip after it draws). The level comes from access.reach for the reader, one call for every card on the page, and rides in the card's data as `reach`:
// "none", "view", "use", "edit" or "manage". Nothing about the thing is told with it: a card that is "none" is sent without the thing's name. A call that cannot be made leaves the card as it was, and the app asks for itself.
// A chat is judged by its own rule too: access answers by role and does not know who sits in it, so a chat the reader may not enter is "none" whatever access says.
import { threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { markHidden } from "./hidden-mark.ts";
import { canSpeak } from "./may-read.ts";

const RESOURCE_OF: Readonly<Record<string, string>> = {
  thread: "thread",
  chat: "thread",
  channel: "channel",
  file: "file",
  doc: "file",
  document: "file",
  folder: "folder",
  record: "record",
  contact: "record",
  task: "task",
  run: "run",
  automation: "automation",
  project: "project",
  agent: "agent",
  computer: "computer",
  vault_item: "vault_item",
};

interface Block {
  type?: string;
  data?: unknown;
  [k: string]: unknown;
}

/** What stands where the name was. The screen words its own stand-in; a card with no title is not drawn at all. */
const SHUT_TITLE = "Not open to you";

/**
 * The thing's own name on a card the reader may not open, or nothing to take out. A card with words under it, and a "Shared" line, carry what a person put into this chat on purpose, so they
 * keep theirs.
 */
function shutName(d: { lead?: unknown; title?: unknown; body?: unknown }): string | undefined {
  if (d.lead === "Shared" || d.body !== undefined) return undefined;
  if (d.lead === CHANNEL_LINE.lead && d.title === CHANNEL_LINE.title) return undefined;
  return typeof d.title === "string" && d.title !== "" ? d.title : undefined;
}

/** Is this a chat we know, which the reader may not enter? */
function shutChat(ctx: ChatCtx, type: string, id: string): boolean {
  if (type !== "thread") return false;
  const thread = threadBy(ctx.db, id);
  return thread !== null && !canSpeak(ctx, thread);
}

/** What the line left in a chat that was made into a channel says, as it is kept (continue.ts writes it). Only that card is given the channel's name; a shared message keeps its own words. */
export const CHANNEL_LINE = { lead: "Carries on in", title: "a channel" } as const;

/** The name of a channel's chat as it is now, for a card whose reader may go in. The kept card does not hold it, so nobody else is ever sent it. */
function channelName(ctx: ChatCtx, type: string, id: string, level: string): string | undefined {
  if (type !== "thread" || level === "none") return undefined;
  const thread = threadBy(ctx.db, id);
  return thread?.kind === "channel" ? thread.title : undefined;
}

/**
 * The line a share leaves keeps the label the sharer's app sent for the place it went ("#deals", a chat's name). A reader who may not enter there is not sent it, whenever the line was
 * written. A person's id is no name and stays.
 */
export function hideShutNames<M extends { blocks?: unknown }>(ctx: ChatCtx, messages: readonly M[]): M[] {
  return messages.map((m) => {
    if (!Array.isArray(m.blocks)) return m;
    const blocks = (m.blocks as Block[]).map((b) => {
      const d = b.data as { to?: unknown; target?: { type?: unknown; id?: unknown } } | undefined;
      if (b.type !== "link_card" || typeof d?.to !== "string" || d.to.startsWith("usr_")) return b;
      if (d.target?.type !== "thread" || typeof d.target.id !== "string") return b;
      const thread = threadBy(ctx.db, d.target.id);
      if (thread !== null && canSpeak(ctx, thread)) return b;
      return { ...b, data: { ...d, to: thread?.channelId !== undefined ? CHANNEL_LINE.title : "another chat" } };
    });
    return { ...m, blocks };
  });
}

/** Copies of the messages with the reader's level attached to each link card that names a thing. The stored blocks are never touched. */
export async function attachReach<M extends { blocks?: unknown }>(ctx: ChatCtx, stored: readonly M[]): Promise<M[]> {
  // judged here by the chat's own rule, so it holds also when access cannot be asked
  const messages = await markHidden(ctx, hideShutNames(ctx, stored));
  const want = new Map<string, { type: string; id: string }>();
  for (const m of messages) {
    for (const b of (Array.isArray(m.blocks) ? m.blocks : []) as Block[]) {
      const target =
        b.type === "link_card"
          ? (b.data as { target?: { type?: unknown; id?: unknown } } | undefined)?.target
          : undefined;
      const type = typeof target?.type === "string" ? RESOURCE_OF[target.type] : undefined;
      if (type !== undefined && typeof target?.id === "string")
        want.set(`${type}:${target.id}`, { type, id: target.id });
    }
  }
  if (want.size === 0 || !ctx.call) return messages;
  const levels = new Map<string, string>();
  try {
    // access.reach takes 200 at a time, and a long read back names more than that
    const all = [...want.values()];
    for (let at = 0; at < all.length; at += 200) {
      const out = (await ctx.call("access.reach", { items: all.slice(at, at + 200) })) as {
        items?: Array<{ type: string; id: string; level: string }>;
      };
      for (const r of out.items ?? []) levels.set(`${r.type}:${r.id}`, shutChat(ctx, r.type, r.id) ? "none" : r.level);
    }
  } catch {
    return messages;
  }
  return messages.map((m) => {
    if (!Array.isArray(m.blocks)) return m;
    // the message's own plain line says the name too ("Task created: ..."), so it goes down to the card's first word
    let line: string | undefined;
    const said = m as { kind?: unknown; body?: unknown };
    const blocks = (m.blocks as Block[]).map((b) => {
      const d = b.data as { target?: { type?: unknown; id?: unknown } } | undefined;
      const type =
        b.type === "link_card" && typeof d?.target?.type === "string" ? RESOURCE_OF[d.target.type] : undefined;
      const level =
        type !== undefined && typeof d?.target?.id === "string" ? levels.get(`${type}:${d.target.id}`) : undefined;
      if (level === undefined) return b;
      const kept = d as { lead?: unknown; title?: unknown; body?: unknown };
      const name = level === "none" ? shutName(kept) : undefined;
      if (name !== undefined && said.kind === "system" && typeof said.body === "string" && said.body.includes(name))
        line = String(kept.lead ?? "");
      const unnamed = kept.lead === CHANNEL_LINE.lead && kept.title === CHANNEL_LINE.title;
      const title =
        name !== undefined ? SHUT_TITLE : unnamed ? channelName(ctx, type!, d!.target!.id as string, level) : undefined;
      return { ...b, data: { ...(d as object), ...(title !== undefined ? { title } : {}), reach: level } };
    });
    return { ...m, blocks, ...(line !== undefined ? { body: line } : {}) };
  });
}
