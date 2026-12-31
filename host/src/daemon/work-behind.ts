// What stands behind an agent's work: the automation that began its chat, and the chats, tasks and goals the work came from. "Something happens" reads it, so no routine starts itself.
import { readAutomationMark } from "../../../lib/automation-content.ts";

type Rows = (sql: string, ...v: string[]) => unknown[];

export function workBehind(all: Rows, threadChain: (threadId: string) => string[]) {
  const marks = (ids: string[]): string => ids.map(() => "?").join(", ");
  return {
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
