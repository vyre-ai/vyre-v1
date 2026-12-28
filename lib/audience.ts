// Who reads a chat: its audience. One rule for every place that puts something into a chat other people read (memory recall and every memory tool, an agent's answer): content goes in only
// when every person who reads the chat may read the content too.
//
//   a private chat, an Ask pane, a helper, a run    its starter and members, and those of the chat it hangs under
//   the Ask behind a record comment (recordId set)   the whole Space: its answer posts as a comment on the record, which the record's readers see
//   an invite-only channel and its threads          the channel's members
//   a public channel and its threads                the whole Space (`space`), with the members who are in it now as `people`
//   a chat open to its whole project                its people, and everybody who sees the project (`project`)
//   a chat that cannot be read                      the whole Space: nothing private goes in unless it is known to be safe
//
// `within(inner, outer)`: everyone who reads `inner` also reads `outer`. Memory kept for a channel's people (outer) may come back in a chat (inner) only when it holds.

export interface Audience {
  /** Anyone in the Space may read it (a public channel, or a chat that could not be read). */
  space: boolean;
  /** The people in it now. For a Space-wide audience, those who are present. */
  people: readonly string[];
  /** Everybody who sees this project reads it too (a chat open to its project). Who that is, only the door knows. */
  project?: string;
  /** The public channel it is, or hangs under. Whoever may open that reads it: everybody in the company, but not a guest of some other chat. */
  channel?: string;
  /** An answer from here lands as a comment on this record. It counts as read by the whole company, but whoever reads it there can open the record. */
  record?: string;
  /** It is, or hangs under, an invite-only channel: closed whoever is in it now, also when that is one person. */
  invite?: true;
  /** A fact kept for a place (rule 1): the chat it was learned in. Who may read it is whoever may open that chat NOW, not who could when it was written. */
  live?: string;
  /** For memory kept for a place: when it was learned there; and, read live from the place, its kind, who started it and when it first had a second person. */
  at?: number;
  kind?: string;
  starter?: string;
  sharedAt?: number;
}

/** The widest audience: a chat nobody could read is treated as the Space's. */
export const SPACE_WIDE: Audience = { space: true, people: [] };

/** Does everyone who reads `inner` also read `outer`? */
export function within(inner: Audience, outer: Audience): boolean {
  if (outer.space) return true;
  if (inner.space || (inner.project !== undefined && inner.project !== outer.project)) return false;
  return inner.people.every((p) => outer.people.includes(p));
}

/** Does anyone besides `me` read it? */
export const othersRead = (a: Audience, me: string): boolean =>
  a.space || a.project !== undefined || a.people.some((p) => p !== me);

/** May the chat hold words that not everybody may read? A chat that cannot be looked up (its person was taken out mid-turn) counts as closed, never as everybody's. */
export const mayBeClosed = (a: Audience, me: string): boolean => a === SPACE_WIDE || (!a.space && (a.invite === true || othersRead(a, me)));

/** Is it known that people besides me read this chat? Never true for a chat that cannot be looked up. */
export const readByOthers = (a: Audience, me: string): boolean => a !== SPACE_WIDE && (a.space || othersRead(a, me));

/** A stored audience (memory kept for a channel's people): the people as JSON, or null when it is open to the Space. */
export function audienceText(a: Audience): string | null {
  return a.space ? null : JSON.stringify({ people: [...new Set(a.people)].sort() });
}

/** The stored form of memory kept for a place: it always names the place's chat, and never reads as open to the Space, so a place that narrows later narrows its memory with it. */
export function placeAudienceText(a: Audience, threadId: string, at?: number): string {
  return JSON.stringify({ people: [...new Set(a.people)].sort(), live: threadId, ...(at !== undefined ? { at } : {}) });
}

export function audienceFrom(text: unknown): Audience | null {
  if (typeof text !== "string" || text === "") return null;
  try {
    const v = JSON.parse(text) as { people?: unknown; live?: unknown; at?: unknown };
    if (typeof v.live === "string" && v.live !== "")
      return {
        space: false,
        people: Array.isArray(v.people) ? v.people.filter((p): p is string => typeof p === "string") : [],
        live: v.live,
        ...(typeof v.at === "number" ? { at: v.at } : {}),
      };
    return Array.isArray(v.people)
      ? { space: false, people: v.people.filter((p): p is string => typeof p === "string") }
      : null;
  } catch {
    return { space: false, people: [] };
  } // a row that cannot be read is kept for nobody
}

type Call = (cap: string, input: unknown) => Promise<unknown>;
interface Member {
  kind?: string;
  id?: string;
}
interface Agent {
  agentId?: string;
}
interface ThreadOut {
  threadId?: string;
  kind?: string;
  starter?: string;
  channelId?: string;
  parentThreadId?: string;
  recordId?: string;
  projectId?: string;
  reach?: string;
  closedAt?: number;
  members?: Member[];
  agents?: Agent[];
}
interface ChannelOut {
  visibility?: string;
  members?: Member[];
  agents?: Agent[];
}

/** What one read of a chat says: the audience memory uses, and every reader by id, people and agents together. */
export interface ChatRead {
  audience: Audience;
  /** People and agents known to read the chat, by id. */
  readers: readonly string[];
  /** The chat's own answer when it was found; undefined when it could not be read. */
  thread: { threadId?: string; closedAt?: number } | undefined;
}

