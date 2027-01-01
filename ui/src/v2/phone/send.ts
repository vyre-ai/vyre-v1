// What happens when the person sends words from a phone screen. Words are only cleared from the box once they are on their way; if they cannot be sent they stay, with one line saying why.
import { askOf } from '../begin.ts';
import { feedbackWords, openReportProblem } from '../../States/report-event.ts';
import { newAgentThread } from './agent-chats.ts';
import { NO_AGENT_LINE } from "../../../../lib/agent-kind.ts";
import { BACK_GOAHEAD, BACK_OLD, NOT_SENT, noLine, notSentReason } from '../send-why.ts';
import { again, alsoIn, deliver, forget, keep, keyFor, newKey, onItsWay, replace, resend, takeOld, waitingHere } from '../outbox.ts';
import type { Resent, Unsent } from '../outbox.ts';
import { fromHome, homeSaid, NO_AI } from '../home-say.ts';
import { leadOfProject } from '../room/project-data.ts';
import type { SurfaceCtx } from '../surface.ts';

export interface SendHost {
  ctx(): SurfaceCtx;
  view(): string;
  /** Put the words back in the box (or leave them) and say why nothing was sent. */
  failed(text: string, why: string, cause?: unknown): void;
  /** who is signed in: only their own unsent words are ever sent again */
  me?(): string;
  /** the question shown above Home's box, if one is */
  answering?(): string | undefined;
  /** how many messages of theirs in the chat on screen already say this */
  had?(text: string): number;
  /** False once the person has gone somewhere else: nothing opens over what they opened since. */
  still?(): boolean;
  /** This browser cannot keep the words: put them back in the box until they have arrived, and take them out then. */
  unkept?(text: string): void;
  arrived?(text: string): void;
  /** No line: the words wait in this box, to go out by themselves when the line is back. */
  waiting?(text: string): void;
}

const here = (h: SendHost): boolean => h.still?.() !== false;

const chatOf = (thread: string): string => thread.split(':')[1] ?? '';

/** Which unsent words belong to the box of a screen: a chat's own, Home's (the Assistant), or a new chat from a project's page. Null: the screen has no box of its own. */
export const boxOf = (view: string, id: string): string | null => (view === 'thread' ? chatOf(id) : view === 'home' ? '' : id ? `new:${id.split(':')[0]}` : null);

/** Sends one kept message. The server posts it once however often it arrives. */
const post = (ctx: SurfaceCtx, thread: string) => async (e: Unsent): Promise<boolean> => {
  // words from Home start a talk of their own; the answer says in which chat
  if (fromHome(e)) {
    e.thread = homeSaid(await ctx.data.act('phone.homeSay', { text: e.text, key: e.key, ...(e.answering ? { answering: e.answering } : {}) })).threadId;
    return true;
  }
  if (!e.thread) return false;
  await ctx.data.act('phone.say', { text: e.text, thread: thread || `c:${e.thread}`, key: e.key });
  return true;
};

/** Words on their way: written down on this device until the server has them. Gives back the message once it went, with the chat it is in. */
async function say(h: SendHost, thread: string, text: string, typed?: Unsent, pressed = false): Promise<Unsent | null> {
  const ctx = h.ctx();
  const me = h.me?.() ?? '';
  const key = again(me, chatOf(thread), text)?.key ?? typed?.key ?? keyFor(me, chatOf(thread), text, pressed);
  // words typed in another box (Home) stay one message with what that box holds
  if (typed && typed.key !== key) forget(typed.key);
  const e: Unsent = { key, me, thread: chatOf(thread), text, at: ctx.now(), had: h.had?.(text) ?? 0, ...(typed?.answering ? { answering: typed.answering } : {}), ...(typed ? { from: typed.thread } : alsoIn(me, chatOf(thread), text)) };
  const safe = keep(e);
  if (!safe) {
    h.unkept?.(text);
    if (onItsWay(e)) return forget(e.key), null;
  }
  // in an open chat or on Home a lost line keeps the message there, to send by itself
  const ok = await deliver(e, post(ctx, thread), { line: safe && (h.view() === 'thread' || h.view() === 'home') });
  if (!ok && waitingHere(e.from ?? e.thread, me)) h.waiting?.(text);
  if (!safe && ok) h.arrived?.(text);
  return ok ? e : null;
}

