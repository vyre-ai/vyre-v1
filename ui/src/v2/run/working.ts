// A run says it waits for an OK for as long as an agent works on its task. This tells the two apart, so a page never sends a person looking for a question that does not exist.
import type { CapMap } from '../../../../generated/types.ts';
import type { LiveCall } from '../provider/types.ts';

type Task = CapMap['tasks.get']['out']['task'];

const open = (t: Task): boolean => t.state !== 'done' && t.state !== 'canceled';
const acts = (t: Task): Task['assigned'] | undefined => (t.state === 'in_review' ? t.reviewer : t.state === 'awaiting_approval' ? t.approver : t.assigned);

/** Is a person asked for something in the chat the work runs in? An action held there is listed by needs_you; a question the agent asked is a task of the chat itself. */
async function asksSomebody(call: LiveCall, threadId: string): Promise<boolean> {
  const held = (await call('tasks.needs_you', { askedIn: threadId })) as CapMap['tasks.needs_you']['out'];
  if (held.items.some((x) => x.yourTurn)) return true;
  const inChat = (await call('tasks.list', { scope: 'all', sourceId: threadId, kinds: ['approve', 'review', 'answer', 'unblock', 'signature'], includeSnoozed: true })) as CapMap['tasks.list']['out'];
  return inChat.tasks.some((t) => open(t) && acts(t)?.kind !== 'agent');
}

/** The agent at work on this run when no person is being asked for anything. Nothing when a person is, or when it cannot be told. */
export async function workingAgent(call: LiveCall, runId: string): Promise<string | undefined> {
  try {
    const { tasks } = (await call('tasks.list', { scope: 'run', runId, includeSnoozed: true })) as CapMap['tasks.list']['out'];
    let agent: string | undefined;
    for (const t of tasks.filter(open)) {
      const who = acts(t);
      if (who?.kind !== 'agent') return undefined;
      for (const taskId of t.dependsOn) {
        const d = ((await call('tasks.get', { taskId })) as CapMap['tasks.get']['out']).task;
        if (open(d) && acts(d)?.kind === 'person') return undefined;
      }
      if (t.threadId && (await asksSomebody(call, t.threadId))) return undefined;
      agent ??= who.id;
    }
    return agent;
  } catch {
    return undefined; // not readable: the page keeps the product's own words
  }
}

/** The run with the agent at work on it named, when it is one that only says it waits for an OK. */
export async function withWorker<T extends { status: string; waitReason?: string }>(run: T, runId: string, call: LiveCall | undefined): Promise<T & { withAgent?: string }> {
  if (!call || run.status !== 'waiting' || run.waitReason !== 'approval') return run;
  const withAgent = await workingAgent(call, runId);
  return withAgent ? { ...run, withAgent } : run;
}
