// A refused hand-in is final: the agent cannot make what it read open to everyone. When the task belongs to an automation's run, the run ends failed at once instead of waiting for a hand-in
// that cannot come, so its owner gets the card every failed run gets, and the task is taken back (lead, 24 Dec).
// The refusal comes before the tasks part has asked whose turn it is, so it is asked here: only the agent the task is assigned to, working in that task's own chat, can end it (guard, 24 Dec).
type Call = (cap: string, input: Record<string, unknown>) => Promise<unknown>;

export const HAND_IN_REFUSED =
  "The agent could not hand in its work: it had read something that not everyone who would see the result may open. Nothing was shared.";

export async function endRefusedRun(deps: { asPerson: Call; asVyre: Call }, taskId: string, caller: { agentId: string; thread?: string | undefined }): Promise<void> {
  if (!caller.thread) return;
  const chat = (await deps.asPerson("threads.get", { threadId: caller.thread })) as { thread?: { scopeType?: string; scopeId?: string } };
  if (chat.thread?.scopeType !== "task" || chat.thread.scopeId !== taskId) return;
  const got = (await deps.asPerson("tasks.get", { taskId })) as {
    task?: { state?: string; assigned?: { kind?: string; id?: string }; source?: { kind?: string; id?: string } };
  };
  const { state, assigned, source } = got.task ?? {};
  if (assigned?.kind !== "agent" || assigned.id !== caller.agentId || (state !== "todo" && state !== "doing")) return;
  if (source?.kind !== "run" || !source.id) return;
  await deps.asVyre("runs.finish", {
    runId: source.id,
    status: "failed",
    summary: HAND_IN_REFUSED,
    error: { code: "run.hand_in_refused", message: HAND_IN_REFUSED },
  });
  await deps.asVyre("tasks.withdraw", { taskId, note: HAND_IN_REFUSED });
}