/** What happened to messages that were waiting for the line, for the box on screen. */
export interface RetryResult {
  /** Words back in the box, with the line to show above them. */
  back: Array<{ box: string; text: string; why: string }>;
  /** Boxes where a message still waits for the line. */
  waiting: string[];
  /** Chats where a Home message has just arrived. */
  home: string[];
}

const noNews = (): RetryResult => ({ back: [], waiting: [], home: [] });

const collect = (r: RetryResult): ((n: Resent) => void) => (n) => {
  if (n.kind === "old") r.back.push({ box: n.e.from ?? n.e.thread, text: n.e.text, why: n.e.why ?? BACK_OLD });
  else if (n.kind === "goahead") r.back.push({ box: n.e.from ?? n.e.thread, text: n.e.text, why: n.e.why ?? BACK_GOAHEAD });
  else if (n.kind === "held") r.back.push({ box: n.e.from ?? n.e.thread, text: n.e.text, why: n.why });
  else if (n.kind === "waiting") r.waiting.push(n.e.from ?? n.e.thread);
  else if (fromHome(n.e) && n.e.thread) r.home.push(n.e.thread);
};

/** What a weak line or a reload cut off goes out again. Words too old to send by themselves come back, for the box of the chat on screen. */
export function catchUp(h: SendHost, done?: (r: RetryResult) => void): string {
  const ctx = h.ctx();
  const me = h.me?.() ?? '';
  const box = boxOf(h.view(), ctx.id ?? '');
  const old = box === null ? [] : takeOld(box, me, ctx.now());
  const result = noNews();
  void resend(me, ctx.now(), post(ctx, ''), collect(result)).then(() => done?.(result));
  return old.join(' ');
}

/** The line came back: every message kept in a chat on this device goes out again. */
export async function retry(h: SendHost): Promise<RetryResult> {
  const ctx = h.ctx();
  const result = noNews();
  await resend(h.me?.() ?? '', ctx.now(), post(ctx, ''), collect(result));
  return result;
}

const NO_LEAD = 'Nobody leads this project yet, and you have no agent of your own. Pick a lead on a computer.';
const why = (e: unknown): string => notSentReason(e, NOT_SENT);

/** The project's main chat, as an address of the phone's chat screen. A read that fails says why. */
export async function mainChat(ctx: SurfaceCtx, projectId: string): Promise<string> {
  const record = (await ctx.data.get('phone.record', { projectId })) as { channelId?: string } | null;
  const channel = record?.channelId ? ((await ctx.data.get('phone.channel', { channelId: record.channelId })) as { thread?: string } | null) : null;
  if (!channel?.thread) throw new Error('no main chat');
  return `${projectId}:${channel.thread}`;
}

/** A chat in a project is with the agent that leads it, asked for the way the computer asks. With no lead, your own agent answers there (the server picks it up), so only somebody with no agent is refused. */
export async function newProjectChat(ctx: SurfaceCtx, id: string): Promise<string> {
  const read = (name: string, input: unknown): Promise<unknown> => ctx.data.get(name, input).catch(() => null);
  // a project with no goal is named by its own id: there is no goal to ask for
  const goal = (id.startsWith('prj_') ? null : await read('phone.goal', { id })) as { projectId?: string } | null;
  const projectId = goal?.projectId ?? id;
  const record = (await read('phone.record', { projectId })) as { name?: string; channelId?: string } | null;
  const channel = record?.channelId ? await read('phone.channel', { channelId: record.channelId }) : null;
  const lead = leadOfProject(channel, goal, record);
  if (record?.name && !lead && !(await ctx.data.get('phone.assistant', {}))) throw Object.assign(new Error(NO_LEAD), { sentence: NO_LEAD });
  const made = (await ctx.data.act('phone.newThread', { project: projectId, ...(lead ? { lead } : {}), ...(record?.name ? { real: true } : {}) })) as { id?: string } | null;
  if (!made?.id) throw new Error('no thread');
  return made.id;
}

