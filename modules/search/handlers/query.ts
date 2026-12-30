// The read side of the search module (spec b11, ARCH 9): Cmd-K's server half. One query is answered from the full text index and the vectors, then every candidate is passed through
// `authorize` as the asker, so a row the asker cannot read never appears (and a private row is not here to find). 1-2 characters are type-ahead, newest first; from three
// characters BM25 ranks every match (title over body); semantic and hybrid fuse the vector ranks with the full text ranks and recency. Also here: Recent, Related, the > actions
// and `mergeHits`, which the client uses to put the server's answer after the local one.
import {
  DIM,
  LABELS,
  askerOf,
  docOf,
  embed,
  ensure,
  ftsSeqOf,
  matchText,
  rowsOf,
  scrubHidden,
  str,
  loadVectors,
  wordsOf,
} from "../projections.ts";
import type { DocRow, Kind, SearchCtx } from "../projections.ts";
import { agentBound } from "../../../lib/redact.ts";
import { fieldWords } from "../fields.ts";
import { WATCHED, indexEventOf, targetsOf } from "../watched.ts";

export interface Hit {
  kind: Kind;
  id: string;
  title: string;
  /** For a record: the record type it belongs to, so a caller can read that type's schema. */
  recordType?: string;
  snippet?: string;
  path?: string;
  /** For a chat hit: the message that was found, so the chat opens there. */
  messageId?: string;
  link: string;
  label?: (typeof LABELS)[number];
  score: number;
  updatedAt?: number;
}

/**
 * Federated providers: a module that keeps its own search over private content answers the query itself, through its own capability called as the asker, so its rows never enter
 * this index and its own access rule decides what comes back (notes: the asker's own notes and those shared with them; an agent, only what everyone in its chat may read).
 * Their hits follow the indexed hits on the first page. A provider that fails or is missing leaves the answer as it was.
 */
