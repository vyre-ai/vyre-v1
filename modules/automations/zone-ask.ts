// A person says where they are for the first time. An automation of theirs may still run on UTC because nobody chose it: they are asked once whether it moves to their clock. Nothing moves by itself.
import { validZone } from "../../lib/zones.ts";
import { nameTold } from "./name-told.ts";
import { allAutomations, emitAuto, findAutomation, findDraft, carryChecked, saveVersion, touch, writeDraft } from "./projections.ts";
import type { AutoCtx, Definition } from "./projections.ts";
import { nextOccurrences } from "./schedule/cron.ts";
import { definitionHash } from "../../lib/grants.ts";

/** The one time of day a schedule runs at, as "08:00". Undefined for one that runs every hour or at several times: the zone hardly moves those, so they are left alone. */
function timeOfDay(cron: string): string | undefined {
  const [minute, hour] = cron.trim().split(/\s+/);
  if (!/^\d{1,2}$/.test(minute ?? "") || !/^\d{1,2}$/.test(hour ?? "")) return undefined;
  return `${hour!.padStart(2, "0")}:${minute!.padStart(2, "0")}`;
}

const clockIn = (at: number, zone: string): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

type Trigger = Definition["triggers"][number];

/** The cron of a trigger that runs on UTC at one time of day: the ones that are asked about, and the only ones Move touches. */
function onUtc(t: Trigger): string | undefined {
  const cron = t.key === "schedule" && t.config?.["timezone"] === "UTC" ? t.config["cron"] : undefined;
  return typeof cron === "string" && timeOfDay(cron) !== undefined ? cron : undefined;
}

const utcCrons = (def: Definition): string[] => def.triggers.flatMap((t) => onUtc(t) ?? []);

const HALF_YEAR = 182 * 24 * 3600_000;

/** What the person reads. A zone that shows UTC today may not in half a year (London): that is said, not skipped. Null: their clock is UTC all year. */
function question(crons: readonly string[], zone: string, now: number, name: string): string | null {
  const times: { utc: string; today: string; later: string }[] = [];
  for (const cron of crons) {
    const found = nextOccurrences(cron, "UTC", now, 1);
    const next = "error" in found ? undefined : found.times[0];
    if (next !== undefined) times.push({ utc: timeOfDay(cron)!, today: clockIn(next, zone), later: clockIn(next + HALF_YEAR, zone) });
  }
  const list = (of: (x: (typeof times)[number]) => string) => times.map(of).join(" and ");
  const utc = list((x) => x.utc);
  if (times.some((x) => x.today !== x.utc))
    return `"${name}" runs at ${utc} UTC, that is ${list((x) => x.today)} for you. Move it to ${utc} your time?`;
  if (times.some((x) => x.later !== x.utc))
    return `"${name}" runs at ${utc} UTC. When your clocks change, that is ${list((x) => x.later)} for you. Move it to ${utc} your time all year?`;
  return null;
}

/** `before` is what the person had until now: nothing, or the UTC that stands for nothing. */
export async function askAboutUtc(ctx: AutoCtx, p: Record<string, unknown>): Promise<void> {
  const { key, scope, person, before, after } = p;
  if (key !== "profile.timezone" || scope !== "person" || typeof person !== "string" || !ctx.call) return;
  if (typeof after !== "string" || !validZone(after)) return;
  // a question still open moves to the zone they are in when they press, not the one they were in when asked
  ctx.db.run("UPDATE automations_zone_ask SET zone = ? WHERE person = ?", after, person);
  if ((before !== undefined && before !== "" && before !== "UTC") || after === "UTC") return;
  for (const a of allAutomations(ctx.db, "owner_id = ? AND status = ?", person, "on")) {
    if (ctx.db.all("SELECT 1 FROM automations_zone_ask WHERE automation_id = ?", a.id).length > 0) continue;
    const crons = utcCrons(a.definition);
    const title = crons.length === 0 ? null : question(crons, after, ctx.now(), await nameTold(ctx, a, undefined, [person]));
    if (title === null) continue;
    const made = (await ctx.call("tasks.create", {
      kind: "approve",
      title: title.slice(0, 300),
      assigned: { kind: "person", id: person },
      actions: [
        { key: "approve", label: "Move" },
        { key: "reject", label: "Keep" },
      ],
      idempotencyKey: `automations-zone:${a.id}`,
    })) as { task?: { id?: string } } | null;
    if (made?.task?.id)
      ctx.db.run(
        "INSERT OR IGNORE INTO automations_zone_ask (crons, task_id, automation_id, person, zone) VALUES (?, ?, ?, ?, ?)",
        crons.join("\n"),
        made.task.id,
        a.id,
        person,
        after,
      );
  }
}

