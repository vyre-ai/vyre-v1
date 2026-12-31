// "Hide confidential info from AI" in one chat. The Space switch covers every chat; a person in a chat may turn it off there, unless the owner locked it on,
// and may turn it back on. An agent never may. A chat with no row here hides whenever the Space does.
//   chat_thread_hiding   (thread, off, at, principal)   off 1: this chat does not hide; off 0: turned back on at that time
import { HIDE_SETTING } from "../../../lib/hide-said.ts";
import { raise } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { load } from "./load.ts";
import { isGuest } from "./may-read.ts";

const TABLE = 'CREATE TABLE IF NOT EXISTS "chat_thread_hiding" ("thread" TEXT NOT NULL PRIMARY KEY, "off" INTEGER NOT NULL, "at" INTEGER NOT NULL, "principal" TEXT NOT NULL)';
const ready = new WeakSet<object>();
function ensureTable(ctx: Pick<ChatCtx, "db">): void {
  if (ready.has(ctx.db)) return;
  ctx.db.run(TABLE);
  ready.add(ctx.db);
}

/** What this chat was last set to, or nothing when nobody ever changed it. */
export function chatChoice(ctx: Pick<ChatCtx, "db">, threadId: string): { off: boolean; at: number; by: string } | undefined {
  ensureTable(ctx);
  const r = (ctx.db.all('SELECT "off", "at", "principal" FROM chat_thread_hiding WHERE "thread" = ?', threadId) as Record<string, unknown>[])[0];
  return r ? { off: Number(r["off"]) === 1, at: Number(r["at"]), by: String(r["principal"]) } : undefined;
}

// The switch is the Space's, not the caller's: a guest may not read settings, and must still be told the truth about their own words. The host hands this a read of
// that one setting as the program itself (the daemon's setSpaceHiding seam). A module under test without one asks as the caller.
let readSwitch: (() => Promise<unknown>) | null = null;
export function setSpaceHiding(read: (() => Promise<unknown>) | null): void {
  readSwitch = read;
}
export const readHideSetting = (ctx: ChatCtx): Promise<unknown> | undefined => (readSwitch ? readSwitch() : ctx.call?.("settings.get", { key: HIDE_SETTING }));

/** The Space switch as it stands. One that cannot be read counts as on and locked: nothing is shown to a model on a guess. */
export async function spaceHiding(ctx: ChatCtx): Promise<{ on: boolean; locked: boolean; changedAt: number }> {
  try {
    const got = (await readHideSetting(ctx)) as { row?: { value?: unknown; floor?: unknown; changedAt?: unknown } } | undefined;
    const row = got?.row;
    if (!row) return { on: true, locked: true, changedAt: 0 };
    const locked = row.floor === true;
    return { on: locked || row.value !== false, locked, changedAt: typeof row.changedAt === "number" ? row.changedAt : 0 };
  } catch {
    return { on: true, locked: true, changedAt: 0 };
  }
}

export interface Hiding {
  /** Passwords are hidden from the AI in this chat now. */
  hides: boolean;
  /** The Space switch is on. */
  space: boolean;
  /** The owner locked it on: no chat can turn it off. */
  locked: boolean;
  /** The caller may change it for this chat. */
  mayTurn: boolean;
}

/** A guest of the Space, or somebody whose role on the chat's project is Guest. Neither changes what the AI is given. A role that cannot be read counts as Guest. */
async function guestHere(ctx: ChatCtx, threadId: string): Promise<boolean> {
  if (isGuest(ctx, ctx.principal.id)) return true;
  const projectId = load(ctx, threadId).projectId;
  if (projectId === undefined) return false;
  try {
    const out = (await ctx.call?.("projects.members.list", { projectId })) as { members?: Array<{ principal?: string; kind?: string; role?: string }> } | undefined;
    if (!out?.members) return true;
    const guests = out.members.filter((m) => m.role === "guest");
    if (guests.some((m) => m.principal === ctx.principal.id)) return true;
    // a Guest through a group is a Guest too; a group that cannot be read throws, and that counts as Guest
    for (const g of guests.filter((m) => m.kind === "group")) {
      const got = (await ctx.call?.("access.groups.get", { groupId: g.principal })) as { group?: { members?: Array<{ id?: string }> } } | undefined;
      if (!got?.group?.members || got.group.members.some((m) => m.id === ctx.principal.id)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function hidingOf(ctx: ChatCtx, threadId: string): Promise<Hiding> {
  const space = await spaceHiding(ctx);
  const off = chatChoice(ctx, threadId)?.off === true && !space.locked;
  const mayTurn = space.on && !space.locked && ctx.principal.kind === "person" && ctx.actingFor === undefined && !(await guestHere(ctx, threadId));
  return { hides: space.on && !off, space: space.on, locked: space.locked, mayTurn };
}

async function hiding(ctx: ChatCtx, input: { threadId: string }): Promise<Hiding> {
  return hidingOf(ctx, load(ctx, input.threadId).id);
}

async function hidingSet(ctx: ChatCtx, input: { threadId: string; off: boolean }): Promise<Hiding> {
  const t = load(ctx, input.threadId);
  // only a person, for themselves: an agent working for somebody must never open this door
  if (ctx.principal.kind !== "person" || ctx.actingFor !== undefined) raise(ctx, "permission.role_lacks_permission", "Only a person can change what is hidden from the AI.");
  if (await guestHere(ctx, t.id)) raise(ctx, "permission.role_lacks_permission", "A guest cannot change what is hidden from the AI.");
  const space = await spaceHiding(ctx);
  if (input.off && space.locked) raise(ctx, "permission.role_lacks_permission", "Hiding is locked on for everyone in this Space.");
  if ((chatChoice(ctx, t.id)?.off === true) !== input.off) {
    ctx.db.run('INSERT OR REPLACE INTO chat_thread_hiding ("thread", "off", "at", "principal") VALUES (?, ?, ?, ?)', t.id, input.off ? 1 : 0, ctx.now(), ctx.principal.id);
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["hiding"] });
  }
  return hidingOf(ctx, t.id);
}

/** Thread rows of chats that were turned off while the Space hides say so, so everyone who reads one is told. The Space switch is asked once, and only when some chat is off. */
export async function markHidingOff(ctx: ChatCtx, rows: readonly object[]): Promise<void> {
  const off = (rows as Array<{ threadId?: unknown; hidingOff?: true }>).filter((r) => typeof r.threadId === "string" && chatChoice(ctx, r.threadId)?.off === true);
  if (!off.length) return;
  const space = await spaceHiding(ctx);
  if (space.on && !space.locked) for (const r of off) r.hidingOff = true;
}

export const hidingHandlers = { "threads.hiding": hiding, "threads.hiding_set": hidingSet };
