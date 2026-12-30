// The one line of a thread's own words that its owner's main chat may be told (2.0, one main chat): what came out of a finished thread, else the agent's last reply. Guard's conditions (30 Dec 2026):
// the main chat and the thread were only ever this person and their one agent, nothing was brought in from a helper or another chat, and no word from outside ever reached the thread, and the agent read nothing closed there. Anything that can not be told counts as outside.
import { restsOn } from "../../../host/src/seams/answer-reads.ts";
import type { HeldRead } from "../../../host/src/seams/answer-reads.ts";
import { anyClosed, membersIn } from "../../../lib/closed-words.ts";
import { mayHaveReadUnmarked } from "../../../lib/outside.ts";
import { agentsOf, messageBy } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { NEVER_OTHERS } from "./agent-main.ts";
import { ensurePrivate, sealedBy } from "./private-store.ts";

const WORDS = 200;
/** The blocks a thread may hold and still be quoted: the agent's own work and its asks. Any other kind may carry what a helper, another agent or another chat said. */
const ITS_OWN = ["turn_status", "tool_call", "tool_result", "question", "card_answer", "plan", "checklist", "table", "chart", "artifact", "text_card", "job_brief"];

type Said = { text: string; id?: string };

const oneLine = (s: string): string => {
  const flat = s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}[\]]+/gu, " ").replace(/\s+/g, " ").trim();
  return flat.length <= WORDS ? flat : `${flat.slice(0, WORDS - 1)}…`;
};

/** The agent of this chat when the person and that one agent are all who were ever in it, else null. */
function onlyAgent(ctx: ChatCtx, t: ThreadRec, person: string): string | null {
  ensurePrivate(ctx.db);
  const agents = agentsOf(ctx.db, t.id);
  if (agents.length !== 1 || sealedBy(ctx.db, t.id) !== null) return null;
  const agentId = agents[0]!.agentId;
  return ctx.db.all(`SELECT 1 FROM chat_thread t WHERE t.id = ? AND ${NEVER_OTHERS}`, t.id, person, agentId, agentId).length > 0 ? agentId : null;
}

function candidate(ctx: ChatCtx, t: ThreadRec, person: string, agentId: string): Said | null {
  // a helper or a job under the thread read things of its own and reported back
  if (ctx.db.all("SELECT 1 FROM chat_thread WHERE parentThreadId = ? LIMIT 1", t.id).length > 0) return null;
  // Blocks are read from the messages themselves. A card that points somewhere (the receipt of a message the agent sent) is its own only on its own reply:
  // the same card on a system line is a chat continued or filed from another. A block with no type counts as brought in.
  const elsewhere = ctx.db.all(
    `SELECT 1 FROM chat_message m, json_each(m.blocks) b WHERE m."thread" = ?
       AND COALESCE(json_extract(b.value, '$.type'), '') NOT IN (${ITS_OWN.map(() => "?").join(", ")})
       AND NOT (COALESCE(json_extract(b.value, '$.type'), '') = 'link_card' AND m.author = ? AND m.kind = 'agent') LIMIT 1`,
    t.id,
    ...ITS_OWN,
    agentId,
  );
  const others = ctx.db.all(
    `SELECT 1 FROM chat_message WHERE "thread" = ? AND (movedFrom IS NOT NULL OR (kind != 'system' AND author NOT IN (?, ?))) LIMIT 1`,
    t.id,
    person,
    agentId,
  );
  if (elsewhere.length > 0 || others.length > 0) return null;
  // old messages cleaned up (retention) take with them the sign of what was read: a thread with any missing gives no words. The counter outlives the rows.
  const whole = ctx.db.all(
    'SELECT COUNT(*) AS kept, COALESCE((SELECT last FROM chat_thread_seq WHERE thread = ?), MAX(threadSeq), 0) AS last FROM chat_message WHERE "thread" = ?',
    t.id,
    t.id,
  )[0] as { kept: number; last: number };
  if (Number(whole.kept) < Number(whole.last)) return null;
  // a shell or web step: an older version may have left it unmarked
  const steps = ctx.db.all(
    `SELECT DISTINCT json_extract(b.value, '$.data.name') AS name FROM chat_message m, json_each(m.blocks) b WHERE m."thread" = ? AND json_extract(b.value, '$.type') = 'tool_call'`,
    t.id,
  ) as { name: unknown }[];
  if (steps.some((s) => typeof s.name !== "string" || mayHaveReadUnmarked(s.name))) return null;
  if (t.closedAt !== undefined && t.result !== undefined && (t.closedBy === person || t.closedBy === agentId)) return { text: t.result };
  const last = ctx.db.all(
    `SELECT id FROM chat_message WHERE "thread" = ? AND author = ? AND kind != 'system' AND deleted_at IS NULL AND body != '' ORDER BY threadSeq DESC LIMIT 1`,
    t.id,
    agentId,
  )[0] as { id: string } | undefined;
  const m = last ? messageBy(ctx.db, last.id) : null;
  return m ? { text: m.body, id: m.id } : null;
}

/** The line for a thread beside `main`, or nothing. Whether outside words reached it is asked after the words are read, so a mark that lands in between still holds them back. */
export async function saidOf(ctx: ChatCtx, main: ThreadRec, t: ThreadRec, person: string): Promise<string | undefined> {
  const agentId = onlyAgent(ctx, main, person);
  if (agentId === null || onlyAgent(ctx, t, person) !== agentId || !ctx.call) return undefined;
  // imported talk, and a chat carried on from somewhere else, began with words that are not from here
  if (t.scopeType !== undefined || (t.parentThreadId !== undefined && t.parentThreadId !== main.id)) return undefined;
  const found = candidate(ctx, t, person, agentId);
  if (!found) return undefined;
  // words from a thread that read something closed would carry it into the main chat with no sign of it
  // What the main chat already holds does not count, such as the person's own memory: quoting adds nothing there. Nor do the two chats themselves, which are only this person and this agent.
  const at = (r: HeldRead): string => `${r.type}:${r.id ?? ""}`;
  const held = new Set([...restsOn(main.id, agentId, person).map(at), ...[main.id, t.id].map((id) => at({ type: "thread", id }))]);
  const rests = restsOn(t.id, agentId, person).filter((r) => !held.has(at(r)));
  if (await anyClosed(ctx, rests, membersIn(ctx), person)) return undefined;
  try {
    const ids = found.id === undefined ? [t.id] : [t.id, found.id];
    if (((await ctx.call("gate.text.outside", { ids })) as { outside: string[] }).outside.length > 0) return undefined;
  } catch (e) {
    ctx.log.warn("whether outside words came into a thread could not be read, so its words are not passed on", { threadId: t.id, error: e instanceof Error ? e.message : String(e) });
    return undefined;
  }
  return oneLine(found.text) || undefined;
}
