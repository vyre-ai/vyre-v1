// What a chat or channel's own menu offers, the words it asks before acting, and what each press calls. Phone and computer draw it their own way; the list and the words are one.
import { whoName } from "../../../../lib/who.ts";
import type { FilesOpen } from '../files-open.ts';
export interface Who {
  id: string;
  name: string;
}

export interface ChatFacts {
  threadId: string;
  channelId?: string;
  name: string;
  /** Whether I am in it: false only for a channel I can see and have not joined. */
  joined: boolean;
  /** Whether I may rename or archive it and change who is in it. Only a channel is ever held back. */
  mayManage: boolean;
  /** Your one chat with an agent: the server does not rename it. */
  oneChat?: boolean | undefined;
  /** Whether I have muted its notifications. */
  muted?: boolean;
  /** The other people in it. */
  people: Who[];
  /** People who could be added. */
  others: Who[];
  /** Set for a chat that belongs to a project: adding here adds to the project, so `add` is who is not in it yet, people first and then agents, and empty for someone who may not manage it. */
  project?: { id: string; add: Who[]; /** Whether I manage it, so may rename and archive it. */ manage?: true; /** Its own name and record, read for someone who manages it. */ name?: string; recordId?: string; /** The whole company can open it. */ open?: true; lead?: string; /** Who can open its files, when that may be said. */ files?: FilesOpen };
}

export type ChatAct = 'rename' | 'add' | 'remove' | 'archive' | 'delete' | 'leave' | 'join' | 'closechannel' | 'renameproject' | 'archiveproject' | 'mute' | 'unmute';

export interface MenuItem {
  k: ChatAct;
  label: string;
  danger?: true;
}

export interface Call {
  act: string;
  input: Record<string, unknown>;
}

const ADD_PROJECT = 'Add people and agents';

export function factsOf(row: unknown, who: { me: string; names: Record<string, string>; closed?: readonly string[] }): ChatFacts {
  const t = (row ?? {}) as { threadId?: string; channelId?: string; kind?: string; title?: string; members?: { kind: string; id: string }[]; mayManage?: boolean; project?: { id: string; members: string[]; mayAdd: boolean; name?: string; recordId?: string; open?: boolean; lead?: string; files?: FilesOpen } };
  const members = (t.members ?? []).filter((m) => m.kind === 'person').map((m) => m.id);
  const named = (id: string): Who => ({ id, name: whoName(id, who.names[id]) });
  const pool = Object.keys(who.names).filter((id) => id.startsWith('usr_') && id !== who.me);
  const listed = (ids: string[]): Who[] => ids.map(named).sort((a, b) => a.name.localeCompare(b.name));
  const p = t.project;
  // a project takes agents too; a private or hidden one is not offered
  const agents = Object.keys(who.names).filter((id) => id.startsWith('agt_') && !who.closed?.includes(id));
  const outside = (ids: string[]): Who[] => listed(ids.filter((id) => !p?.members.includes(id)));
  return {
    threadId: String(t.threadId ?? ''),
    ...(t.kind === 'channel' && t.channelId ? { channelId: t.channelId } : {}),
    name: t.title ?? '',
    joined: members.includes(who.me),
    mayManage: t.mayManage !== false,
    muted: (row as { muted?: boolean } | null)?.muted === true,
    people: members.filter((id) => id !== who.me).map(named),
    others: listed(pool.filter((id) => !members.includes(id))),
    ...(p ? { project: { id: p.id, add: p.mayAdd ? [...outside(pool), ...outside(agents)] : [], ...(p.mayAdd ? { manage: true as const } : {}), ...(p.recordId ? { name: p.name ?? '', recordId: p.recordId } : {}), ...(p.open ? { open: true as const } : {}), ...(p.lead ? { lead: p.lead } : {}), ...(p.files ? { files: p.files } : {}) } } : {}),
  };
}

export function actsFor(f: ChatFacts): MenuItem[] {
  const item = (k: ChatAct, label: string): MenuItem => ({ k, label });
  const last = (k: ChatAct, label: string): MenuItem => ({ k, label, danger: true });
  if (f.channelId && !f.joined) return [item('join', 'Join')];
  const add = (f.project ? f.project.add : f.others).length ? [item('add', f.project ? ADD_PROJECT : 'Add people')] : [];
  const remove = f.people.length ? [item('remove', 'Remove people')] : [];
  const named = f.project?.recordId ? [item('renameproject', 'Rename project')] : [];
  const whole = f.project?.manage ? [...named, last('archiveproject', 'Archive project')] : [];
  // beside "Archive project" the other one says which of the two it closes
  const shut = whole.length ? 'Archive chat' : 'Archive';
  const own = item('rename', whole.length ? 'Rename chat' : 'Rename');
  const mute = f.muted ? item('unmute', 'Unmute') : item('mute', 'Mute');
  if (f.channelId && !f.mayManage) return [...(f.project ? add : []), mute, last('leave', 'Leave'), ...whole];
  if (f.channelId) return [own, ...add, ...remove, mute, last('leave', 'Leave'), last('closechannel', shut), ...whole];
  return [...(f.oneChat ? [] : [own]), ...add, ...remove, mute, item('archive', shut), f.people.length ? last('leave', 'Leave chat') : last('delete', 'Delete chat'), ...whole];
}

/** Whether this person may give the chat a name: a guest never, an old shared room only when they may manage it. */
export const mayRename = (f: ChatFacts): boolean => actsFor(f).some((a) => a.k === 'rename');

