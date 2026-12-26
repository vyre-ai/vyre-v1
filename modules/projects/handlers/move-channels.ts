// The move of the old channels (Ivan, 25 Dec 2026: projects replace channels). Every channel that belongs to nothing becomes the main chat of a project of its own, by the same call a person makes with
// projects.from_channel and as one of its own people, so nobody gets more than that person could give. When whoever answers for it is no longer in it, the next in line takes that over first (takeOver). A channel of a record stays with its record, and the empty first channel is left out.
// What a stop leaves half made is finished first. A channel that nobody in it may turn into a project stays a channel, is named in the log, and is tried again at the next big look.
import { rawDbOf } from "../../../host/src/ctx/db.ts";
import type { OldChannels } from "../../../host/src/seams/old-channels.ts";
import { UNIT_MS, loopYield } from "../../../lib/loop-budget.ts";
import { takeOver } from "./from-channel.ts";
import { codeOf, ensure, moveOf, projectByChannel } from "../projections.ts";
import type { ProjectsCtx } from "../projections.ts";

/** How often finishBegun saw the same one unfinished, with the same person. Kept on the database itself: ctx.db is a new handle at every run, so what is remembered on it is forgotten. */
const SEEN = new WeakMap<object, Map<string, number>>();
const SOON = 3;

/** The channels that were begun and are not finished. */
const begunIn = (ctx: ProjectsCtx): string[] =>
  (ctx.db.all("SELECT DISTINCT channelId FROM projects_from_channel WHERE done = 0") as Array<{ channelId: string }>)
    .map((r) => r.channelId)
    .filter((id) => moveOf(ctx.db, id)?.done === false);

/**
 * Between two big looks, only what was begun and not finished: whoever takes it over from somebody who is removed must not wait ten minutes. The first time it is seen somebody may be making it this moment, so it is left alone; then it gets three tries.
 */
export async function finishBegun(ctx: ProjectsCtx & { oldChannels?: OldChannels }): Promise<number> {
  ensure(ctx.db);
  const raw = rawDbOf(ctx.db) ?? ctx.db;
  const before = SEEN.get(raw) ?? new Map<string, number>();
  const now = new Map<string, number>();
  SEEN.set(raw, now);
  const due = new Set<string>();
  for (const channelId of begunIn(ctx)) {
    const name = `${channelId} ${moveOf(ctx.db, channelId)?.who ?? ""}`;
    const seen = before.get(name) ?? 0;
    now.set(name, seen + 1);
    if (seen >= 1 && seen <= SOON) due.add(channelId);
  }
  return due.size === 0 ? 0 : moveChannels(ctx, due);
}

export async function moveChannels(ctx: ProjectsCtx & { oldChannels?: OldChannels }, only?: ReadonlySet<string>): Promise<number> {
  const old = ctx.oldChannels;
  if (!old) return 0;
  ensure(ctx.db);
  const todo = old
    .list(begunIn(ctx))
    .filter((c) => !only || only.has(c.channelId))
    .map((c) => ({ ...c, move: moveOf(ctx.db, c.channelId) }))
    .filter((c) => (c.move ? !c.move.done : !projectByChannel(ctx.db, c.channelId)))
    .sort((a, b) => Number(!a.move) - Number(!b.move));
  let moved = 0;
  for (const c of todo) {
    await loopYield(UNIT_MS);
    const who = c.move?.who;
    const people = who && c.people.includes(who) ? [who, ...c.people.filter((p) => p !== who)] : c.people;
    let why = "nobody_in_it";
    let done = false;
    const refused = (): boolean => why === "nobody_in_it" || why.startsWith("permission.") || why === "validation.not_found";
    const attempt = async (person: string): Promise<void> => {
      try {
        await old.become(c.channelId, person);
        // an answer is not yet a project: only what is there counts
        done = projectByChannel(ctx.db, c.channelId) !== undefined;
        if (!done) why = "no_project";
      } catch (e) {
        why = codeOf(e);
      }
    };
    const heir = async (): Promise<void> => {
      try {
        const to = await takeOver(ctx, old, c.channelId);
        if (to) await attempt(to);
      } catch (e) {
        why = codeOf(e);
      }
    };
    // what somebody who is gone left half made is closed to everybody else, so it changes hands before anybody tries
    if (who && !c.people.includes(who)) await heir();
    for (const person of people) {
      // somebody else in it may be allowed to; anything but a refusal is a fault, and the next run tries it again
      if (done || !refused()) break;
      await attempt(person);
    }
    if (!done && refused() && !c.move) await heir();
    if (done) moved++;
    else ctx.log.warn("projects: a channel did not become a project", { channelId: c.channelId, error: why });
  }
  if (moved > 0) ctx.log.info("projects: channels became projects", { moved });
  return moved;
}
