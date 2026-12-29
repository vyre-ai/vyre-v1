// One chat per agent: which chat is the agent's own, which are its threads, and starting a new one.
import type { SurfaceCtx } from '../surface.ts';
import type { Thread, Threads } from './types.ts';

/** The one agent this chat is with, or "" when anyone else is in it. */
export function agentOf(who: string[], me: string): string {
  const others = who.filter((k) => k !== me);
  return others.length === 1 && others[0]!.startsWith('agt_') ? others[0]! : '';
}

/** Is this the agent's own chat, or one of its threads with the way back? Nothing for any other chat. */
export async function ofChat(data: SurfaceCtx['data'], tid: string, agent: string, tzOffsetMin: number): Promise<Thread['of']> {
  const list = (await data.get('phone.agentThreads', { agentId: agent, tzOffsetMin })) as Threads | null;
  if (!list?.main) return undefined;
  if (list.main === tid) return { agent };
  return list.threads.some((t) => t.id === tid) ? { agent, back: list.main } : undefined;
}

/** A thread with one agent: a new chat with only that agent. */
export async function newAgentThread(ctx: SurfaceCtx, agentId: string): Promise<string> {
  const made = (await ctx.data.act('phone.agentChat', { agentId, key: `phone:thread:${agentId}:${ctx.now()}` })) as { threadId?: string } | null;
  if (!made?.threadId) throw new Error('no thread');
  return made.threadId;
}