type Ask = { task_id: string; automation_id: string; person: string; zone: string; crons: string };

/** The automation changed: a question that no longer says what it runs at is taken back. */
export async function withdrawStaleAsk(ctx: AutoCtx, p: Record<string, unknown>): Promise<void> {
  const id = p["automationId"];
  if (typeof id !== "string") return;
  const ask = ctx.db.all("SELECT * FROM automations_zone_ask WHERE automation_id = ?", id)[0] as Ask | undefined;
  const a = ask && findAutomation(ctx.db, id);
  if (!ask || ask.crons === "" || (a && utcCrons(a.definition).join("\n") === ask.crons)) return;
  ctx.db.run("DELETE FROM automations_zone_ask WHERE automation_id = ?", id);
  await ctx.call?.("tasks.transition", { taskId: ask.task_id, to: "canceled" });
}

/** A card closed without Move is answered. The row stays, so it is not asked twice; its empty schedule says nothing is open. */
export function keepTheirAnswer(ctx: AutoCtx, p: Record<string, unknown>): void {
  if (p["to"] === "canceled") ctx.db.run("UPDATE automations_zone_ask SET crons = '' WHERE task_id = ?", p["taskId"]);
}

function moved(def: Definition, zone: string): Definition {
  return { ...def, triggers: def.triggers.map((t) => (onUtc(t) === undefined ? t : { ...t, config: { ...t.config, timezone: zone } })) };
}

/** Move was pressed. Only the zone of the schedules the question named changes, so it runs with the same rights for the same person, and keeps the approvals it had. */
export async function moveToTheirClock(ctx: AutoCtx, p: Record<string, unknown>): Promise<void> {
  const by = p["movedBy"] as { kind?: unknown; id?: unknown } | undefined;
  const ask = ctx.db.all("SELECT * FROM automations_zone_ask WHERE task_id = ?", p["taskId"])[0] as Ask | undefined;
  if (!ask || by?.kind !== "person" || by.id !== ask.person) return;
  const a = findAutomation(ctx.db, ask.automation_id);
  // changed since it was asked: what the person read is not what would move
  if (!a || a.ownerId !== ask.person || utcCrons(a.definition).join("\n") !== ask.crons) return;
  // answered: the update below must not take the card back
  ctx.db.run("DELETE FROM automations_zone_ask WHERE task_id = ?", ask.task_id);
  const as: AutoCtx = { ...ctx, principal: { kind: "person", id: ask.person } };
  const draft = findDraft(ctx.db, a.id);
  const fromHash = await definitionHash(a.definition);
  a.definition = moved(a.definition, ask.zone);
  a.version += 1;
  touch(as, a);
  saveVersion(as, a, "Moved to your time zone");
  carryChecked(ctx.db, a.id, a.version - 1, a.id, a.version);
  // an edit somebody has not made live yet stays theirs, on the new zone
  if (draft && draft.baseVersion === a.version - 1) writeDraft(ctx.db, a.id, { ...draft, definition: moved(draft.definition, ask.zone), baseVersion: a.version });
  await ctx.call?.("gate.grants.set", { automationId: a.id, fromHash, defHash: await definitionHash(a.definition), press: "carry", steps: [] });
  emitAuto(as, "automation.updated", a.id, { version: a.version, fields: ["definition"] });
}
