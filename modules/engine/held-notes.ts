// Approvals wake Claude Code and Codex agents (lane l-runson; core-solid Wave 1). A CLI engine calls Vyre's tools over MCP: a call held at the Gate answers the engine at once ("held"), and its
// turn ends. When a person answers the hold, the agent's next turn is started with a note from Vyre as its input: what was held, who answered, and what it gave back. The note is the engine's
// input only, never a chat message, so nothing is put in a person's name; the chat gets a quiet line from the agent's turn status ("Approved by Olivia").
// A turn that parked on the hold itself (an API engine's, engine_waits) is resumed by the engine and is not touched here.
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../../agent/src/turn-engine/types.ts";
import { answeredNote } from "./answered-message.ts";
import type { Db } from "./projections.ts";
import { inQuotes, startOf } from "../../lib/in-quotes.ts";
import { cutHidden } from "../../lib/visible-text.ts";
import { GO_ON, NOT_AGAIN } from "../../lib/work-rule.ts";

const pending = new Map<string, string[]>();
// With a database bound the notes are rows, so a restart between the answer and the agent's next turn does not lose them (engine_held_notes, erased with the chat: erase.ts). Without one
// (a test, a host that has not opened yet) they are kept in memory as before.
let db: Db | null = null;
let clock: () => number = () => 0;
export function bindHeldNotes(d: Db | null, now: () => number = () => 0): void {
  db = d;
  clock = now;
  if (!d) return;
  try {
    d.all("SELECT text FROM engine_held_notes WHERE thread_id = ?", "probe");
  } catch {
    d.run("CREATE TABLE IF NOT EXISTS engine_held_notes (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, qseq INTEGER)");
  }
  try {
    d.all("SELECT qseq FROM engine_held_notes WHERE thread_id = ?", "probe");
  } catch {
    d.run("ALTER TABLE engine_held_notes ADD COLUMN qseq INTEGER"); // the queue row whose turn was given the note; none: still waiting
  }
  try {
    d.all("SELECT own_row FROM engine_held_notes WHERE thread_id = ?", "probe");
  } catch {
    d.run("ALTER TABLE engine_held_notes ADD COLUMN own_row INTEGER"); // 1: for that one row and no other (noteForRow)
  }
}
// A note is for the turn of the person whose held call or review it answers (lib/agent-asker.ts): another person who writes to the same agent in the same chat must not receive what the first one's held
// call gave back. A routine's or a watcher's note belongs to nobody and goes to whoever's turn is next.
const key = (threadId: string, agentId: string, person: string): string => `${threadId}\u0000${agentId}\u0000${person}`;

/** A note for the agent's next turn in this chat, for `person`'s turn (omitted: for any turn). */
export function queueHeldNote(threadId: string, agentId: string, text: string, person = ""): void {
  if (db) {
    db.run("INSERT INTO engine_held_notes (thread_id, agent_id, person, text, at) VALUES (?, ?, ?, ?, ?)", threadId, agentId, person, text, clock());
    // at most fifty waiting for one agent, one chat and one person: the oldest go. Not ten: a Forum post waits here as a note, and the eleventh post would lose the first
    db.run(
      "DELETE FROM engine_held_notes WHERE thread_id = ? AND agent_id = ? AND person = ? AND qseq IS NULL AND rowid NOT IN (SELECT rowid FROM engine_held_notes WHERE thread_id = ? AND agent_id = ? AND person = ? AND qseq IS NULL ORDER BY rowid DESC LIMIT 50)",
      threadId, agentId, person, threadId, agentId, person,
    );
    return;
  }
  const k = key(threadId, agentId, person);
  pending.set(k, [...(pending.get(k) ?? []), text].slice(-50));
}

/** A note for one queued turn only. When that turn is stopped before it begins, or fails, the note goes with it: the person's next message must not be told to do what they stopped. */
export function noteForRow(threadId: string, agentId: string, text: string, person: string, qseq: number): void {
  if (!db) return queueHeldNote(threadId, agentId, text, person);
  db.run(
    "INSERT INTO engine_held_notes (thread_id, agent_id, person, text, at, qseq, own_row) VALUES (?, ?, ?, ?, ?, ?, 1)",
    threadId, agentId, person, text, clock(), qseq,
  );
}

/** The notes waiting for this agent in this chat for this asker, and the ones for nobody, taken (each is given once). With no asker (the server waking the agent): every note.
 * With the queue row the turn runs, a note is kept until that row is over: a server that stops before the agent acted runs the row again, and the new turn must be told the same. */
