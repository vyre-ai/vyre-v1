// The new owner hears once, in Needs you, which automations they got and which wait for them. The task follows the automations: a line goes when its automation is on or deleted, and the task is done with the last one.
import { findAutomation } from "./projections.ts";
import type { AutoCtx, Automation } from "./projections.ts";
import { nameTold } from "./name-told.ts";
import { nextTimes } from "./overview.ts";

interface Row {
  automation_id: string;
  person: string;
  owner: string;
  off: number;
  at: number;
}
interface Told {
  task_id: string;
  said: string;
}

const DAY = 86_400_000;

export function noteHandedOn(ctx: AutoCtx, a: Automation, person: string, owner: string, off: boolean): void {
  ctx.db.run(
    `INSERT OR REPLACE INTO automations_handed_on (automation_id, person, owner, off, at) VALUES (?, ?, ?, ?, ?)`,
    a.id,
    person,
    owner,
    off ? 1 : 0,
    ctx.now(),
  );
}

async function nameOf(ctx: AutoCtx, id: string): Promise<string> {
  const got = (await ctx.call!("access.principals.get", { principal: { kind: "person", id } })) as { principal?: { name?: string } } | null;
  return got?.principal?.name ?? "Someone";
}

type Named = Pick<Automation, "id" | "name">;
function words(who: string, off: Named[], on: Named[]): { title: string; summary: string } {
  const n = off.length + on.length;
  const what = n === 1 ? `${[...off, ...on][0]!.name} is` : `${n} automations are`;
  const wait = off.length === 0 ? "" : n === 1 ? " Look it over, then turn it on." : off.length === 1 ? " One is off until you turn it on." : ` ${off.length} are off until you turn them on.`;
  const part = (head: string, list: Named[]): string[] => (list.length === 0 ? [] : [head, ...list.map((a) => `- ${a.name}`)]);
  return {
    title: `${who} left, so ${what} yours now.${wait}`.slice(0, 300),
    summary: [
      ...part("Off, because these would work with your access:", off),
      ...part("Still on, because these only use their own access:", on),
    ].join("\n"),
  };
}

async function tellOne(ctx: AutoCtx, person: string, owner: string, rows: Row[]): Promise<void> {
  const told = ctx.db.all(`SELECT task_id, said FROM automations_handed_task WHERE person = ? AND owner = ?`, person, owner)[0] as Told | undefined;
  const drop = (id: string) => ctx.db.run(`DELETE FROM automations_handed_on WHERE automation_id = ?`, id);
  const off: Automation[] = [];
  const on: Automation[] = [];
  for (const r of rows) {
    const a = findAutomation(ctx.db, r.automation_id);
    // on again, deleted, or handed to somebody else: nothing here waits for this person any more
    if (!a || a.ownerId !== owner || (r.off === 1 && a.status === "on")) drop(r.automation_id);
    else (r.off === 1 ? off : on).push(a);
  }
  if (off.length === 0 && told) {
    const got = (await ctx.call!("tasks.get", { taskId: told.task_id })) as { task?: { state?: string } } | null;
    const state = got?.task?.state;
    if (state !== undefined && state !== "done" && state !== "canceled")
      await ctx.call!("tasks.transition", { taskId: told.task_id, to: "done" });
  }
  if (off.length === 0 && (told || on.length === 0)) {
    for (const a of on) drop(a.id);
    ctx.db.run(`DELETE FROM automations_handed_task WHERE person = ? AND owner = ?`, person, owner);
    return;
  }
  // the one that would have run first is on top; what has no time in the next day comes after, by name
  const at = ctx.now();
  const next = new Map(off.map((a) => [a.id, nextTimes(a.definition, at)[0] ?? at + 2 * DAY]));
  off.sort((x, y) => next.get(x.id)! - next.get(y.id)! || x.name.localeCompare(y.name));
  on.sort((x, y) => x.name.localeCompare(y.name));
  const namesIn = (list: Automation[]): Promise<Named[]> => Promise.all(list.map(async (a) => ({ id: a.id, name: await nameTold(ctx, a, undefined, [owner]) })));
  const [offNames, onNames] = [await namesIn(off), await namesIn(on)];
  const say = words(await nameOf(ctx, person), offNames, onNames);
  const said = JSON.stringify([offNames.map((a) => [a.id, a.name]).sort(), onNames.map((a) => [a.id, a.name]).sort()]);
  if (told) {
    if (told.said === said) return;
    await ctx.call!("tasks.update", { taskId: told.task_id, ...say });
    ctx.db.run(`UPDATE automations_handed_task SET said = ? WHERE person = ? AND owner = ?`, said, person, owner);
    return;
  }
  const first = Math.min(...rows.map((r) => r.at));
  const made = (await ctx.call!("tasks.create", {
    kind: "work",
    ...say,
    assigned: { kind: "person", id: owner },
    due: ctx.now(),
    idempotencyKey: `automations-left:${person}:${owner}:${first}`,
  })) as { task?: { id?: string } } | null;
  if (!made?.task?.id) return;
  // nothing waits: they are told, and that is all
  if (off.length === 0) for (const a of on) drop(a.id);
  else ctx.db.run(`INSERT OR REPLACE INTO automations_handed_task (person, owner, task_id, said) VALUES (?, ?, ?, ?)`, person, owner, made.task.id, said);
}

/** Makes, changes or finishes the tasks so they say what is true now. Safe to repeat. One that fails is logged and tried again by the job. */
export async function tellNewOwners(ctx: AutoCtx): Promise<void> {
  if (!ctx.call) return;
  const groups = new Map<string, Row[]>();
  for (const r of ctx.db.all(`SELECT automation_id, person, owner, off, at FROM automations_handed_on`) as Row[])
    groups.set(`${r.person} ${r.owner}`, [...(groups.get(`${r.person} ${r.owner}`) ?? []), r]);
  // a task whose automations all went on to somebody else (its owner left too) has nothing left in it: it finishes
  for (const t of ctx.db.all(`SELECT person, owner FROM automations_handed_task`) as Pick<Row, "person" | "owner">[])
    if (!groups.has(`${t.person} ${t.owner}`)) groups.set(`${t.person} ${t.owner}`, []);
  for (const [key, rows] of groups) {
    const [person, owner] = key.split(" ") as [string, string];
    try {
      await tellOne(ctx, person, owner, rows);
    } catch (e) {
      ctx.log?.warn("automations: the new owner could not be told what they got", {
        owner,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      });
    }
  }
}
