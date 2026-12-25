// Making or joining a channel from a chat's menu: which channels are offered, what a new one is called, and what a refusal says. Phone and computer draw it their own way.
export const MAX_NAME = 80;
export type Visibility = 'public' | 'invite';

/** What a name becomes as a channel: lower case, words joined by a dash, nothing but letters, digits and dashes ("Rivera Intake!" is rivera-intake). */
export function slugOf(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, MAX_NAME)
    .replace(/-+$/, '');
}

export interface OpenChannel {
  channelId: string;
  threadId: string;
  name: string;
}

export interface ChannelPick {
  /** Public channels this person is not in, newest first; null until they are read. */
  list: OpenChannel[] | null;
  /** Whether this person may make one. */
  make: boolean;
  visibility: Visibility;
  /** One key for each opening, so a second press after a lost answer makes the same channel. */
  key: string;
}

export const newPick = (make: boolean): ChannelPick => ({ list: null, make, visibility: 'public', key: `channels.create:${globalThis.crypto.randomUUID()}` });

interface Row {
  channelId: string;
  mainThreadId: string;
  name: string;
  visibility: string;
  archived?: boolean;
  createdAt?: number;
  members?: { id: string }[];
}

export function joinableFrom(raw: unknown, me: string): OpenChannel[] {
  const rows = (raw as { channels?: Row[] } | null)?.channels ?? [];
  return rows
    .filter((c) => c.visibility === 'public' && !c.archived && !(c.members ?? []).some((m) => m.id === me))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .map((c) => ({ channelId: c.channelId, threadId: c.mainThreadId, name: c.name }));
}

/** What this person may do with channels. A server that lists no permissions keeps the say to itself. */
export interface ChannelRights {
  /** Whether the line is shown at all: a guest sees only what they were added to. */
  any: boolean;
  make: boolean;
}

export function rightsFrom(who: unknown): ChannelRights {
  const w = (who ?? {}) as { roles?: string[]; permissions?: string[] };
  if (w.roles?.includes('guest')) return { any: false, make: false };
  return { any: true, make: !w.permissions || w.permissions.includes('channels.create') };
}

export const createInput = (p: ChannelPick, name: string): Record<string, unknown> => ({ name: slugOf(name), visibility: p.visibility, idempotencyKey: p.key });

export function channelError(e: unknown): string {
  const x = e as { code?: string; message?: string; sentence?: string; error?: { code?: string; message?: string }; cause?: { message?: string } } | null;
  const code = x?.error?.code ?? x?.code ?? '';
  const message = `${x?.error?.message ?? x?.message ?? ''} ${x?.cause?.message ?? ''}`;
  if (/already exists|taken|duplicate/i.test(message) || /duplicate/.test(code)) return 'That name is taken';
  if (code.startsWith('permission')) return 'You cannot create channels here';
  return x?.sentence ?? 'Could not do that. Try again';
}

export const VISIBILITY: { k: Visibility; label: string; words: string }[] = [
  { k: 'public', label: 'Public', words: 'Anyone in the Space can find it and join' },
  { k: 'invite', label: 'Invite only', words: 'Only the people you add can see it' },
];
