// What stands behind an agent's work: the automation that began its chat, and the chats, tasks and goals the work came from. "Something happens" and an agent's watchers read it, so no routine starts itself.
import { readAutomationMark } from "../../../lib/automation-content.ts";

type Rows = (sql: string, ...v: string[]) => unknown[];

export function workBehind(all: Rows, threadChain: (threadId: string) => string[]) {
  const marks = (ids: string[]): string => ids.map(() => "?").join(", ");
  return {
    /** is the agent's work in this chat, or in one it came from, a routine's: the last turn there was started by one, not asked by a person */
    routineChat: (threadId: string): boolean =>
      threadChain(threadId).some((id) => {
        try {
          const row = all("SELECT routine FROM engine_thread_queue WHERE thread_id = ? AND state NOT IN ('queued', 'cancelled') ORDER BY qseq DESC LIMIT 1", id)[0];
          return Number((row as { routine?: number } | undefined)?.routine) === 1;
        } catch {
          return false; // no engine in this Space: no agent works in it
        }
      }),
    /** the mark a chat gets when an automation's Run began it (task-baton.ts), also after a person spoke there */
    chatBegunBy: (threadId: string): string | undefined => {
      const ids = threadChain(threadId);
      if (ids.length === 0) return undefined;
      const row = all(`SELECT source FROM gate_taint WHERE source LIKE 'automation:%' AND thread_id IN (${marks(ids)}) LIMIT 1`, ...ids)[0];
      return readAutomationMark((row as { source?: string } | undefined)?.source)?.automationId;
    },
    /** the chat an agent works in, each chat that work was given out from, the tasks and goals those chats are for, and when a timer an agent set last went off in one of them ("timer/<chat>/<time>") */
    workOf: (threadId: string): string[] => {
      const ids = threadChain(threadId);
      if (ids.length === 0) return [`thread/${threadId}`];
      const at = marks(ids);
      const of = (type: string, sql: string, ...v: string[]): string[] => {
        try {
          return (all(sql, ...v) as { id: string }[]).map((r) => `${type}/${r.id}`);
        } catch {
          return []; // that module is not in this Space
        }
      };
      return [
        ...ids.map((id) => `thread/${id}`),
        ...of("task", `SELECT c.id AS id FROM tasks_core c JOIN tasks_meta m ON m.id = c.id WHERE c.worker_thread IN (${at}) OR m.thread_id IN (${at})`, ...ids, ...ids),
        ...of("goal", `SELECT goal_id AS id FROM goals_thread WHERE thread_id IN (${at})`, ...ids),
        ...of("timer", `SELECT thread_id || '/' || at AS id FROM engine_routine_own WHERE thread_id IN (${at})`, ...ids),
      ];
    },
  };
}
