// Work handed on with the handoff tool comes back by itself. When the agent it was handed to ends its turn in the linked thread, its last words (or why it stopped, and what to do next) are posted in the chat the
// caller works in, as that agent's own line mentioning the caller, and that line wakes the caller. It is a `helper` block marked `handoff`, so it is served, drawn and counted like a helper's result.
// Sent once for the result, and at most once for a failure before it, so two agents cannot keep waking each other. A turn that a person stopped, or that waits for one, says nothing yet.
import { handedBackId, handedBody } from "../../lib/helper-result.ts";
import { failureWhy } from "../../lib/words/failure.ts";
import type { EngineHostSeam } from "./runtime.ts";
import { agentDisplay } from "./agent-names.ts";
import type { Db } from "./projections.ts";

export interface HandedThread {
  kind?: string;
  title?: string;
  parentThreadId?: string;
  /** the person the work was handed on for */
  starter?: string;
  agents?: Array<{ agentId: string; mode: string }>;
}

type First = { author?: { kind?: string; id?: string }; depth?: number };

export async function handedBack(
  o: {
    db: Db;
    host: Pick<EngineHostSeam, "call"> & Required<Pick<EngineHostSeam, "postAs">>;
    /** the result goes on being the word of whoever began the work (word.ts) */
    keep: (message: { id: string; threadId: string }) => void;
  },
  e: { threadId: string; agentId: string; messageId: string | null },
  turn: { state: "done" | "failed" | "lost"; code?: string | undefined; asker: string },
  thread: HandedThread,
): Promise<void> {
  const source = thread.parentThreadId;
  // only the agent the work was handed to, in a turn run for the person it was handed on for: what another person asked of it there may rest on things this one cannot see
  if (!source || !thread.title || thread.starter !== turn.asker) return;
  if (thread.agents?.find((a) => a.mode === "lead")?.agentId !== e.agentId) return;
  const read = <T>(cap: string, input: Record<string, unknown>): Promise<T> => o.host.call(cap, input, turn.asker) as Promise<T>;
  // work handed on opens its thread with an agent's note, one hop on; a reply thread a person or an agent started does not
  const handedBy = async (threadId: string): Promise<string | undefined> => {
    const first = (await read<{ messages?: First[] }>("chat.messages.list", { threadId, after: 0, limit: 1 })).messages?.[0];
    return first?.author?.kind === "agent" && (first.depth ?? 0) > 0 ? first.author.id : undefined;
  };
  const from = await handedBy(e.threadId);
  if (from === undefined) return;
  const sent = (parent: string, child: string, state: "done" | "failed"): Promise<boolean> =>
    read("chat.message.get", { threadId: parent, messageId: handedBackId(child, state) }).then(
      () => true,
      () => false,
    );
  if ((await sent(source, e.threadId, "done")) || (turn.state !== "done" && (await sent(source, e.threadId, "failed")))) return;

  // still waiting on work of its own: that work reports here, wakes it, and the turn after that one is the result
  if (turn.state === "done") {
    const helpers = (await read<{ helpers?: Array<{ state?: string }> }>("engine.helpers.status", { threadId: e.threadId })).helpers;
    if (helpers?.some((h) => h.state === "working" || h.state === "needs_you")) return;
    if (o.db.all("SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state = 'queued' LIMIT 1", e.threadId).length > 0) return;
    const under = (await read<{ threads?: Array<{ threadId: string }> }>("threads.list", { parentThreadId: e.threadId, kind: ["thread"] })).threads ?? [];
    for (const { threadId: child } of under) {
      if ((await handedBy(child)) === undefined) continue;
      const back = (await sent(e.threadId, child, "done")) ? "done" : (await sent(e.threadId, child, "failed")) ? "failed" : undefined;
      if (back === undefined) {
        // not back yet: at work, waiting for a yes, or its line is on the way. Only work a person stopped never comes back
        const last = o.db.all("SELECT state FROM engine_thread_queue WHERE thread_id = ? ORDER BY qseq DESC LIMIT 1", child)[0];
        if ((last as { state?: string } | undefined)?.state !== "cancelled") return;
        continue;
      }
      // back, but the turn that reads it has not started: this one ended without it
      const row = o.db.all("SELECT state FROM engine_thread_queue WHERE thread_id = ? AND message_id = ? LIMIT 1", e.threadId, handedBackId(child, back))[0];
      if (row === undefined || (row as { state?: string }).state === "queued") return;
    }
  }

  // words that cannot be read leave the line without them: the thread it links to still has them
  const text = !e.messageId
    ? ""
    : await read<{ message?: { body?: string } }>("chat.message.get", { threadId: e.threadId, messageId: e.messageId }).then(
        (r) => (r.message?.body ?? "").trim(),
        () => "",
      );
  const name = (await agentDisplay((cap, input) => read(cap, { ...(input as Record<string, unknown>) }), e.agentId)).name;
  const why = turn.state === "failed" ? failureWhy(turn.code) : undefined;
  // the caller is woken by being mentioned; one that has left the chat since is not brought back
  const there = (await read<{ thread?: HandedThread }>("threads.get", { threadId: source })).thread;
  const inChat = there?.agents?.some((a) => a.agentId === from) === true;
  const id = handedBackId(e.threadId, turn.state === "done" ? "done" : "failed");
  o.keep({ id, threadId: source });
  await o.host.postAs(e.agentId, {
    actingFor: turn.asker,
    threadId: source,
    from: e.threadId,
    body: turn.state === "done" ? "The work handed over is done." : "The work handed over stopped.",
    mentions: inChat ? [{ kind: "agent", id: from }] : [],
    clientId: id,
    blocks: [
      {
        type: "helper",
        v: 1,
        data: {
          handoff: true,
          threadId: e.threadId,
          parentThreadId: source,
          title: thread.title,
          name,
          status: turn.state === "done" ? "done" : "failed",
          agentId: e.agentId,
          path: [],
          words: handedBody({
            name,
            title: thread.title,
            state: turn.state,
            text,
            own: from === e.agentId,
            threadId: e.threadId,
            ...(e.messageId ? { messageId: e.messageId } : {}),
            ...(why ? { why: [why.what, why.fix].filter(Boolean).join(" ") } : {}),
          }),
        },
      },
    ],
  });
}