/**
 * An Ask whose answer posts into a shared place: a record comment Ask (records.comments starts it with recordId set) answers with a comment on the record. Its one member is the person who was
 * mentioned, but record readers read what it writes, so it is as wide as the Space. An Ask pane opened on a record from the screen (scopeType record, no recordId) stays private.
 */
const postsShared = (t: ThreadOut): boolean => t.kind === "ask" && typeof t.recordId === "string" && t.recordId !== "";

function addThreadReaders(t: ThreadOut, people: Set<string>, readers: Set<string>): void {
  if (t.starter?.startsWith("usr_")) {
    people.add(t.starter);
    readers.add(t.starter);
  }
  for (const m of t.members ?? []) {
    if (typeof m.id !== "string" || m.id === "") continue;
    if (m.kind === "person") {
      people.add(m.id);
      readers.add(m.id);
    } else if (m.kind === "agent") readers.add(m.id);
  }
  for (const a of t.agents ?? []) if (typeof a.agentId === "string" && a.agentId !== "") readers.add(a.agentId);
}

function addChannelReaders(ch: ChannelOut, people: Set<string>, readers: Set<string>): void {
  for (const m of ch.members ?? []) {
    if (typeof m.id !== "string" || m.id === "") continue;
    if (m.kind === "person") {
      people.add(m.id);
      readers.add(m.id);
    } else if (m.kind === "agent") readers.add(m.id);
  }
  for (const a of ch.agents ?? []) if (typeof a.agentId === "string" && a.agentId !== "") readers.add(a.agentId);
}

/**
 * Who reads a chat: the one rule for memory, the answer check and forwarding. Read as the caller (who is in it, so may read it). Anything that
 * cannot be read makes it Space-wide and leaves the thread unknown. `readers` adds the agents who read it too.
 */
export async function chatReadership(call: Call, threadId: string): Promise<ChatRead> {
  let initial: ThreadOut | undefined;
  try {
    const raw = ((await call("threads.get", { threadId })) as { thread?: ThreadOut }).thread;
    if (!raw || (typeof raw.threadId === "string" && raw.threadId !== threadId)) {
      return { audience: SPACE_WIDE, readers: [], thread: undefined };
    }
    initial = raw;
    const people = new Set<string>();
    const readers = new Set<string>();
    let t = raw;
    addThreadReaders(t, people, readers);
    if (postsShared(t)) {
      return { audience: { space: true, people: [...people], record: t.recordId! }, readers: [...readers], thread: initial };
    }
    for (let i = 0; i < 8 && t.parentThreadId && !t.channelId; i++) {
      const up = ((await call("threads.get", { threadId: t.parentThreadId })) as { thread?: ThreadOut }).thread;
      if (!up) return { audience: SPACE_WIDE, readers: [], thread: initial };
      t = up;
      addThreadReaders(t, people, readers);
      if (postsShared(t)) {
        return { audience: { space: true, people: [...people], record: t.recordId! }, readers: [...readers], thread: initial };
      }
    }
    if (t.channelId || t.kind === "channel") {
      if (!t.channelId) return { audience: { space: true, people: [...people] }, readers: [...readers], thread: initial };
      const ch = ((await call("channels.get", { channelId: t.channelId })) as { channel?: ChannelOut }).channel;
      if (!ch) return { audience: SPACE_WIDE, readers: [], thread: initial };
      addChannelReaders(ch, people, readers);
      const audience: Audience =
        ch.visibility === "invite" ? { space: false, people: [...people], invite: true } : { space: true, people: [...people], channel: t.channelId };
      return { audience, readers: [...readers], thread: initial };
    }
    const open = t.kind === "chat" && t.projectId !== undefined && t.reach === "project" ? t.projectId : undefined;
    return {
      audience: { space: false, people: [...people], ...(open !== undefined ? { project: open } : {}) },
      readers: [...readers],
      thread: initial,
    };
  } catch {
    return { audience: SPACE_WIDE, readers: [], thread: initial };
  }
}

/** The audience of a chat, read as the caller (who is in it, so may read it). Anything that cannot be read makes it Space-wide. */
export async function chatAudience(call: Call, threadId: string): Promise<Audience> {
  return (await chatReadership(call, threadId)).audience;
}

/**
 * Who may open a place's chat right now, for reading memory kept in it. Unlike chatAudience this fails closed: a chat the caller cannot open (or that is gone) answers null, so nobody reads
 * its memory through it. A person who may not open the place is the common case, not an error.
 */
export async function placeAudience(call: Call, threadId: string): Promise<Audience | null> {
  let t: (ThreadOut & { threadId?: string; kind?: string; sharedAt?: number }) | undefined;
  try {
    t = (
      (await call("threads.get", { threadId })) as {
        thread?: ThreadOut & { threadId?: string; kind?: string; sharedAt?: number };
      }
    ).thread;
    // the answer must be about the place asked for: a lookup that came back as some other chat is no proof the caller may open this one
    if (!t || t.threadId !== threadId) return null;
  } catch {
    return null;
  }
  const a = await chatAudience(call, threadId);
  return {
    ...a,
    ...(t.kind ? { kind: t.kind } : {}),
    ...(t.starter ? { starter: t.starter } : {}),
    ...(typeof t.sharedAt === "number" ? { sharedAt: t.sharedAt } : {}),
  };
}
