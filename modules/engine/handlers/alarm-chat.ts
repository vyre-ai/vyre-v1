// Where an alarm answers: the chat it was set in, while its owner and its agent may still write there. Otherwise a new chat whose first line says why.
import type { RoutineHost } from "./routine-run.ts";

export interface Home {
  threadId?: string;
  /** why the chat it was set in can not be used */
  why?: string;
}

const WHY: Record<string, string> = {
  gone: "This alarm was set in a chat that is no longer there, so the answer is here.",
  you: "This alarm was set in a chat you can no longer write in, so the answer is here.",
  archived: "This alarm was set in a channel that is now archived, so the answer is here.",
  archived_project: "This alarm was set in a project that is now archived, so the answer is here.",
  closed: "This alarm was set in a chat that is now closed, so the answer is here.",
};

export async function alarmHome(host: RoutineHost, r: { routineId: string; agentId: string }, owner: string): Promise<Home> {
  const ask = (cap: string, input: Record<string, string>): Promise<unknown> => host.call(`host.hook.call.${cap}`, { input }, owner);
  const { threadId } = (await ask("agents.routine_set_in", { routineId: r.routineId })) as { threadId?: string };
  if (threadId === undefined) return {};
  const may = (await ask("chat.may_write", { threadId, agentId: r.agentId })) as { ok: boolean; threadId?: string; why?: string };
  if (may.ok && may.threadId !== undefined) return { threadId: may.threadId };
  if (may.why !== "agent") return { why: WHY[may.why ?? "gone"] ?? WHY["gone"]! };
  const got = (await host.call("agents.get", { agentId: r.agentId }, owner)) as { agent?: { name?: string } };
  return { why: `This alarm was set in another chat. ${got.agent?.name ?? "The agent"} is no longer in that chat, so the answer is here.` };
}