/** said with a button beside it that opens AI accounts */
export { NO_AI };

/** The id of your main chat with your Assistant; throws with the sentence to show when there is nobody to answer. */
async function assistantChat(ctx: SurfaceCtx): Promise<string> {
  const no = (sentence: string): Error => Object.assign(new Error(sentence), { sentence });
  const accounts = (await ctx.data.get('phone.accounts', {})) as { count: number } | null;
  if (accounts && accounts.count === 0) throw no(NO_AI);
  const who = (await ctx.data.get('phone.assistant', {})) as { agentId: string } | null;
  if (!who) throw no(NO_AGENT_LINE);
  const main = (await ctx.data.act('phone.chatMain', { agentId: who.agentId })) as { threadId?: string } | null;
  if (!main?.threadId) throw new Error('no thread');
  return main.threadId;
}

/** The one press under Home's greeting: their own words go to their Assistant, and their chat opens. */
export async function sayHello(h: SendHost): Promise<void> {
  const ctx = h.ctx();
  try {
    const hello = (await ctx.data.get('phone.hello', {})) as { name: string; said: string } | null;
    if (!hello) return;
    const thread = await assistantChat(ctx);
    /* one key for one chat: pressed again, or on another device, the server posts it once */
    await ctx.data.act('phone.say', { text: askOf(hello), thread: `c:${thread}`, key: `hello:${thread}` });
    if (here(h)) ctx.onOpen({ kind: 'chat', id: thread });
  } catch (e) {
    if (here(h)) h.failed('', notSentReason(e, 'That was not sent. Press it again.'), e);
  }
}

/** A message with files, from a chat or from Home. Throws when it did not go. Files are never put in the kept words: they cannot be sent again by themselves. */
export async function sendFiles(h: SendHost, message: { text: string; key: string; files: File[]; onStored(count: number): void }): Promise<void> {
  const ctx = h.ctx();
  if (h.view() === 'thread') {
    await ctx.data.act('phone.say', { ...message, thread: ctx.id ?? '' });
    return;
  }
  // from a project's list of chats the files start a chat there, as the words do
  if (h.view() === 'threads') {
    const project = (ctx.id ?? '').split(':')[0] ?? '';
    const thread = `${project}:${await newProjectChat(ctx, project)}`;
    await ctx.data.act('phone.say', { ...message, thread });
    if (here(h)) ctx.onOpen({ kind: 'thread', id: thread });
    return;
  }
  const answering = h.answering?.();
  await assistantChat(ctx);
  const said = homeSaid(await ctx.data.act('phone.homeSay', { ...message, ...(answering ? { answering } : {}) }));
  if (here(h)) ctx.onOpen({ kind: 'thread', id: `c:${said.threadId}` });
}

/** From Home the words go to your Assistant as a new question; from a project's page they start a chat in that project. It opens once the words are in it. */
async function startChat(h: SendHost, text: string): Promise<void> {
  const ctx = h.ctx();
  const project = h.view() === 'home' ? '' : (ctx.id ?? '').split(':')[0] ?? '';
  // written down before anything is asked of the server: with no line the first question already fails. It waits in this box until it is sent from it.
  const me = h.me?.() ?? '';
  const box = boxOf(h.view(), ctx.id ?? '') ?? '';
  const old = again(me, box, text);
  const answering = h.view() === 'home' ? h.answering?.() : undefined;
  const first: Unsent = { key: old?.key ?? newKey(), me, thread: box, text, at: ctx.now(), held: true, ...(answering ? { answering } : {}) };
  // one that already knows its chat stays written down as it is
  if (!old && !replace(first)) h.unkept?.(text);
  if (project) {
    const made = await newProjectChat(ctx, project);
    await say(h, `${project}:${made}`, text, first);
    if (here(h)) ctx.onOpen({ kind: 'thread', id: `${project}:${made}` });
    return;
  }
  // the chat is found first: if the answer to the words gets lost, the chat they went to is known and can tell Home when they arrive
  try {
    const main = await assistantChat(ctx);
    const sent = await say(h, `c:${main}`, text, first);
    if (sent && here(h)) ctx.onOpen({ kind: 'thread', id: `c:${sent.thread}` });
  } catch (e) {
    // on Home with no line the first question waits in this box, to go out by itself when the line is back
    if (h.view() !== 'home' || !noLine(e)) throw e;
    const waiting: Unsent = { key: first.key, me, thread: box, text, at: first.at, from: box, offline: true, ...(answering ? { answering } : {}) };
    if (replace(waiting)) h.waiting?.(text);
    else h.unkept?.(text);
  }
}

