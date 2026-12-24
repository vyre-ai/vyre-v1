// An agent says what it did without being asked (design parts 6 and 27): when it hands a task in, its own one-line summary goes to the project's Forum. Code posts the agent's words, so it
// costs no model time and adds nothing. A person's hand-in posts nothing. The Forum itself refuses a post wider than the chat the agent works in.
import { projectOfRecord } from "../../../lib/record-project.ts";
import type { Task, TasksCtx } from "../projections.ts";

export async function reportToForum(ctx: TasksCtx, t: Task, summary: string, waits: boolean): Promise<void> {
  if (ctx.principal.kind !== "agent" || !ctx.call) return;
  if (!t.recordId) return;
  const call = ctx.call;
  try {
    // the report follows the task's project, never the chat's. The Forum refuses it when this chat may not write there, and it stays in the task
    const projectId = await projectOfRecord((cap, input) => call(cap, input), t.recordId);
    if (!projectId) return;
    await call("forum.post", {
      place: "project",
      projectId,
      body: `${waits ? "Handed in for review" : "Finished"}: ${t.title}\n${summary}`.slice(0, 4000),
      idempotencyKey: `report:${t.id}:${ctx.now()}`,
    });
  } catch {
    // the task is handed in either way; a report that cannot be posted never takes that back
    ctx.log?.warn("tasks: the finished-work report was not posted", { taskId: t.id });
  }
}
