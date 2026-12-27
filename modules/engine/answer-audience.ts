// The audience check at the answer-posting step (agent-visibility gap 6). An agent reads as the person who asked; in a chat other people read, everyone there sees its answer. So before an answer
// is posted, every record, file, mail, calendar item or other resource the turn's tools read (host/src/seams/answer-reads.ts) is checked against every person who reads the chat
// (lib/audience.ts: its members, or the whole Space for a public channel). When one of them may not open one of those things, the answer goes to the asker privately, in their own chat with the
// agent, and the shared chat gets one line saying so. Nothing the turn read is compared by its words: the rule is about access, so a summary that leaks nothing is still sent privately.
// A check that cannot be made (no audience, no answer from authorize) never shares.
import { closedReads, closedToAsker } from "../../lib/answer-closed.ts";
import { peekShown, takeLeftOut, takeReads } from "../../host/src/seams/answer-reads.ts";
import type { ReadResource } from "../../host/src/seams/answer-reads.ts";
import type { ClosedDeps } from "../../lib/answer-closed.ts";

export const PRIVATELY =
  "I sent you the details privately, in your own chat with me: some of what I used here is not open to everyone in this chat.";

export const NOT_FOR_YOU =
  "I can not answer that here: earlier in this chat I read something for somebody else that is not open to you. Ask me in a new chat.";

export const NOT_ANY_MORE =
  "I can not answer that here: something I read earlier in this chat is no longer open to you. Ask me in a new chat.";

export const MORE_THERE =
  "I left some things out of my answer there, because not everyone in that chat may open them. Ask me here to see all of it.";

export interface AnswerAudienceDeps extends ClosedDeps {
  /** Post as the agent, for the person it works for. */
  postAs?(
    agentId: string,
    post: {
      actingFor?: string;
      threadId: string;
      from?: string;
      body: string;
      blocks: unknown[];
      mentions: Array<{ kind: "person" | "agent"; id: string }>;
      clientId: string;
    },
  ): Promise<unknown>;
  newId(): string;
  log?(msg: string, meta?: Record<string, unknown>): void;
}

export interface Screened {
  /** What goes into the shared chat. */
  body: string;
  /** The answer went to the asker privately. */
  withheld: boolean;
  /** The resources some person in the chat may not open (for the log; ids only). */
  closed: ReadResource[];
}

// The transcript of a turn that read something waits for its answer's check (modules/engine/transcript.ts): what the check decided is shared there, never more. Per turn id, settled once.
const verdicts = new Map<
  string,
  { settle: (s: { body: string; withheld: boolean }) => void; done: Promise<{ body: string; withheld: boolean }> }
>();
function slot(turnId: string) {
  let v = verdicts.get(turnId);
  if (!v) {
    let settle!: (s: { body: string; withheld: boolean }) => void;
    const done = new Promise<{ body: string; withheld: boolean }>((r) => {
      settle = r;
    });
    v = { settle, done };
    verdicts.set(turnId, v);
    if (verdicts.size > 2_000) verdicts.delete(verdicts.keys().next().value as string);
  }
  return v;
}
/** The check of this turn's answer has run: what went into the chat. */
export function settleAnswer(turnId: string, s: { body: string; withheld: boolean }): void {
  slot(turnId).settle(s);
}
/** What the check of this turn's answer decided, or null when it did not run in time (a failed turn has no answer to check). */
export async function answerVerdict(turnId: string, ms: number): Promise<{ body: string; withheld: boolean } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => {
    timer = setTimeout(() => r(null), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([slot(turnId).done, late]);
  } finally {
    clearTimeout(timer);
    verdicts.delete(turnId);
  }
}

/** Check one answer before it is posted. The turn's reads are taken (and so cleared) here; for words that are not finished (`keep`) they are left for the finished answer. */
export async function screenAnswer(
  d: AnswerAudienceDeps,
  q: { threadId: string; agentId: string; asker: string; reply: string; keep?: boolean; /** Vyre's own line about it */ line?: string | undefined },
): Promise<Screened> {
  const reads = (q.keep ? peekShown : takeReads)(q.threadId, q.agentId, q.asker);
  const cut = !q.keep && takeLeftOut(q.threadId, q.agentId, q.asker);
  // no words and finished: nothing to check. No words and unfinished: the cards under them are still the agent's own words
  if (reads.length === 0 || q.asker === "" || (q.reply.trim() === "" && !q.keep))
    return tellMore(d, q, cut, { body: q.reply, withheld: false, closed: [] });
  const closed = await closedReads(d, reads, q);
  if (closed.length === 0) return tellMore(d, q, cut, { body: q.reply, withheld: false, closed });
  if (q.reply.trim() === "") return { body: "", withheld: true, closed };
  // closed to this person too: nothing of the answer goes anywhere
  const shut = closedToAsker(d, closed, q.asker);
  if (shut.length > 0) return { body: shut.some((r) => r.others || r.askers) ? NOT_FOR_YOU : NOT_ANY_MORE, withheld: true, closed };
  await sendPrivately(d, q);
  return { body: PRIVATELY, withheld: true, closed };
}

// Who has been told, per channel or chat, agent and asker, so that it is said once and not after every question. Forgotten at a restart: then it is said once more.
const told = new Set<string>();

/** The answer goes to the chat; the asker alone learns that there was more. Once per channel or chat. Not being able to say it does not hold the answer. */
async function tellMore(
  d: AnswerAudienceDeps,
  q: { threadId: string; agentId: string; asker: string },
  cut: boolean,
  screened: Screened,
): Promise<Screened> {
  if (!cut || q.asker === "") return screened;
  // in a channel each question gets a chat of its own under it: once is once per channel
  const got = (await d.call("threads.get", { threadId: q.threadId }, q.asker).catch(() => ({}))) as { thread?: { channelId?: string; parentThreadId?: string } };
  const key = `${got.thread?.channelId ?? got.thread?.parentThreadId ?? q.threadId} ${q.agentId} ${q.asker}`;
  if (!told.has(key)) {
    if (told.size >= 2_000) told.delete(told.keys().next().value as string);
    told.add(key);
    await sendPrivately(d, { ...q, reply: MORE_THERE }).catch((e: unknown) => {
      told.delete(key);
      d.log?.("the asker could not be told that something was left out", { threadId: q.threadId, error: e instanceof Error ? e.message : String(e) });
    });
  }
  return screened;
}

/** The whole answer, in the asker's own chat with the agent (made once per chat it came from, and kept). */
async function sendPrivately(
  d: AnswerAudienceDeps,
  q: { threadId: string; agentId: string; asker: string; reply: string; line?: string | undefined },
): Promise<void> {
  if (!d.postAs) throw new Error("no way to answer privately");
  const started = (await d.call(
    "chat.start",
    {
      kind: "chat",
      agentIds: [q.agentId],
      title: "Private answers",
      idempotencyKey: `private-answers:${q.threadId}:${q.agentId}:${q.asker}`,
    },
    q.asker,
  )) as { thread?: { threadId?: string } };
  const threadId = started.thread?.threadId;
  if (!threadId) throw new Error("no private chat");
  await d.postAs(q.agentId, {
    actingFor: q.asker,
    threadId,
    from: q.threadId,
    body: q.reply,
    blocks: q.line === undefined ? [] : [{ type: "turn_status", v: 1, data: { state: "note", text: q.line } }],
    mentions: [],
    clientId: d.newId(),
  });
}