export async function sendWords(h: SendHost, text: string, pressed = false): Promise<void> {
  const feedback = feedbackWords(text);
  if (feedback !== null) {
    openReportProblem(feedback);
    h.arrived?.(text); // nothing is said in the chat, so the box lets the words go
    return;
  }
  try {
    if (h.view() === 'thread') await say(h, h.ctx().id ?? '', text, undefined, pressed);
    else await startChat(h, text);
  } catch (e) {
    h.failed(text, why(e));
  }
}

/** The plus on a project's page: a new chat that opens, or one line saying why it did not. */
export async function openNewChat(h: SendHost, project: string): Promise<void> {
  try {
    // an agent's list of threads presses the same plus
    const id = project.startsWith('agt_') ? `c:${await newAgentThread(h.ctx(), project)}` : `${project}:${await newProjectChat(h.ctx(), project)}`;
    if (here(h)) h.ctx().onOpen({ kind: 'thread', id });
  } catch (e) {
    if (!here(h)) return;
    h.failed('', notSentReason(e, 'A new chat could not be started. Try again.'));
  }
}

/** A search result that takes a read before it can open: an agent or a person is your chat with them, a goal is its question if it waits for you, else its own page. Every press ends somewhere or says why not. */
export async function openHit(h: SendHost, hit: { kind?: unknown; id?: unknown; at?: string; find?: string }): Promise<void> {
  const ctx = h.ctx();
  const id = String(hit.id ?? '');
  try {
    if (hit.kind === 'goal') {
      const asks = (await ctx.data.get('phone.asks', {})) as { asks: { id: string }[] } | null;
      if (!here(h)) return;
      if (asks?.asks.some((a) => a.id === id)) return void ctx.onOpen({ kind: 'ask', id });
      return void ctx.onOpen({ kind: 'goal', id });
    }
    if (hit.kind === 'imported') {
      const [who, space] = (await Promise.all([ctx.data.get('phone.assistant', {}), ctx.data.get('session.space', {})])) as [{ agentId: string } | null, { id: string }];
      if (!who) throw Object.assign(new Error('no assistant'), { sentence: NO_AGENT_LINE });
      const chat = (await ctx.data.act('phone.oldContinue', { conversationId: id, spaceId: space.id, agentId: who.agentId })) as { threadId?: string } | null;
      if (!chat?.threadId) throw new Error('no thread');
      if (here(h)) ctx.onOpen({ kind: 'chat', id: chat.threadId, ...(hit.at ? { at: hit.at, ...(hit.find ? { find: hit.find } : {}) } : {}) });
      return;
    }
    if (hit.kind === 'project') {
      const chat = await mainChat(ctx, id);
      if (here(h)) ctx.onOpen({ kind: 'thread', id: chat });
      return;
    }
    const person = hit.kind === 'person';
    // an agent has one main chat with you, and every door opens it
    const made = (await (person ? ctx.data.act('phone.chatStart', { personId: id, key: `phone:open:${id}:${ctx.now()}` }) : ctx.data.act('phone.chatMain', { agentId: id }))) as { threadId?: string } | null;
    if (!made?.threadId) throw new Error('no thread');
    if (here(h)) ctx.onOpen({ kind: 'chat', id: made.threadId });
  } catch (e) {
    if (!here(h)) return;
    h.failed('', notSentReason(e, 'This could not be opened. Try again.'), e);
  }
}
