// An agent asks again before the person answered (thread s16hm9mt): the request that waits takes the new words, so the person finds one request and not a pile, and never allows old words over newer ones.
// Only what is listed here, and only when nothing but the words differs. A yes counts for the words the person read: the card counts how often it was drawn (tasks/shown.ts), and the release takes the request by its hash (approve.ts).
import { oneAtATime } from "../../../lib/one-at-a-time.ts";
import { isSetAside } from "../../../lib/set-aside.ts";
import { clockWords } from "../later.ts";
import { cut, findHold, holdsWhere, reviseHoldInput } from "../projections.ts";
import type { GateCtx, Hold } from "../projections.ts";
import { zoneOf } from "./zone-of.ts";

const field = (input: unknown, key: string): unknown => (input as Record<string, unknown> | null)?.[key];
/** The calls whose repeat changes the waiting one, and what says they are about the same thing. */
const ABOUT: Readonly<Record<string, (input: unknown) => unknown>> = {
  "goals.report": (input) => field(input, "goalId"),
  // one message to the same people under the same subject, with everything else the same: only its words changed
  "mail.send": (input) => {
    const { body: _body, text: _text, html: _html, idempotencyKey: _once, ...rest } = (input ?? {}) as Record<string, unknown>;
    return JSON.stringify(rest);
  },
};

const wordsOf = (input: unknown): string =>
  cut(["summary", "done", "next", "body", "text"].flatMap((k) => field(input, k) ?? []).map(String).join("\n"), 20_000);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const stricter = (h: Hold): number => ["personOnly", "closedWords"].filter((k) => field(h.rule, k) === true).length;

/** The card for these new words: one that already says exactly this, else the first that waits and is not set aside. A set aside one never takes new words, or nobody would see them. */
async function cardFor(ctx: GateCtx, next: Hold, all: Hold[]): Promise<Hold | undefined> {
  const exact = all.find((h) => h.payloadHash === next.payloadHash);
  if (exact) return exact;
  for (const h of all) {
    // a card that cannot be read counts as set aside: the new words then ask on their own, where they are seen
    const task = (await ctx.call?.("tasks.get", { taskId: h.taskId }).catch(() => null)) as { task?: { snoozedUntil?: number } } | null | undefined;
    if (task?.task && !isSetAside(task.task.snoozedUntil)) return h;
  }
  return undefined;
}

/** The waiting request that differs from this one in its words alone. One with a stricter question than the new one keeps it, so it is not taken. */
function waitingFor(ctx: GateCtx, next: Hold, about: unknown, aboutOf: (input: unknown) => unknown): Hold[] {
  return holdsWhere(ctx.db, "state = 'held' AND sending_at IS NULL AND task_id <> '' AND cap_name = ? AND principal_id = ?", next.capName, next.principal.id).filter(
    (h) =>
      aboutOf(h.input) === about &&
      h.askedBy === undefined &&
      h.step === undefined &&
      h.act === next.act &&
      h.capVersion === next.capVersion &&
      h.actingFor === next.actingFor &&
      h.threadId === next.threadId &&
      h.runId === next.runId &&
      h.summary === next.summary &&
      same([h.approver.kind, h.approver.id], [next.approver.kind, next.approver.id]) &&
      stricter(h) <= stricter(next),
  );
}

type Draw = (holdId: string, changed: string) => Promise<unknown[]>;

/** The new words and the rule they are asked under, in one go. False: a yes came first. */
function put(ctx: GateCtx, h: Hold, to: Pick<Hold, "input" | "inputHash" | "payloadHash" | "stands" | "rule">): boolean {
  if (!reviseHoldInput(ctx.db, h, to.input, to.inputHash, to.payloadHash, false, to.stands)) return false;
  ctx.db.run("UPDATE gate_holds SET rule = ? WHERE id = ?", JSON.stringify(to.rule), h.id);
  h.rule = to.rule;
  return true;
}

/** Puts a repeat into the request that waits and answers that one. Undefined: there is none, so `next` is a request of its own. `draw`: the card's blocks for that request, with a line that says it changed. */
export async function intoWaiting(ctx: GateCtx, next: Hold, draw: Draw): Promise<Hold | undefined> {
  const aboutOf = ABOUT[next.capName];
  const about = aboutOf?.(next.input);
  // a mail is the same ask only inside one chat
  if (next.capName === "mail.send" && !next.threadId) return undefined;
  if (aboutOf === undefined || about === undefined || next.principal.kind !== "agent" || next.askedBy || next.step || !ctx.call) return undefined;
  // one repeat after another: a request and its card change in two steps, and a second repeat between them would leave older words on the card
  return oneAtATime(`gate.repeat:${ctx.space}:${next.principal.id}:${next.capName}:${JSON.stringify(about)}`, () => repeatInto(ctx, next, about, aboutOf, draw));
}

async function repeatInto(ctx: GateCtx, next: Hold, about: unknown, aboutOf: (input: unknown) => unknown, draw: Draw): Promise<Hold | undefined> {
  const call = ctx.call as NonNullable<GateCtx["call"]>;
  const said = `The words changed (${clockWords(ctx.now(), ctx.now(), next.approver.kind === "person" ? await zoneOf(ctx, next.approver.id) : undefined)}). You see the new ones.`;
  const h = await cardFor(ctx, next, waitingFor(ctx, next, about, aboutOf));
  if (!h) return undefined;
  if (h.payloadHash === next.payloadHash && same(h.rule, next.rule)) return h;
  const before: Hold = { ...h };
  const blocks = await draw(h.id, said);
  if (!put(ctx, h, next)) return undefined; // answered meanwhile, so the new words ask on their own
  try {
    if (next.rule.personOnly === true && before.rule.personOnly !== true) await call("tasks.working_notes.set", { taskId: h.taskId, key: "gate.person_only", value: "1" });
    await call("tasks.held_revise", { taskId: h.taskId, blocks, payloadHash: next.payloadHash });
  } catch {
    // the card still shows the words from before, so the request holds them again and the new ones ask on their own
    put(ctx, h, before);
    ctx.log?.warn("gate.repeat_failed", { holdId: h.id });
    return undefined;
  }
  ctx.emit("gate.revised", `task/${h.taskId}`, { holdId: h.id, act: h.act, taskId: h.taskId, by: next.principal.id, was: wordsOf(before.input), now: wordsOf(next.input) }, { vis: "participants" });
  return findHold(ctx.db, h.id) ?? h;
}