export interface Federated {
  kind: Kind;
  cap: string;
  /** What to send the capability, when it is not `{ q, limit }`. */
  input?(q: string): Record<string, unknown>;
  /** How many found hits this provider may add on its own (not just what the capability was asked for). */
  limit?: number;
  hits(out: unknown, q: string, ctx?: SearchCtx): Omit<Hit, "score">[];
}
type AgentHit = { agentId?: string; name?: unknown; role?: unknown; updatedAt?: unknown };
type FolderHit = { folderId?: string; name?: unknown; path?: unknown; updatedAt?: unknown };
type ChatHit = { threadId?: string; messageId?: unknown; snippet?: unknown; at?: unknown; thread?: { kind?: string; title?: unknown } };
type OldChatHit = { conversationId?: unknown; title?: unknown; snippet?: unknown; messageId?: unknown; messageAt?: unknown; importedAt?: unknown };
type PostHit = { postId?: unknown; body?: unknown; more?: unknown; createdAt?: unknown; latest?: { body?: unknown; more?: unknown }[] };
type NoteHit = { noteId?: unknown; title?: unknown; snippet?: unknown; updatedAt?: unknown };
type TitledHit = { id?: string; projectId?: string; title?: unknown; summary?: unknown; outcome?: unknown; updatedAt?: unknown };
/** The message a found chat opens at. Somebody who types a channel's name wants the channel, not an old message that holds those letters. Only a channel has a name of its own: other chats are named after their first words. */
function messageFor(h: ChatHit, q: string): string | undefined {
  const bare = (s: string): string => s.trim().replace(/^#/, "").toLowerCase();
  if (h.thread?.kind === "channel" && typeof h.thread.title === "string" && bare(h.thread.title) === bare(q)) return undefined;
  return typeof h.messageId === "string" ? h.messageId : undefined;
}
/** Every typed word is in the title or the summary, as the agents provider matches. */
function namedIn(x: TitledHit, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${typeof x.title === "string" ? x.title : ""} ${typeof x.summary === "string" ? x.summary : ""}`.toLowerCase();
  return words.length > 0 && words.every((w) => hay.includes(w));
}
/** A post has no title: its first line stands for it, and the words around what was typed say why it was found (in the post, or in one of its latest answers). */
function postHit(p: PostHit, q: string): Omit<Hit, "score"> {
  const texts = [p, ...(p.latest ?? [])].flatMap((x) => [x.body, x.more]).filter((t): t is string => typeof t === "string" && t.trim() !== "");
  const first = (typeof p.body === "string" ? p.body : "").trim().split("\n")[0]!;
  // short enough that "Forum post" still reads beside it, and cut between words
  const cut = first.slice(0, POST_TITLE + 1).replace(/\s+\S*$/, "");
  const title = first.length > POST_TITLE ? `${(cut || first).slice(0, POST_TITLE)}…` : first || "Forum post";
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  let snippet = "";
  for (const t of texts) {
    const flat = t.replace(/\s+/g, " ").trim();
    const at = words.map((w) => flat.toLowerCase().indexOf(w)).find((i) => i >= 0);
    if (at === undefined) continue;
    // from the start of a word, so the line does not begin with half of one
    const from = at > 40 ? flat.indexOf(" ", at - 40) + 1 : 0;
    snippet = `${from > 0 ? "…" : ""}${flat.slice(from, from + 120)}${from + 120 < flat.length ? "…" : ""}`;
    break;
  }
  return {
    kind: "post",
    id: p.postId as string,
    title,
    ...(snippet && snippet !== title ? { snippet } : {}),
    link: `vyre://post/${p.postId as string}`,
    ...(typeof p.createdAt === "number" ? { updatedAt: p.createdAt } : {}),
  };
}
const POST_TITLE = 48;
type LetterHit = { id?: string; subject?: string; snippet?: string; from?: { address?: string; name?: string }; sentAt?: number };
function letterHit(m: LetterHit): Omit<Hit, "score"> {
  const who = m.from?.name || m.from?.address || "";
  const line = [who, m.snippet].filter(Boolean).join(": ");
  return { kind: "inbox", id: m.id as string, title: m.subject || "No subject", ...(line ? { snippet: line } : {}), link: `vyre://mail/${m.id as string}`, ...(typeof m.sentAt === "number" ? { updatedAt: m.sentAt } : {}) };
}
export const FEDERATED: readonly Federated[] = [
  {
    kind: "note",
    cap: "notes.search",
    hits: (out) =>
      ((out as { notes?: NoteHit[] } | null)?.notes ?? [])
        .filter((n) => typeof n.noteId === "string")
        .map((n) => ({
          kind: "note" as const,
          id: n.noteId as string,
          title: typeof n.title === "string" && n.title ? n.title : "Untitled note",
          ...(typeof n.snippet === "string" && n.snippet ? { snippet: n.snippet } : {}),
          link: `vyre://note/${n.noteId as string}`,
          ...(typeof n.updatedAt === "number" ? { updatedAt: n.updatedAt } : {}),
        })),
  },
  {
    // a folder is found by its name, an empty one too: files.folder.search answers as the asker, so a folder they may not view is not found. An agents home is Vyres own working set, as for its files.
    kind: "folder",
    cap: "files.folder.search",
    input: (q) => ({ q, limit: 50 }),
    hits: (out, _q, ctx) =>
      ((out as { folders?: FolderHit[] } | null)?.folders ?? [])
        .filter((f) => typeof f.folderId === "string" && typeof f.name === "string" && (ctx?.principal.kind === "agent" || !String(f.path).startsWith("Agents/")))
        .map((f) => ({
          kind: "folder" as const,
          id: f.folderId as string,
          title: f.name as string,
          ...(typeof f.path === "string" ? { path: f.path } : {}),
          link: `vyre://folder/${f.folderId as string}`,
          ...(typeof f.updatedAt === "number" ? { updatedAt: f.updatedAt } : {}),
        })),
  },
  {
    // the agents the SEARCHER can see: their own (even unshared or private: the service may not read those, so the index never holds them) and the ones shared with them. agents.list is that person's own read, so
    // exactly what they may open is what they find. An agent that is also in the index is shown once (federated() drops the repeat).
    kind: "agent",
    cap: "agents.list",
    input: () => ({ limit: 200 }),
    hits: (out, q) => {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      return ((out as { agents?: AgentHit[] } | null)?.agents ?? [])
        .filter((a) => typeof a.agentId === "string")
        .filter((a) => {
          const hay =
            `${typeof a.name === "string" ? a.name : ""} ${typeof a.role === "string" ? a.role : ""}`.toLowerCase();
          return words.length > 0 && words.every((w) => hay.includes(w));
        })
        .map((a) => ({
          kind: "agent" as const,
          id: a.agentId as string,
          title: typeof a.name === "string" && a.name ? a.name : "Agent",
          ...(typeof a.role === "string" && a.role ? { snippet: a.role } : {}),
          link: `vyre://agent/${a.agentId as string}`,
          ...(typeof a.updatedAt === "number" ? { updatedAt: a.updatedAt } : {}),
        }));
    },
  },
  {
    // goals and projects are found by their words in the asker's own lists (goals.list and projects.list answer as the asker, so exactly what they may open is what they find); their words are not in the shared index
    kind: "goal",
    cap: "goals.list",
    input: () => ({ scope: "all" }),
    hits: (out, q) =>
      ((out as { goals?: TitledHit[] } | null)?.goals ?? [])
        .filter((g) => typeof g.id === "string" && namedIn(g, q))
        .map((g) => ({
          kind: "goal" as const,
          id: g.id as string,
          title: typeof g.title === "string" && g.title ? g.title : "Goal",
          link: `vyre://goal/${g.id as string}`,
          ...(typeof g.updatedAt === "number" ? { updatedAt: g.updatedAt } : {}),
        })),
  },
  {
    kind: "project",
    cap: "projects.list",
    input: () => ({ limit: 200 }),
    hits: (out, q) =>
      ((out as { projects?: TitledHit[] } | null)?.projects ?? [])
        .filter((p) => typeof p.projectId === "string" && namedIn(p, q))
        .map((p) => ({
          kind: "project" as const,
          id: p.projectId as string,
          title: typeof p.title === "string" && p.title ? p.title : "Project",
          ...(typeof p.summary === "string" && p.summary ? { snippet: p.summary } : {}),
          link: `vyre://project/${p.projectId as string}`,
        })),
  },
  {
    // Said words, in any chat or channel, answered by chat.search as the asker, so exactly the people who can open one can find it. A private chat is in no index, and the index holds a channel without its message ids and not all of its words.
    kind: "chat",
    cap: "chat.search",
    // by the words: comparing by meaning scores up to 200 messages and takes seconds, and this runs on every letter typed
    // more messages than lines: one busy chat must not take every place
    input: (q) => ({ q, limit: CHAT_MESSAGES, mode: "keyword" }),
    hits: (out, q) => {
      const seen = new Set<string>();
      const list: Omit<Hit, "score">[] = [];
      for (const h of ((out as { hits?: ChatHit[] } | null)?.hits ?? []).filter((x) => typeof x.threadId === "string")) {
        if (seen.has(h.threadId!)) continue;
        seen.add(h.threadId!);
        list.push({
          kind: "chat" as const,
          id: h.threadId!,
          title: typeof h.thread?.title === "string" && h.thread.title ? h.thread.title : "Chat",
          ...(typeof h.snippet === "string" && h.snippet ? { snippet: h.snippet } : {}),
          link: `vyre://thread/${h.threadId}`,
          ...(messageFor(h, q) !== undefined ? { messageId: messageFor(h, q)! } : {}),
          ...(typeof h.at === "number" ? { updatedAt: h.at } : {}),
        });
      }
      return list;
    },
  },
  {
    // Chats that came over from other tools are private history: sessions.list answers as the asker, so only the owner of a Personal Space finds them, with the sentence that matched and the message to open at.
    kind: "chat",
    cap: "sessions.list",
    limit: 20,
    input: (q) => ({ q: q.slice(0, 200), limit: 20 }),
    hits: (out) => {
      const list = ((out as { sessions?: OldChatHit[] } | null)?.sessions ?? []).filter((x) => typeof x.conversationId === "string");
      const at = (x: OldChatHit): number => (typeof x.messageAt === "number" ? x.messageAt : typeof x.importedAt === "number" ? x.importedAt : 0);
      return list
        .sort((a, b) => at(b) - at(a))
        .map((x) => ({
          kind: "chat" as const,
          id: x.conversationId as string,
          title: typeof x.title === "string" && x.title ? x.title : "Imported chat",
          ...(typeof x.snippet === "string" && x.snippet ? { snippet: x.snippet } : {}),
          link: `vyre://imported/${x.conversationId as string}`,
          ...(typeof x.messageId === "string" ? { messageId: x.messageId } : {}),
          ...(typeof x.messageAt === "number" ? { updatedAt: x.messageAt } : typeof x.importedAt === "number" ? { updatedAt: x.importedAt } : {}),
        }));
    },
  },
  {
    // Forum posts are never in the shared index: forum.feed answers as the asker, so a post for one person, one project or some people is found by exactly those who may read it
    kind: "post",
    cap: "forum.feed",
    input: (q) => ({ q: q.slice(0, 200), limit: FEDERATED_LIMIT }),
    hits: (out, q) => ((out as { posts?: PostHit[] } | null)?.posts ?? []).filter((p) => typeof p.postId === "string").map((p) => postHit(p, q)),
  },
  {
    // Letters are never in the shared index: mail.message.search answers as the asker, so exactly the mail they may open is what they find
    kind: "inbox",
    cap: "mail.message.search",
    input: (q) => ({ q: q.slice(0, 200), limit: FEDERATED_LIMIT }),
    hits: (out) => ((out as { messages?: LetterHit[] } | null)?.messages ?? []).filter((m) => typeof m.id === "string").map(letterHit),
  },
];
const FEDERATED_LIMIT = 5;
/** How many found messages chat.search is asked for. */
const CHAT_MESSAGES = 30;