export function takeHeldNotes(threadId: string, agentId: string, asker?: string, qseq?: number): string[] {
  const out: string[] = [];
  if (db) {
    // notes whose row is over go (a turn that is no row of the queue has none to look at)
    if (qseq !== undefined)
      db.run(
        "DELETE FROM engine_held_notes WHERE thread_id = ? AND agent_id = ? AND qseq IS NOT NULL AND qseq <> ? AND NOT EXISTS (SELECT 1 FROM engine_thread_queue q WHERE q.thread_id = engine_held_notes.thread_id AND q.qseq = engine_held_notes.qseq AND q.state NOT IN ('done', 'cancelled'))",
        threadId, agentId, qseq,
      );
    const rows = db.all("SELECT rowid AS id, person, text, qseq FROM engine_held_notes WHERE thread_id = ? AND agent_id = ? AND (qseq IS NULL OR qseq = ?) ORDER BY rowid", threadId, agentId, qseq ?? -1) as Array<{ id: number; person: string; text: string; qseq: number | null }>;
    for (const r of rows) {
      if (r.qseq === null && asker !== undefined && r.person !== "" && r.person !== asker) continue;
      out.push(r.text);
      if (qseq === undefined) db.run("DELETE FROM engine_held_notes WHERE rowid = ?", r.id);
      else db.run("UPDATE engine_held_notes SET qseq = ? WHERE rowid = ?", qseq, r.id);
    }
  }
  const prefix = `${threadId}\u0000${agentId}\u0000`;
  for (const [k, v] of [...pending]) {
    if (!k.startsWith(prefix)) continue;
    const who = k.slice(prefix.length);
    if (asker !== undefined && who !== "" && who !== asker) continue;
    out.push(...v);
    pending.delete(k);
  }
  return out;
}

/** The turn could not be served: its notes wait for the next try, of this row or another. */
function giveBack(input: TurnInput, notes: readonly string[]): void {
  if (db && input.qseq !== undefined) {
    db.run("UPDATE engine_held_notes SET qseq = NULL WHERE thread_id = ? AND agent_id = ? AND qseq = ? AND own_row IS NULL", input.threadId, input.agent.id, input.qseq);
    return;
  }
  for (const n of notes) queueHeldNote(input.threadId, input.agent.id, n, input.asker);
}

/** The opener with the notes put on the next turn's input. */
export function withHeldNotes(open: OpenSession): OpenSession {
  return async (spec) => {
    const s = await open(spec);
    const send = (input: TurnInput): AsyncIterable<DriverEvent> => {
      const notes = takeHeldNotes(input.threadId, input.agent.id, input.asker, input.qseq);
      if (notes.length === 0) return s.send(input);
      const told = s.send({ ...input, notes, notice: [...(input.notice ? [input.notice] : []), ...notes].join("\n") });
      return (async function* () {
        for await (const ev of told) {
          // the account could not serve the turn: the notes are for the next try, on another account or later
          if (ev.type === "error" && (ev.code.startsWith("provider.") || ev.code === "auth.expired"))
            giveBack(input, notes);
          yield ev;
        }
      })();
    };
    // a plain wrapper: some sessions are frozen, so a Proxy may not answer for `send`
    const out: EngineSession = {
      send,
      sendToolResult: (id, r) => s.sendToolResult(id, r),
      inject: (m) => {
        const answers = answeredNote(m);
        if (answers) s.inject(answers);
        s.inject(m);
      },
      cancel: () => s.cancel(),
      close: () => s.close(),
      get warm() {
        return s.warm;
      },
      // the model that really runs is the inner session's word (a turn moved to another model records that one, not the one asked for)
      get model() {
        return (s as { model?: string }).model;
      },
      ...(s.providerLatencyMs !== undefined ? { providerLatencyMs: s.providerLatencyMs } : {}),
    } as EngineSession;
    return out;
  };
}

/** The most characters of a person's reason an agent is told. */
export const REASON = 1000;

/** The note an agent is given. `result` is what the held call answered (cut short); `note` is why it was declined. */
export function heldNote(o: { approved: boolean; cap: string; by: string; result?: unknown; note?: string }): string {
  const what = o.cap.replace(/[._]/g, " ");
  const by = inQuotes(o.by, 200);
  if (!o.approved)
    return `Your held call ${what} was declined by ${by}${o.note ? `: ${inQuotes(o.note, REASON)}` : ""}. It did not run. ${NOT_AGAIN} ${GO_ON}`;
  let said = "";
  if (o.result !== undefined && o.result !== null) {
    try {
      said = cutHidden(JSON.stringify(o.result)).replace(/\n/g, " ");
    } catch {
      said = "";
    }
  }
  return `Your held call ${what} was approved by ${by} and ran${said ? `: ${said.length > 600 ? `${startOf(said, 600)}...` : said}` : ""}. Carry on from there. Your earlier reply is already in the chat: do not write it or its tables again, add only what this result changes, in a few lines.`;
}

/** The chat a held call came from, asked of the Gate as the server. Undefined when there is none, or when the hold is gone because its agent was erased: then nobody is left to wake. */
export async function chatOfHold(
  call: (cap: string, input: unknown) => Promise<unknown>,
  holdId: string,
): Promise<string | undefined> {
  try {
    return ((await call("gate.holds.chat", { holdId })) as { threadId?: string }).threadId;
  } catch (e) {
    const err = e as { code?: unknown; error?: { code?: unknown } };
    if ((err.error?.code ?? err.code) === "permission.not_found") return undefined;
    throw e; // anything else is tried again
  }
}
