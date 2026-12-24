// A guest is in a channel because an invite, or somebody who added them (guest-in.ts), put them on its list and gave them access to it. Off the list, that access goes too (24 Dec 2026). What closes the channel is the list itself (may-read.ts
// mayEnterChannel), at once; this takes back what is left over, so nothing lies around that a later change could open again.
//   chat.guest_out          a guest was taken out, or left: the access their invite, or being added, gave on that channel is taken back
//   chat.guests_left_over   at start and daily: the same for everybody taken out before this was so, or whose invite finished only after they were out. The first time, the owner reads who could still open what
import { ensure, isMember, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { channelSource } from "./guest-in.ts";
import { isGuest } from "./may-read.ts";
import { nameOf } from "./notify.ts";
import { visibleText } from "../../../lib/visible-text.ts";

interface Grant {
  id: string;
  source?: string;
}
interface Out {
  channelId: string;
  name: string;
  mainThread: string;
  person: string;
  open: boolean;
}

/** What an invite, or being added, gave this person on this channel. Access somebody shared by hand carries neither label and is not touched. */
async function fromComingIn(ctx: ChatCtx, channelId: string, person: string): Promise<Grant[]> {
  const out: Grant[] = [];
  let cursor: string | undefined;
  do {
    const page = (await ctx.call!("access.grants.list", {
      resource: { type: "channel", id: channelId },
      subject: { kind: "person", id: person },
      limit: 200,
      ...(cursor === undefined ? {} : { cursor }),
    })) as { grants: Grant[]; next?: string };
    out.push(...page.grants.filter((g) => g.source?.startsWith("invite:") || g.source === channelSource(channelId)));
    cursor = page.next;
  } while (cursor !== undefined);
  return out;
}

/** Takes these back, unless the person is on the list again by now. */
async function takeBack(ctx: ChatCtx, mainThread: string, person: string, grants: readonly Grant[]): Promise<void> {
  for (const g of grants) {
    if (isMember(ctx.db, mainThread, person)) return;
    await ctx.call!("access.unshare", { grantId: g.id });
  }
}

export async function onGuestOut(ctx: ChatCtx, event: { payload: Record<string, unknown> }): Promise<void> {
  const person = String(event.payload["personId"] ?? "");
  const t = threadBy(ctx.db, String(event.payload["threadId"] ?? ""));
  // a thread under a channel is not the channel: leaving one takes nobody out of it
  if (!ctx.call || !t || t.channelId === undefined || t.parentThreadId !== undefined || !isGuest(ctx, person)) return;
  await takeBack(ctx, t.id, person, await fromComingIn(ctx, t.channelId, person));
}

const FLAG =
  'CREATE TABLE IF NOT EXISTS "chat_cleanup_done" ("name" TEXT PRIMARY KEY, "at" INTEGER NOT NULL, "closed" INTEGER NOT NULL)';
const NAME = "guests_left_over_v1";

/** Everybody who was on a channel's list once and is not now. */
const wereIn = (ctx: ChatCtx): Out[] =>
  (
    ctx.db.all(
      `SELECT DISTINCT c.id AS channelId, c.name AS name, c.mainThread AS mainThread, c.visibility AS visibility, m.principal AS person
         FROM chat_channel c JOIN chat_thread_member m ON m.thread = c.mainThread
        WHERE m.deleted_at IS NOT NULL AND m.principal LIKE 'usr_%'
          AND NOT EXISTS (SELECT 1 FROM chat_thread_member n WHERE n.thread = m.thread AND n.principal = m.principal AND n.deleted_at IS NULL)
        ORDER BY c.name, m.principal`,
    ) as Array<Omit<Out, "open"> & { visibility: string }>
  ).map(({ visibility, ...r }) => ({ ...r, open: visibility === "public" }));

/** The owner is told first and the access goes second: a stop in between tells them once (the key) and closes it at the next start. */
export async function closeLeftOver(ctx: ChatCtx): Promise<void> {
  ensure(ctx.db);
  ctx.db.run(FLAG);
  if (!ctx.call) return;
  const first = ctx.db.all('SELECT 1 AS x FROM "chat_cleanup_done" WHERE "name" = ?', NAME).length === 0;
  const found: Array<Out & { grants: Grant[] }> = [];
  for (const o of wereIn(ctx)) {
    if (!isGuest(ctx, o.person)) continue;
    const grants = await fromComingIn(ctx, o.channelId, o.person);
    if (grants.length > 0) found.push({ ...o, grants });
  }
  // an invite-only channel was closed to them all along: only what they could really open is worth a word
  const could = found.filter((f) => f.open);
  if (first && could.length > 0) await tellOwner(ctx, could);
  for (const f of found) await takeBack(ctx, f.mainThread, f.person, f.grants);
  if (first)
    ctx.db.run('INSERT OR IGNORE INTO "chat_cleanup_done" ("name", "at", "closed") VALUES (?, ?, ?)', NAME, ctx.now(), found.length);
}

const SHOWN = 20;
async function tellOwner(ctx: ChatCtx, could: readonly Out[]): Promise<void> {
  const owner = ((await ctx.call!("spaces.get", {})) as { space?: { owner?: string } }).space?.owner;
  if (!owner) throw new Error("the Space's owner could not be read");
  const lines: string[] = [];
  for (const c of could.slice(0, SHOWN)) lines.push(`${visibleText(await nameOf(ctx, c.person), 80)} in #${visibleText(c.name, 80)}`);
  if (could.length > SHOWN) lines.push(`and ${could.length - SHOWN} more`);
  await ctx.call!("tasks.create", {
    kind: "work",
    title: could.length === 1 ? "A guest you removed could still read a channel" : "Guests you removed could still read channels",
    summary: ["They were taken out, or left, but could still read and maybe write there. This is closed now.", ...lines].join("\n"),
    notes: { "person.only": "1" },
    assigned: { kind: "person", id: owner },
    idempotencyKey: "guests-left-over",
  });
}
