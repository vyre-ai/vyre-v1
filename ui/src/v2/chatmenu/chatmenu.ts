// What a chat or channel's own menu offers, the words it asks before acting, and what each press calls. Phone and computer draw it their own way; the list and the words are one.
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
  /** The other people in it. */
  people: Who[];
  /** People who could be added. */
  others: Who[];
  /** Set for a chat that belongs to a project: adding here adds to the project, so `add` is who is not in it yet, and empty for someone who may not manage it. */
  project?: { id: string; add: Who[] };
}

export type ChatAct = 'rename' | 'add' | 'remove' | 'channel' | 'archive' | 'delete' | 'leave' | 'join' | 'closechannel';

export interface MenuItem {
  k: ChatAct;
  label: string;
  danger?: true;
}

export interface Call {
  act: string;
  input: Record<string, unknown>;
}

export function factsOf(row: unknown, who: { me: string; names: Record<string, string> }): ChatFacts {
  const t = (row ?? {}) as { threadId?: string; channelId?: string; kind?: string; title?: string; members?: { kind: string; id: string }[]; mayManage?: boolean; project?: { id: string; members: string[]; mayAdd: boolean } };
  const members = (t.members ?? []).filter((m) => m.kind === 'person').map((m) => m.id);
  const named = (id: string): Who => ({ id, name: who.names[id] ?? 'Someone' });
  const pool = Object.keys(who.names).filter((id) => id.startsWith('usr_') && id !== who.me);
  const listed = (ids: string[]): Who[] => ids.map(named).sort((a, b) => a.name.localeCompare(b.name));
  const p = t.project;
  return {
    threadId: String(t.threadId ?? ''),
    ...(t.kind === 'channel' && t.channelId ? { channelId: t.channelId } : {}),
    name: t.title ?? '',
    joined: members.includes(who.me),
    mayManage: t.mayManage !== false,
    people: members.filter((id) => id !== who.me).map(named),
    others: listed(pool.filter((id) => !members.includes(id))),
    ...(p ? { project: { id: p.id, add: p.mayAdd ? listed(pool.filter((id) => !p.members.includes(id))) : [] } } : {}),
  };
}

export function actsFor(f: ChatFacts): MenuItem[] {
  const item = (k: ChatAct, label: string): MenuItem => ({ k, label });
  const last = (k: ChatAct, label: string): MenuItem => ({ k, label, danger: true });
  if (f.channelId && !f.joined) return [item('join', 'Join channel')];
  const add = (f.project ? f.project.add : f.others).length ? [item('add', 'Add people')] : [];
  const remove = f.people.length ? [item('remove', 'Remove people')] : [];
  if (f.channelId && !f.mayManage) return [...(f.project ? add : []), last('leave', 'Leave channel')];
  if (f.channelId) return [item('rename', 'Rename channel'), ...add, ...remove, last('leave', 'Leave channel'), last('closechannel', 'Archive channel')];
  const channel = f.people.length || f.others.length ? [item('channel', 'Make it a channel')] : [];
  return [item('rename', 'Rename'), ...add, ...remove, ...channel, item('archive', 'Archive'), f.people.length ? last('leave', 'Leave chat') : last('delete', 'Delete chat')];
}

/** The question before an action that takes something away; null for the ones that just happen. */
export function askFor(k: ChatAct, f: ChatFacts): { title: string; words: string; yes: string } | null {
  if (k === 'delete') return { title: 'Delete this chat?', words: 'It is hidden and its agents stop. You can undo this for a while.', yes: 'Delete chat' };
  if (k === 'leave' && f.channelId) return { title: 'Leave this channel?', words: 'The others keep it. You stop getting its messages.', yes: 'Leave channel' };
  if (k === 'leave') return { title: 'Leave this chat?', words: 'The others keep it. You no longer see it.', yes: 'Leave chat' };
  if (k === 'closechannel') return { title: 'Archive this channel?', words: 'It closes for everyone in it. It can be brought back.', yes: 'Archive channel' };
  return null;
}

export function callFor(k: ChatAct, f: ChatFacts, value = ''): Call {
  const thread = { threadId: f.threadId };
  const ch = f.channelId ? { channelId: f.channelId } : null;
  const call = (act: string, input: Record<string, unknown>): Call => ({ act, input });
  switch (k) {
    case 'rename':
      return ch ? call('renameChannel', { ...ch, name: value }) : call('rename', { ...thread, title: value });
    case 'add':
      if (f.project) return call('addProject', { projectId: f.project.id, principal: value, role: 'member' });
      return ch ? call('addChannel', { ...ch, personIds: [value] }) : call('add', { ...thread, personId: value });
    case 'remove':
      return ch ? call('removeChannel', { ...ch, personId: value }) : call('remove', { ...thread, personId: value });
    case 'channel':
      return call('makeChannel', { ...thread, personId: value });
    case 'leave':
      return ch ? call('leaveChannel', ch) : call('leave', thread);
    case 'join':
      return call('join', ch ?? {});
    case 'closechannel':
      return call('archiveChannel', ch ?? {});
    default:
      return call(k, thread);
  }
}

/** The actions that need a person picked: who is offered, and what picking them does. */
export function pickFor(k: ChatAct, f: ChatFacts): { title: string; words: string; list: Who[] } | null {
  if (k === 'add' && f.project) return { title: 'Add people', words: 'They join the project and can open its chats.', list: f.project.add };
  if (k === 'add') return { title: 'Add people', words: f.channelId ? 'They can read the whole channel.' : 'The chat becomes a group chat.', list: f.others };
  if (k === 'remove') return { title: 'Remove people', words: 'Press a name to take them out. They lose this chat.', list: f.people };
  if (k === 'channel') return { title: 'Make it a channel', words: 'Pick who to add. This chat stays and links to the new channel.', list: [...f.people, ...f.others] };
  return null;
}

/** What the menu says after it worked; `closes` when the chat on screen is no longer one I am looking at. */
export function doneFor(k: ChatAct, f: ChatFacts): { words: string; closes: boolean; undo?: Call } {
  const thread = { threadId: f.threadId };
  const ch = { channelId: f.channelId };
  switch (k) {
    case 'delete':
      return { words: 'Chat deleted.', closes: true, undo: { act: 'restore', input: thread } };
    case 'archive':
      return { words: 'Archived. It left your list; an @mention brings it back.', closes: true, undo: { act: 'unarchive', input: thread } };
    case 'closechannel':
      return { words: 'Channel archived.', closes: true, undo: { act: 'unarchiveChannel', input: ch } };
    case 'leave':
      return { words: f.channelId ? 'You left this channel.' : 'You left this chat.', closes: true };
    case 'channel':
      return { words: 'It is a channel now. This chat links to it.', closes: false };
    case 'join':
      return { words: 'You joined.', closes: false };
    case 'add':
      return { words: f.project ? 'Added to the project.' : 'Added.', closes: false };
    case 'remove':
      return { words: 'Removed.', closes: false };
    default:
      return { words: 'Renamed.', closes: false };
  }
}