/** The question before an action that takes something away; null for the ones that just happen. */
export function askFor(k: ChatAct, f: ChatFacts): { title: string; words: string; yes: string } | null {
  if (k === 'delete') return { title: 'Delete this chat?', words: 'It is hidden and its agents stop. You can undo this for a while.', yes: 'Delete chat' };
  if (k === 'leave' && f.channelId) return { title: 'Leave this chat?', words: 'The others keep it. You stop getting its messages.', yes: 'Leave' };
  if (k === 'leave') return { title: 'Leave this chat?', words: 'The others keep it. You no longer see it.', yes: 'Leave chat' };
  if (k === 'archiveproject') return { title: 'Archive this project?', words: 'It leaves your lists and can only be read. You can bring it back.', yes: 'Archive project' };
  if (k === 'closechannel') return { title: 'Archive for everyone?', words: 'It closes for everyone in it. It can be brought back.', yes: 'Archive' };
  return null;
}

export function callFor(k: ChatAct, f: ChatFacts, value = ''): Call {
  const thread = { threadId: f.threadId };
  const ch = f.channelId ? { channelId: f.channelId } : null;
  const target = f.channelId ? { kind: 'channel', id: f.channelId } : { kind: 'thread', id: f.threadId };
  const call = (act: string, input: Record<string, unknown>): Call => ({ act, input });
  switch (k) {
    case 'mute':
      return call('mute', { target, minutes: Number(value) });
    case 'unmute':
      return call('unmute', { target });
    case 'rename':
      return ch ? call('renameChannel', { ...ch, name: value }) : call('rename', { ...thread, title: value });
    case 'add':
      if (f.project) return call('addProject', { projectId: f.project.id, principal: value, role: 'member' });
      return ch ? call('addChannel', { ...ch, personIds: [value] }) : call('add', { ...thread, personId: value });
    case 'remove':
      return ch ? call('removeChannel', { ...ch, personId: value }) : call('remove', { ...thread, personId: value });
    case 'leave':
      return ch ? call('leaveChannel', ch) : call('leave', thread);
    case 'join':
      return call('join', ch ?? {});
    case 'closechannel':
      return call('archiveChannel', ch ?? {});
    case 'renameproject':
      return call('renameProject', { type: 'project', recordId: f.project?.recordId, patch: { title: value } });
    case 'archiveproject':
      return call('archiveProject', { projectId: f.project?.id });
    default:
      return call(k, thread);
  }
}

/** The actions that need a person picked: who is offered, and what picking them does. */
export function pickFor(k: ChatAct, f: ChatFacts): { title: string; words: string; list: Who[] } | null {
  // the server mutes for one hour when not told how long, so "until I turn it back on" is said as a year
  if (k === 'mute') return { title: 'Mute', words: 'You stop getting notifications from it.', list: [{ id: '60', name: 'For 1 hour' }, { id: '480', name: 'For 8 hours' }, { id: '1440', name: 'For 1 day' }, { id: '525600', name: 'Until I turn it back on' }] };
  if (k === 'add' && f.project) return { title: ADD_PROJECT, words: 'They join the project and can open its chats.', list: f.project.add };
  if (k === 'add') return { title: 'Add people', words: f.channelId ? 'They can read all of it.' : 'The chat becomes a group chat.', list: f.others };
  if (k === 'remove') return { title: 'Remove people', words: 'Press a name to take them out. They lose this chat.', list: f.people };
  return null;
}

export interface Done {
  words: string;
  closes: boolean;
  undo?: Call;
  /** One more press offered with the news, and what is said once it worked. */
  then?: { label: string; words: string; call: Call };
}

/** What the menu says after it worked; `closes` when the chat on screen is no longer one I am looking at. */
export function doneFor(k: ChatAct, f: ChatFacts, value = ''): Done {
  const thread = { threadId: f.threadId };
  const ch = { channelId: f.channelId };
  switch (k) {
    case 'mute':
      return { words: 'Muted.', closes: false, undo: callFor('unmute', f) };
    case 'unmute':
      return { words: 'Notifications are on again.', closes: false };
    case 'delete':
      return { words: 'Chat deleted.', closes: true, undo: { act: 'restore', input: thread } };
    case 'archive':
      return { words: 'Archived. A mention brings it back.', closes: true, undo: { act: 'unarchive', input: thread } };
    case 'closechannel':
      return { words: 'Archived for everyone.', closes: true, undo: { act: 'unarchiveChannel', input: ch } };
    case 'renameproject':
      return { words: 'Project renamed.', closes: false };
    case 'archiveproject':
      return { words: 'Project archived.', closes: false, undo: { act: 'unarchiveProject', input: { projectId: f.project?.id } } };
    case 'leave':
      return { words: 'You left this chat.', closes: true };
    case 'join':
      return { words: 'You joined.', closes: false };
    case 'add':
      return { words: f.project ? 'Added to the project.' : 'Added.', closes: false };
    case 'remove': {
      const p = f.project;
      // only the project's main chat takes somebody off the project, and its Lead stays on it (modules/projects/handlers/follow-chat.ts)
      if (!f.channelId || !p?.open || !p.recordId || p.lead === value) return { words: 'Removed.', closes: false };
      const limit: Call = { act: 'limitProject', input: { resource: { type: 'record', id: p.recordId }, audience: 'added' } };
      return { words: 'Removed. They can still open the project, but not its chat.', closes: false, then: { label: 'Limit to added people', words: 'Only added people can open it now.', call: limit } };
    }
    default:
      return { words: 'Renamed.', closes: false };
  }
}

/** Opens the app's "Report a problem" sheet. The shell listens for this event; the drawings here cannot import its React code. */
export function reportFromHere(): void {
  (globalThis as { window?: EventTarget }).window?.dispatchEvent(new CustomEvent('vyre:report-problem', { detail: {} }));
}