async function federated(ctx: SearchCtx, input: QueryInput, have: ReadonlyMap<string, Hit>): Promise<Hit[]> {
  if (input.cursor !== undefined && input.cursor !== "0") return [];
  if (input.recordType || input.folderId || !input.q.trim()) return [];
  const out: Hit[] = [];
  for (const p of FEDERATED) {
    if (input.types && input.types.length > 0 && !input.types.includes(p.kind)) continue;
    try {
      const lim = p.limit ?? FEDERATED_LIMIT;
      const found = p.hits(await ctx.call(p.cap, p.input ? p.input(input.q) : { q: input.q, limit: lim }), input.q, ctx);
      // the line the index already has stays, and learns which message was found
      for (const h of found) {
        const line = have.get(`${h.kind}:${h.id}`);
        if (line && h.messageId !== undefined) line.messageId = h.messageId;
      }
      // what a provider answers with is held to the goal rule too (a goal's folder, found by its name)
      const got = found.filter((h) => !have.has(`${h.kind}:${h.id}`) && ctx.goalShut?.(h.id) !== true).slice(0, lim);
      got.forEach((h, i) => out.push({ ...h, score: 1 / (RRF + i) }));
    } catch {
      ctx.log.warn("search provider did not answer", { cap: p.cap });
    }
  }
  await placeLines(ctx, input.q, [...have.values()]);
  return out;
}

/** chat.search looks in the chats the asker joined. A line the index found elsewhere (an open channel, replies under a message) asks that one chat which message it was; chat.search refuses a chat the asker may not open. */
async function placeLines(ctx: SearchCtx, q: string, lines: readonly Hit[]): Promise<void> {
  for (const line of lines.filter((h) => h.kind === "chat" && h.messageId === undefined).slice(0, FEDERATED_LIMIT)) {
    try {
      const got = (await ctx.call("chat.search", { q, threadId: line.id, limit: 1, mode: "keyword" })) as { hits?: ChatHit[] } | null;
      const found = got?.hits?.[0] ? messageFor(got.hits[0], q) : undefined;
      if (found !== undefined) line.messageId = found;
    } catch {
      ctx.log.warn("search could not place a line at its message", { threadId: line.id });
    }
  }
}

/** A query whose longest word has this many characters or fewer is type-ahead: newest first, an early-stopped index scan. */
export const SHORT_QUERY = 2;
const RRF = 60;
/** A vector at or under this cosine is not counted as about the query. The spec gives no figure (ARCH 6.9 says only that hybrid search fuses BM25, cosine and recency), so this is the module's own, kept small. */
const MIN_COSINE = 0.05;
/** A document found only by meaning (it does not hold the typed words) needs a clearly close vector to be listed at all: a weak one reads as a result that does not match what was typed (owner's walk, 15 Nov). */
const MIN_COSINE_ALONE = 0.2;
const MIN_CANDIDATES = 120;
const MAX_CANDIDATES = 600;
const SAFE = /^[A-Za-z0-9_.-]+$/;

const quoted = (s: string): string => `"${s.replaceAll('"', "")}"`;

/** May the asker see this document? The kernel decides, on the resource the document belongs to. */
function visible(ctx: SearchCtx, d: DocRow): boolean {
  return ctx.authorize({ perm: null, level: "view" }, { type: d.resType, id: d.resId }).effect === "allow";
}

/**
 * The kernel's view grant covers a whole Space, but a chat is the people in it: an invite-only channel's text is not for a manager who was not invited. So a chat or channel document also has to be one
 * the asker can open through the chat module's own rule (the same answer chat gives when they press it), asked as the asker. Anything else that says no, or fails, is not shown.
 */
