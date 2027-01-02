// In Ask first an agent's new blocking task is a question to the person. Put under a request that waits for somebody else it would take that request off their list, which the question does not say, and the save
// refuses it also after a yes. So it is refused before anybody is asked. Making a request wait (tasks.dependencies.add) is not here: its question says so, and a yes to it counts. A project link does the same under a question that does not
// say so, and its yes fails, so the agent is sent to the call that asks well. An open question of the Gate is changed by nobody but a person, by hand. Setting it aside goes on to the tasks module, which lets an agent do that only on the person's own words (tasks/handlers/told-aside.ts).
import { NOT_BEHIND, QUESTION_WAITS, clearsItsCard, hiddenBehind } from "../../../lib/whose-list.ts";
import type { ListedTask } from "../../../lib/whose-list.ts";
import type { CtxSeed } from "../invoke.ts";
import { fail } from "../routes/errors.ts";

type Seed = Pick<CtxSeed, "principal" | "actingFor"> & { callerModule?: string | undefined; forwarded?: boolean | undefined; setupGrant?: boolean | undefined; trace?: CtxSeed["trace"] };
type Task = ListedTask & { parentTaskId?: unknown; source?: unknown };

/** The calls the tasks module refuses on an open question of the Gate, whoever said yes (guardHeldWords in modules/tasks/handlers/state.ts). */
const CHANGES_A_TASK: ReadonlySet<string> = new Set([
  "tasks.update", "tasks.snooze", "tasks.links.add", "tasks.links.remove", "tasks.dependencies.add", "tasks.dependencies.remove",
]);
const LINK_ASKS_WELL = `${NOT_BEHIND} Use tasks_dependencies_add, which asks a person first.`;

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** `held` is the caller test the Gate uses. Tasks are read as the person the agent works for, so nothing is said about one they may not see. What cannot be read goes on: the save checks again. */
export function hideRefusal(
  held: (seed: Seed) => boolean,
  callAs?: (cap: string, input: unknown, person: string) => Promise<unknown>,
): (cap: string, input: unknown, seed: Seed) => Promise<void> {
  return async (cap, input, seed) => {
    const person = seed.actingFor;
    if (!callAs || person === undefined || !held(seed) || clearsItsCard(seed)) return;
    const i = rec(input);
    const task = async (id: unknown): Promise<Task | null> =>
      typeof id === "string" ? await callAs("tasks.get", { taskId: id }, person).then((r) => rec(rec(r).task), () => null) : null;
    const refuse = (code: "validation.precondition_failed" | "validation.field_locked", message: string, reason: string): never => {
      throw fail(code, seed.trace?.traceId ?? "0".repeat(32), { message, details: { reason } });
    };
    if (CHANGES_A_TASK.has(cap) && !(cap === "tasks.snooze" && i.aside === true)) {
      const t = await task(i.taskId);
      if (rec(t?.source).kind === "gate" && t?.state !== "done" && t?.state !== "canceled") refuse("validation.field_locked", QUESTION_WAITS, "waits_for_answer");
    }
    let behind: Task | null = null;
    if (cap === "tasks.create" && i.kind === "unblock") behind = await task(i.parentTaskId);
    else if (cap === "tasks.update" && typeof i.parentTaskId === "string") {
      const moved = await task(i.taskId);
      if (moved?.kind === "unblock" && moved.parentTaskId !== i.parentTaskId) behind = await task(i.parentTaskId);
    }
    else if (cap === "projects.link_tasks") behind = await task(i.toTaskId);
    if (behind !== null && hiddenBehind(behind, seed.principal))
      refuse("validation.precondition_failed", cap === "projects.link_tasks" ? LINK_ASKS_WELL : NOT_BEHIND, "wrong_actor");
  };
}
