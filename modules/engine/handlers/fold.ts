// A reply chain folded into its parent thread (DESIGN-threads-data B.3 and B.5): the chat moved the chain's messages into the parent and closed the old thread with `foldedInto` set. The engine
// follows in two ways. Its own copy of each moved message (engine_messages) is made again from the chat, in the parent's thread and sequence, so the parent's turns read them where they now are. And
// what it kept for the old thread is dropped: a session is a cache and the thread's own log is the memory, so nothing of the old thread is resumed (the registry in erase.ts says what that is).
import { eraseConversation, notifyThreadReload } from "../cli-sessions.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";

type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;
type Row = Record<string, unknown>;

export async function followFold(
  ctx: EngineCtx,
  call: Call,
  event: { payload: { threadId?: unknown; fields?: unknown } },
): Promise<string[]> {
  const old = event.payload.threadId;
  if (typeof old !== "string" || !Array.isArray(event.payload.fields) || !event.payload.fields.includes("foldedInto")) return [];
  let rows: Row[] = [];
  try {
    ensure(ctx.db);
    rows = ctx.db.all("SELECT id, author_id FROM engine_messages WHERE thread_id = ? ORDER BY thread_seq", old) as Row[];
  } catch {
    rows = []; // the engine never copied this chat
  }
  const first = rows[0] ? String(rows[0]["author_id"]) : undefined;
  let into = "";
  try {
    const got = (await call("threads.get", { threadId: old }, first)) as { thread?: { foldedInto?: unknown } } | null;
    if (typeof got?.thread?.foldedInto === "string") into = got.thread.foldedInto;
  } catch { // standard-ok: best effort by design, the comment says what stands instead
    /* the chat could not say where it went: nothing is moved, and the sessions below still go */
  }
  let moved = 0;
  if (into !== "")
    for (const r of rows) {
      try {
        const got = (await call("chat.message.get", { threadId: into, messageId: String(r["id"]) }, String(r["author_id"]))) as {
          message?: { threadId?: unknown; threadSeq?: unknown; body?: unknown };
        } | null;
        const m = got?.message;
        if (!m || typeof m.threadSeq !== "number") continue;
        ctx.db.run(
          "UPDATE engine_messages SET thread_id = ?, thread_seq = ?, talk_seq = NULL, body = COALESCE(?, body) WHERE id = ?",
          typeof m.threadId === "string" ? m.threadId : into,
          m.threadSeq,
          typeof m.body === "string" ? m.body : null,
          String(r["id"]),
        );
        moved += 1;
      } catch { // standard-ok: best effort by design, the comment says what stands instead
        /* a message the chat no longer shows stays where it was: the next opening of the chat settles it */
      }
    }
  // what the engine kept for the old thread: every agent's sessions, summaries, digest and log (a session is a cache), and its per-agent choices
  const agents = new Set<string>();
  for (const t of ["engine_session_rows", "engine_compactions", "engine_cli_sessions", "engine_room_digest", "engine_agent_state"])
    try {
      for (const a of ctx.db.all(`SELECT DISTINCT agent_id FROM ${t} WHERE thread_id = ?`, old) as Row[]) agents.add(String(a["agent_id"]));
    } catch { // standard-ok: best effort by design, the comment says what stands instead
      /* a table not made yet holds nothing */
    }
  for (const a of agents) eraseConversation(ctx.db, { threadId: old, agentId: a });
  try {
    ctx.db.run("DELETE FROM engine_agent_state WHERE thread_id = ?", old);
  } catch { // standard-ok: best effort by design, the comment says what stands instead
    /* not made yet */
  }
  // the open chats read what they now hold: the parent has the moved messages, the old thread has none
  notifyThreadReload(old);
  if (into !== "") notifyThreadReload(into);
  return [`${old}: ${moved} messages moved, ${agents.size} agents' sessions dropped`];
}