/** An agent's own home in Files (Agents/<name>/: AGENT.md, MAP.md, agent.toml and what the template put there) is Vyre's working set for the agent, not a firm's document: a person's search never offers it (client walk, 11 Nov 2026). */
export const inAgentHome = (d: Pick<DocRow, "kind" | "path">): boolean =>
  d.kind === "file" && d.path !== null && d.path.startsWith("Agents/");

async function readable(ctx: SearchCtx, d: DocRow, seen: Map<string, boolean> = new Map()): Promise<boolean> {
  if (ctx.principal.kind !== "agent" && inAgentHome(d)) return false;
  if (!visible(ctx, d) || ctx.goalShut?.(d.id) === true || (d.resId !== null && ctx.goalShut?.(d.resId) === true)) return false;
  if (d.kind !== "chat" && d.kind !== "channel") return true;
  const k = `${d.kind}:${d.id}`;
  const known = seen.get(k);
  if (known !== undefined) return known;
  let ok = false;
  try {
    if (d.kind === "chat") await ctx.call("chat.messages.list", { threadId: d.id, limit: 1 });
    else await ctx.call("channels.get", { channelId: d.id });
    ok = true;
  } catch {
    ok = false;
  }
  seen.set(k, ok);
  return ok;
}

// ---- Redaction for AI: what an agent's search sees

/**
 * A person's search reads the index as it is. An agent-bound caller (an agent, or a person's turn run by an agent: Ask, MCP, the engine) sees a file with a redaction layer only as an agent may
 * read it: its title, path and body from search_agent_docs, a file agents may not see not at all, and a match only when every typed word is in that text (the full text index and the vectors were
 * built from the whole file, so a redacted word or a meaning near it would otherwise find it).
 */
interface AgentDoc {
  title: string;
  path: string | null;
  body: string;
  withheld: boolean;
}
type AgentDocs = Map<number, AgentDoc> | null;

function agentDocs(ctx: SearchCtx, ns: readonly number[]): AgentDocs {
  if (!agentBound(ctx)) return null;
  const out = new Map<number, AgentDoc>();
  for (let i = 0; i < ns.length; i += 400) {
    const chunk = ns.slice(i, i + 400).filter((n) => Number.isInteger(n));
    if (chunk.length === 0) continue;
    for (const r of rowsOf(ctx.db, `SELECT * FROM search_agent_docs WHERE n IN (${chunk.join(",")})`)) {
      out.set(Number(r["n"]), {
        title: str(r["title"]),
        path: r["path"] === null ? null : str(r["path"]),
        body: str(r["body"]),
        withheld: Number(r["withheld"]) === 1,
      });
    }
  }
  return out;
}

/** The document as this caller may see it: itself for a person, the agent's view for an agent-bound caller, null when agents may not see it. */
function asSeen(ctx: SearchCtx, d: DocRow, agent: AgentDocs): DocRow | null {
  // the records of a type whose entries the one-time scrub of removed-field text has not yet read again are not shown (handlers/scrub.ts)
  if (d.kind === "record" && d.recordType !== null && scrubHidden(ctx.db, d.recordType)) return null;
  const a = agent?.get(d.n);
  if (!a) return d;
  if (a.withheld) return null;
  return { ...d, title: a.title, path: a.path, body: a.body };
}

/** The field keys of a record type, asked of the schema once per type for a call (the memo is the call's). Empty when the schema cannot be read: the record is then read and rebuilt, never shown whole.
 * Known limit: these are the type's CURRENT fields. A field the type has retired is not asked about, so a hit whose document words still hold a retired field that a grant hides passes the fast path with
 * those words (records.get hides keys that have no label, the check here does not). Closed in rc.44: the fast path also asks for "*" (every field, retired ones too), so a grant that hides any field sends the hit to the rebuild. */
const typeKeys = new WeakMap<object, Map<string, string[]>>();
async function fieldKeys(ctx: SearchCtx, type: string, memo: Map<string, DocRow | null>): Promise<string[]> {
  let per = typeKeys.get(memo);
  if (!per) typeKeys.set(memo, (per = new Map()));
  const had = per.get(type);
  if (had) return had;
  let keys: string[] = [];
  try {
    const t = (await ctx.call("schema.types.get", { type })) as { type?: { fields?: Array<{ key?: unknown }> } };
    keys = (t.type?.fields ?? []).map((f) => (typeof f.key === "string" ? f.key : "")).filter((k) => k !== "");
  } catch {
    keys = [];
  }
  per.set(type, keys);
  return keys;
}

/**
 * A record as this caller may read it. The index holds the words of every field, but a grant can hide fields from a person (conditions.hiddenFields): the record itself comes back to them without those
 * fields (records.get, asked as the caller), and so must its search hit. The text of the document is rebuilt from the fields the caller gets, so a hidden value neither finds the record nor shows in its
 * snippet; a hit that matches only on a hidden word is dropped by the callers (the document is not the one the index holds). A record with nothing hidden is the document itself, and costs one read.
 * When the read fails, the document is withheld rather than shown whole.
 */
async function fieldsSeen(ctx: SearchCtx, d: DocRow, memo: Map<string, DocRow | null>): Promise<DocRow | null> {
  const key = `record:${d.id}`;
  const had = memo.get(key);
  if (had !== undefined) return had;
  // The common case costs nothing per hit: the kernel is asked once, in process, whether this caller may see every field of this type on this record (a hidden field or a label above their ceiling says no).
  // Only a record with something hidden for this caller is read and rebuilt.
  const keys = d.recordType ? await fieldKeys(ctx, d.recordType, memo) : [];
  if (
    keys.length > 0 &&
    ctx.authorize({ perm: null, level: "view", fields: [...keys, "*"] }, { type: d.resType, id: d.resId }).effect ===
      "allow"
  ) {
    memo.set(key, d);
    return d;
  }
  let out: DocRow | null = null;
  try {
    const got = (await ctx.call("records.get", {
      recordId: d.id,
      ...(d.recordType ? { type: d.recordType } : {}),
    })) as { record?: { fields?: Record<string, unknown> } };
    const fields = got.record?.fields ?? {};
    // the title field is the one whose value is the title; when no visible field holds it, the title itself was hidden
    const titleKey =
      Object.entries(fields).find(([, v]) => typeof v === "string" && v.slice(0, 300) === d.title)?.[0] ?? "";
    const body = fieldWords(fields, titleKey);
    if (titleKey !== "" && body === d.body) out = d;
    else if (titleKey !== "") out = { ...d, body };
    else {
      const first = Object.values(fields).find((v): v is string => typeof v === "string" && v.length > 0);
      out = { ...d, title: (first ?? d.id).slice(0, 300), body: fieldWords(fields, "") };
    }
  } catch {
    out = null;
  }
  memo.set(key, out);
  return out;
}

/**
 * A room that gained a person (a channel or thread with a later join) is read by an agent only from the last join on: what was said before was not said to the people there now, and an agent's
 * answer is read by all of them. The index holds the whole text of the room, so for an agent-bound caller the text is read again from the messages after the cut, and a hit that matches only
 * words from before it is dropped. A person searching their own history is not cut here.
 */
async function afterJoin(ctx: SearchCtx, d: DocRow, memo: Map<string, DocRow | null>): Promise<DocRow | null> {
  if (d.kind === "record") return fieldsSeen(ctx, d, memo);
  if (d.kind !== "chat" || !agentBound(ctx)) return d;
  const had = memo.get(d.id);
  if (had !== undefined) return had;
  let out: DocRow | null = null;
  try {
    const th = (
      (await ctx.call("threads.get", { threadId: d.id })) as { thread?: { joinedAt?: Record<string, unknown> } }
    ).thread;
    const joins = Object.values(th?.joinedAt ?? {}).filter((x): x is number => typeof x === "number");
    if (joins.length === 0) out = d;
    else {
      const cut = Math.max(...joins);
      const m = (await ctx.call("chat.messages.list", { threadId: d.id, limit: 200 })) as {
        messages?: Array<{ body?: unknown; enc?: unknown; createdAt?: unknown }>;
      };
      const body = (m.messages ?? [])
        .filter((x) => Number(x.enc) !== 2 && Number(x.createdAt ?? 0) >= cut)
        .map((x) => (typeof x.body === "string" ? x.body : ""))
        .filter((t) => t.length > 0)
        .join("\n");
      out = body === "" ? null : { ...d, body };
    }
  } catch {
    out = null;
  }
  memo.set(d.id, out);
  return out;
}

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Is every typed word the start of a word of the title or body, as the full text index matches it (prefix, case and accents folded)? `any` asks for one word instead (Related). */
function wordsIn(d: Pick<DocRow, "title" | "body">, words: readonly string[], any = false): boolean {
  const have = new Set(wordsOf(fold(`${d.title}\n${d.body}`)));
  const has = (w: string): boolean => {
    const f = fold(w);
    for (const h of have) if (h.startsWith(f)) return true;
    return false;
  };
  const want = words.filter((w) => w.length > 0);
  if (want.length === 0) return true;
  return any ? want.some(has) : want.every(has);
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** A short stretch of the text around the first typed word, the word marked with [ ]; the head of the body when nothing matches. Done here, not in SQL, so only the rows shown pay for it. */
export function snippetOf(d: Pick<DocRow, "title" | "body">, words: readonly string[]): string | undefined {
  for (const text of [d.body, d.title]) {
    const low = text.toLowerCase();
    for (const w of words.map((x) => x.toLowerCase()).filter((x) => x.length > 0)) {
      for (let at = low.indexOf(w); at >= 0; at = low.indexOf(w, at + 1)) {
        if (at > 0 && WORD_CHAR.test(low[at - 1]!)) continue;
        let end = at + w.length;
        while (end < text.length && WORD_CHAR.test(text[end]!)) end++;
        const from = Math.max(0, at - 50),
          to = Math.min(text.length, end + 70);
        return `${from > 0 ? "…" : ""}${text.slice(from, at)}[${text.slice(at, end)}]${text.slice(end, to)}${to < text.length ? "…" : ""}`;
      }
    }
  }
  return d.body.length > 0 ? `${d.body.slice(0, 140)}${d.body.length > 140 ? "…" : ""}` : undefined;
}

function hitOf(d: DocRow, score: number, words: readonly string[]): Hit {
  const snip = snippetOf(d, words);
  return {
    kind: d.kind,
    id: d.id,
    title: d.title,
    ...(snip ? { snippet: snip } : {}),
    ...(d.path ? { path: d.path } : {}),
    ...(d.kind === "record" && d.recordType ? { recordType: d.recordType } : {}),
    link: d.link,
    label: LABELS[Math.max(0, Math.min(3, d.label))]!,
    score,
    ...(d.updatedAt !== null ? { updatedAt: d.updatedAt } : {}),
  };
}

function docsByRowid(ctx: SearchCtx, ns: readonly number[]): Map<number, DocRow> {
  const out = new Map<number, DocRow>();
  for (let i = 0; i < ns.length; i += 400) {
    const chunk = ns.slice(i, i + 400).filter((n) => Number.isInteger(n));
    if (chunk.length === 0) continue;
    for (const r of rowsOf(ctx.db, `SELECT * FROM search_docs WHERE n IN (${chunk.join(",")})`)) {
      const d = docOf(r);
      out.set(d.n, d);
    }
  }
  return out;
}

export interface QueryInput {
  q: string;
  types?: readonly Kind[];
  mode?: "keyword" | "semantic" | "hybrid";
  folderId?: string;
  recordType?: string;
  cursor?: string;
  limit?: number;
}
export interface Candidate {
  n: number;
  /** The title is exactly what was typed. */
  exact?: boolean;
}

/** The filters that are part of the MATCH, so a rare kind, type or folder is found by its own posting list, not by scanning every match of a broad prefix. */
function filterMatch(input: QueryInput): string {
  let m = "";
  if (input.types && input.types.length > 0)
    m += ` AND kind : (${input.types
      .filter((k) => SAFE.test(k))
      .map(quoted)
      .join(" OR ")})`;
  if (input.recordType && SAFE.test(input.recordType)) m += ` AND rtype : ${quoted(input.recordType)}`;
  if (input.folderId && SAFE.test(input.folderId)) m += ` AND folder : ${quoted(input.folderId)}`;
  return m;
}

/** Items whose whole title was typed. Every longer title that starts the same way ties with them in the ranking below and can push them past the cap, so they are looked up on their own. */
function exactTitles(ctx: SearchCtx, input: QueryInput, f: string): Candidate[] {
  const typed = input.q.trim().toLowerCase();
  const phrase = wordsOf(input.q).join(" ").replaceAll('"', "");
  return rowsOf(
    ctx.db,
    "SELECT d.n, d.title FROM search_fts JOIN search_docs d ON d.n = search_fts.rowid WHERE search_fts MATCH ? ORDER BY length(d.title), d.n DESC LIMIT 50",
    `title : ^"${phrase}"${f}`,
  )
    .filter((r) => str(r["title"]).trim().toLowerCase() === typed)
    .map((r) => ({ n: Number(r["n"]), exact: true }));
}

/** Full text candidates, best first: exact titles, then the rest. Type-ahead is newest first (title matches before body matches); three characters and up are ranked by BM25 with the title worth eight bodies. */
export function keywordCandidates(ctx: SearchCtx, input: QueryInput, cap: number): Candidate[] {
  const match = matchText(input.q);
  if (!match) return [];
  const f = filterMatch(input);
  const longest = Math.max(...wordsOf(input.q).map((w) => [...w].length));
  const rows = (m: string, order: string): Candidate[] =>
    rowsOf(ctx.db, `SELECT rowid AS n FROM search_fts WHERE search_fts MATCH ? ORDER BY ${order} LIMIT ?`, m, cap).map(
      (r) => ({ n: Number(r["n"]) }),
    );
  const ranked =
    longest <= SHORT_QUERY
      ? [...rows(`title : (${match})${f}`, "rowid DESC"), ...rows(`{title body} : (${match})${f}`, "rowid DESC")]
      : rows(`{title body} : (${match})${f}`, "bm25(search_fts, 8.0, 1.0, 0.0, 0.0, 0.0)");
  const seen = new Set<number>();
  const out: Candidate[] = [];
  for (const c of [...exactTitles(ctx, input, f), ...ranked])
    if (!seen.has(c.n)) {
      seen.add(c.n);
      out.push(c);
    }
  return out.slice(0, cap);
}

/** How many distinct things watched events after the full text consumer's cursor still point at. 0 when there is no cursor yet or the event log cannot be read: a warning that is not sure stays quiet. */
async function readingOf(ctx: SearchCtx): Promise<number> {
  const after = ftsSeqOf(ctx.db);
  if (after === null) return 0;
  try {
    const page = (await ctx.call("events.since", {
      after,
      types: Object.keys(WATCHED),
      limit: 1000,
    })) as { events?: unknown };
    const rows = Array.isArray(page.events) ? page.events : [];
    const seen = new Set<string>();
    for (const raw of rows) {
      if (raw === null || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      const subj = r["subject"];
      const subject = subj !== null && typeof subj === "object" ? (subj as { type?: unknown; id?: unknown }) : null;
      const payload = r["payload"] !== null && typeof r["payload"] === "object" ? (r["payload"] as Record<string, unknown>) : {};
      // events.since carries no enc: sealed rows say payload sealed, private agents say payload private
      if (payload["sealed"] === true || payload["private"] === true) continue;
      const e = indexEventOf({
        name: typeof r["type"] === "string" ? r["type"] : "",
        seq: typeof r["seq"] === "number" ? r["seq"] : 0,
        payload,
        ...(typeof subject?.id === "string" && typeof subject.type === "string" ? { subject: `${subject.type}/${subject.id}` } : {}),
      });
      for (const t of targetsOf(e)) seen.add(`${t.entity}\u0000${t.id}`);
    }
    return seen.size;
  } catch (e) {
    ctx.log.warn("search pending count could not be read", { error: e instanceof Error ? e.message : String(e) });
    return 0;
  }
}

export async function query(
  ctx: SearchCtx,
  input: QueryInput,
): Promise<{ hits: Hit[]; tookMs: number; next?: string; total?: number; reading?: number }> {
  const t0 = performance.now();
  ensure(ctx.db);
  const limit = input.limit ?? 20;
  const offset = input.cursor !== undefined && /^\d+$/.test(input.cursor) ? Number(input.cursor) : 0;
  const want = offset + limit;
  const cap = Math.min(MAX_CANDIDATES, Math.max(MIN_CANDIDATES, want * 6));
  const mode = input.mode ?? "hybrid";
  const words = wordsOf(input.q);
  const short = words.length > 0 && Math.max(...words.map((w) => [...w].length)) <= SHORT_QUERY;

  const kw = mode === "semantic" ? [] : keywordCandidates(ctx, input, cap);
  let vec: Array<{ n: number; score: number }> = [];
  if (mode !== "keyword" && words.length > 0 && !(mode === "hybrid" && short)) {
    const index = await loadVectors(ctx.db, ctx.space);
    if (index.size > 0) {
      const [qv] = await embed([input.q]);
      if (qv && qv.length === DIM) vec = index.top(qv, cap).filter((v) => v.score > MIN_COSINE);
    }
  }

  // fuse: reciprocal rank of the full text order and of the cosine order, plus a little for recency
  const fused = new Map<number, { score: number }>();
  // a document that has the typed words comes before one that is only near them in meaning: the full text hits start a whole point ahead, and the vectors order within each group
  kw.forEach((c, i) => fused.set(c.n, { score: 1 + 1 / (RRF + i) }));
  vec.forEach((v, i) => {
    const e = fused.get(v.n);
    if (e) e.score += 1 / (RRF + i);
    else if (v.score >= MIN_COSINE_ALONE) fused.set(v.n, { score: 1 / (RRF + i) });
  });
  const docs = docsByRowid(ctx, [...fused.keys()]);
  if (!short) {
    [...fused.keys()]
      .filter((n) => docs.has(n))
      .sort((a, b) => (docs.get(b)!.updatedAt ?? 0) - (docs.get(a)!.updatedAt ?? 0))
      .forEach((n, i) => {
        fused.get(n)!.score += 0.25 / (RRF + i);
      });
  }
  // an exact title is first, whatever its age or meaning score
  for (const c of kw) if (c.exact) fused.get(c.n)!.score += 1;
  const order = [...fused.entries()].sort((a, b) => b[1].score - a[1].score || b[0] - a[0]);

  const kinds = input.types && input.types.length > 0 ? new Set<string>(input.types) : null;
  const agent = agentDocs(ctx, [...docs.keys()]);
  const hits: Hit[] = [];
  const opened = new Map<string, boolean>();
  const cuts = new Map<string, DocRow | null>();
  let more = false;
  for (const [n, e] of order) {
    const raw = docs.get(n);
    if (!raw) continue;
    const seenDoc = asSeen(ctx, raw, agent);
    if (!seenDoc) continue;
    const d = await afterJoin(ctx, seenDoc, cuts);
    if (!d) continue;
    if (d !== raw && !wordsIn(d, words)) continue;
    if (kinds && !kinds.has(d.kind)) continue;
    if (input.recordType && d.recordType !== input.recordType) continue;
    if (input.folderId && d.folderId !== input.folderId) continue;
    if (!(await readable(ctx, d, opened))) continue;
    if (hits.length === want) {
      more = true;
      break;
    }
    hits.push(hitOf(d, e.score, words));
  }
  const shown = hits.slice(offset, offset + limit);
  const page = [...shown, ...(await federated(ctx, input, new Map(shown.map((h) => [`${h.kind}:${h.id}`, h]))))];
  const reading = await readingOf(ctx);
  return {
    hits: page,
    tookMs: Math.max(0, Math.round(performance.now() - t0)),
    ...(more ? { next: String(offset + limit) } : {}),
    ...(reading > 0 ? { reading } : {}),
  };
}

// ---- Recent

export async function recentList(
  ctx: SearchCtx,
  input: { types?: readonly Kind[]; limit?: number },
): Promise<{ hits: Hit[] }> {
  ensure(ctx.db);
  const limit = input.limit ?? 20;
  const kinds = input.types && input.types.length > 0 ? new Set<string>(input.types) : null;
  const hits: Hit[] = [];
  for (const r of rowsOf(
    ctx.db,
    "SELECT kind, item_id, at FROM search_recent WHERE principal = ? ORDER BY at DESC LIMIT ?",
    askerOf(ctx),
    limit * 4,
  )) {
    if (kinds && !kinds.has(str(r["kind"]))) continue;
    const d = rowsOf(
      ctx.db,
      "SELECT * FROM search_docs WHERE kind = ? AND id = ?",
      str(r["kind"]),
      str(r["item_id"]),
    )[0];
    if (!d) continue;
    const raw = docOf(d);
    const seenDoc = asSeen(ctx, raw, agentDocs(ctx, [raw.n]));
    const doc = seenDoc ? await afterJoin(ctx, seenDoc, new Map()) : null;
    if (!doc || !(await readable(ctx, doc))) continue;
    hits.push(hitOf(doc, 1 / (RRF + hits.length), []));
    if (hits.length === limit) break;
  }
  return { hits };
}

// ---- Resolve

/**
 * The text of an indexed item as THIS caller may read it, for what is put in front of a model (Ask the Space): the raw index row passed through the same gates a hit goes through: the agent's view of a file, a
 * chat cut at the last join, and a record rebuilt from the fields the caller gets (a field a grant hides is not in it). `undefined` when the item is not in the index (a note: only its snippet exists), "" when the caller
 * may not read it at all. Never the raw body of a record.
 */
export async function seenBody(ctx: SearchCtx, kind: Kind, id: string): Promise<string | undefined> {
  ensure(ctx.db);
  const row = rowsOf(ctx.db, "SELECT * FROM search_docs WHERE kind = ? AND id = ?", kind, id)[0];
  if (!row) return undefined;
  const raw = docOf(row);
  const seen = asSeen(ctx, raw, agentDocs(ctx, [raw.n]));
  const doc = seen ? await afterJoin(ctx, seen, new Map()) : null;
  return doc && (await readable(ctx, doc)) ? doc.body : "";
}

/** One indexed item by kind and id, as the asker may see it (a record's hit names its record type). Absent when it is not indexed or not visible. */
export async function resolveItem(ctx: SearchCtx, input: { kind: Kind; itemId: string }): Promise<{ hit?: Hit }> {
  ensure(ctx.db);
  const row = rowsOf(ctx.db, "SELECT * FROM search_docs WHERE kind = ? AND id = ?", input.kind, input.itemId)[0];
  if (!row) return {};
  const raw = docOf(row);
  const seenDoc = asSeen(ctx, raw, agentDocs(ctx, [raw.n]));
  const doc = seenDoc ? await afterJoin(ctx, seenDoc, new Map()) : null;
  return doc && (await readable(ctx, doc)) ? { hit: hitOf(doc, 1, []) } : {};
}

// ---- Related

const STOP = new Set([
  "that",
  "this",
  "with",
  "from",
  "have",
  "will",
  "your",
  "about",
  "there",
  "their",
  "which",
  "would",
  "could",
  "should",
  "been",
  "were",
  "they",
  "them",
  "than",
  "then",
]);

/** The words that make an item itself: its title words and its most frequent longer words. */
function termsOf(d: DocRow): string[] {
  const count = new Map<string, number>();
  for (const w of wordsOf(d.body.toLowerCase()))
    if (w.length >= 4 && !STOP.has(w)) count.set(w, (count.get(w) ?? 0) + 1);
  const body = [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([w]) => w);
  const title = wordsOf(d.title.toLowerCase()).filter((w) => w.length >= 3 && !STOP.has(w));
  return [...new Set([...title, ...body])].slice(0, 12);
}

export async function related(
  ctx: SearchCtx,
  input: { kind: Kind; itemId: string; limit?: number },
): Promise<{ hits: Hit[] }> {
  ensure(ctx.db);
  const limit = input.limit ?? 10;
  const row = rowsOf(ctx.db, "SELECT * FROM search_docs WHERE kind = ? AND id = ?", input.kind, input.itemId)[0];
  if (!row) return { hits: [] };
  const selfRaw = docOf(row);
  const selfSeen = asSeen(ctx, selfRaw, agentDocs(ctx, [selfRaw.n]));
  const self = selfSeen ? await afterJoin(ctx, selfSeen, new Map()) : null;
  if (!self || !(await readable(ctx, self))) return { hits: [] };
  const terms = termsOf(self);
  if (terms.length === 0) return { hits: [] };
  const cands = rowsOf(
    ctx.db,
    "SELECT rowid AS n FROM search_fts WHERE search_fts MATCH ? ORDER BY bm25(search_fts, 8.0, 1.0, 0.0, 0.0, 0.0) LIMIT ?",
    `{title body} : (${terms.map(quoted).join(" OR ")})`,
    MIN_CANDIDATES,
  );
  const docs = docsByRowid(
    ctx,
    cands.map((c) => Number(c["n"])),
  );
  const agent = agentDocs(ctx, [...docs.keys()]);
  const hits: Hit[] = [];
  const cuts = new Map<string, DocRow | null>();
  for (const c of cands) {
    const raw = docs.get(Number(c["n"]));
    if (!raw || raw.n === self.n) continue;
    const seenDoc = asSeen(ctx, raw, agent);
    const d = seenDoc ? await afterJoin(ctx, seenDoc, cuts) : null;
    if (!d || (d !== raw && !wordsIn(d, terms, true)) || !(await readable(ctx, d))) continue;
    hits.push(hitOf(d, 1 / (RRF + hits.length), terms));
    if (hits.length === limit) break;
  }
  return { hits };
}

// ---- the > actions

export interface ActionRow {
  key: string;
  title: string;
  icon: string;
  cap?: string;
  keys?: string;
}

export const ACTIONS: readonly ActionRow[] = [
  { key: "task.new", title: "New task", icon: "task", cap: "tasks.create", keys: "create todo add" },
  { key: "call.start", title: "Call someone", icon: "call", keys: "phone dial ring" },
  { key: "skin.switch", title: "Switch skin", icon: "skin", keys: "theme paper graphite dark light" },
  { key: "presence.away", title: "Set yourself away", icon: "away", keys: "status busy" },
  { key: "presence.offline", title: "Go offline", icon: "offline", keys: "disconnect" },
];

/** Every typed word must start a word of the title or the keywords; a title word counts for more, and the first word of the title for most. */
export async function actionsList(
  _ctx: Pick<SearchCtx, "trace">,
  input: { q?: string },
): Promise<{ actions: ActionRow[] }> {
  const words = wordsOf((input.q ?? "").toLowerCase());
  const scored: Array<{ a: ActionRow; s: number }> = [];
  for (const a of ACTIONS) {
    const title = wordsOf(a.title.toLowerCase());
    const pool = [...title, ...wordsOf((a.keys ?? "").toLowerCase())];
    let s = 0;
    let ok = true;
    for (const w of words) {
      if (title.some((p) => p.startsWith(w))) s += title[0]?.startsWith(w) ? 3 : 2;
      else if (pool.some((p) => p.startsWith(w))) s += 1;
      else {
        ok = false;
        break;
      }
    }
    if (ok) scored.push({ a, s });
  }
  scored.sort((x, y) => y.s - x.s || x.a.title.localeCompare(y.a.title));
  return { actions: scored.map((x) => ({ ...x.a })) };
}

// ---- merge with the device's own answer

export interface MergeHit {
  kind: string;
  id: string;
  title: string;
  snippet?: string;
  path?: string;
  link?: string;
  label?: string;
  score?: number;
  updatedAt?: number;
}

/**
 * Cmd-K shows the device's own answer first (it never waits) and the server's as it arrives. A thing in both is shown once, at the local position, with whatever the server adds
 * (snippet, path, link, label); a thing only the server found follows, best first. The result is cut to `limit`.
 */
export function mergeHits<T extends MergeHit, S extends MergeHit>(
  local: readonly T[],
  server: readonly S[],
  limit = 20,
): Array<T | S> {
  const out: Array<T | S> = [];
  const at = new Map<string, number>();
  for (const l of local) {
    const k = `${l.kind}\u0000${l.id}`;
    if (at.has(k)) continue;
    at.set(k, out.length);
    out.push(l);
  }
  for (const s of server) {
    const k = `${s.kind}\u0000${s.id}`;
    const i = at.get(k);
    if (i === undefined) {
      at.set(k, out.length);
      out.push(s);
      continue;
    }
    const l = out[i]!;
    out[i] = {
      ...l,
      ...(l.snippet === undefined && s.snippet !== undefined ? { snippet: s.snippet } : {}),
      ...(l.path === undefined && s.path !== undefined ? { path: s.path } : {}),
      ...(l.link === undefined && s.link !== undefined ? { link: s.link } : {}),
      ...(l.label === undefined && s.label !== undefined ? { label: s.label } : {}),
    };
  }
  return out.slice(0, limit);
}
