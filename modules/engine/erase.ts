// The one list of what the engine stores about a conversation (review of v2-engine, passes 1 and 2). An erase is never a list of tables written by hand where it happens: every engine table that
// holds the words of a chat, a result a tool returned, or a summary or digest made from them is an entry here with the ways it is erased, and every other engine table is in NO_CONTENT with the reason
// it holds none. A test (tests/erase.registry.test.ts) reads every engine table the module creates and fails when one is in neither, so a new table cannot be added without deciding this.
//   conversation  one agent's state in one chat: its log, summaries and digest, the program's session ids (eraseConversation in cli-sessions.ts walks these)
//   message       the engine's own copy of a chat message (an edit changes it, a delete or a purge removes it)
//   chat          what the engine keeps per chat beyond those: removed when the chat is erased for good
import type { Db } from "./projections.ts";

export interface Where {
  threadId: string;
  agentId?: string;
  person?: string;
}
interface Entry {
  /** What the table holds, in a line. */
  holds: string;
  conversation?: (db: Db, w: Required<Pick<Where, "threadId" | "agentId">> & { person?: string }) => number | void;
  message?: (db: Db, messageId: string) => void;
  chat?: (db: Db, threadId: string) => void;
}

const KEY = "thread_id = ? AND agent_id = ? AND person = ?";
const run = (db: Db, sql: string, ...a: unknown[]): number => {
  try {
    return db.run(sql, ...a).changes;
  } catch {
    return 0; // a table this Space has not made yet holds nothing
  }
};

/** Every engine table that holds the words of a chat or what was read for it. */
export const CONTENT: Readonly<Record<string, Entry>> = {
  engine_session_rows: {
    holds: "the loop's log: messages, steps, tool results, and the marks whose bodies are summaries",
    conversation: (db, w) =>
      w.person === undefined
        ? run(db, "DELETE FROM engine_session_rows WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId)
        : run(db, `DELETE FROM engine_session_rows WHERE ${KEY}`, w.threadId, w.agentId, w.person),
  },
  engine_session_covered: {
    holds: "ids of the chat messages a summary was made from",
    conversation: (db, w) =>
      void (w.person === undefined
        ? run(db, "DELETE FROM engine_session_covered WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId)
        : run(db, `DELETE FROM engine_session_covered WHERE ${KEY}`, w.threadId, w.agentId, w.person)),
  },
  engine_session_blobs: {
    holds: "tool results over 32 KB, once by hash",
    conversation: (db) =>
      void run(
        db,
        "DELETE FROM engine_session_blobs WHERE NOT EXISTS (SELECT 1 FROM engine_session_rows r WHERE r.blob = engine_session_blobs.hash)",
      ),
  },
  engine_compactions: {
    holds: "the summary Vyre wrote when it compacted a chat for a program engine",
    conversation: (db, w) =>
      void run(db, "DELETE FROM engine_compactions WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId),
  },
  engine_cli_sessions: {
    holds: "the program's own session ids (the transcript they name is the program's, in its home)",
    conversation: (db, w) =>
      void run(db, "DELETE FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId),
  },
  engine_room_digest: {
    holds: "a model-written summary of the room, handed to the agent as the digest",
    conversation: (db, w) =>
      void run(db, "DELETE FROM engine_room_digest WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId),
  },
  engine_held_notes: {
    holds: "notes for an agent's next turn: what a held call it was waiting on gave back, a file reviewed",
    conversation: (db, w) =>
      void run(db, "DELETE FROM engine_held_notes WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_held_notes WHERE thread_id = ?", threadId),
  },
  engine_keep: {
    holds: "the open steps an agent keeps of what a person asked, in its own words",
    conversation: (db, w) =>
      void run(db, "DELETE FROM engine_keep WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_keep WHERE thread_id = ?", threadId),
  },
  engine_wait_held: {
    holds: "the note a paused agent left itself, until it is turned on again",
    conversation: (db, w) =>
      void run(db, "DELETE FROM engine_wait_held WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_wait_held WHERE thread_id = ?", threadId),
  },
  engine_thread_acted: {
    holds: "which chats had an agent change something, so a failed helper is not run again",
    chat: (db, threadId) => void run(db, "DELETE FROM engine_thread_acted WHERE thread_id = ?", threadId),
  },
  // before engine_swarm: its rows are found through it
  engine_swarm_helper: {
    holds: "what each helper of a swarm reported, in its own words",
    chat: (db, threadId) => {
      run(db, "DELETE FROM engine_swarm_helper WHERE swarm_id IN (SELECT id FROM engine_swarm WHERE thread_id = ?)", threadId);
      run(db, "UPDATE engine_swarm_helper SET words = NULL, word_json = NULL WHERE thread_id = ?", threadId);
    },
  },
  engine_swarm: {
    holds: "a job over a list a person was asked to start: its title, instruction and items",
    chat: (db, threadId) => void run(db, "DELETE FROM engine_swarm WHERE thread_id = ?", threadId),
  },
  engine_messages: {
    holds: "the engine's copy of every chat message",
    message: (db, id) => void run(db, "DELETE FROM engine_messages WHERE id = ?", id),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_messages WHERE thread_id = ?", threadId),
  },
  engine_reply_outbox: {
    holds: "an agent's answer until the chat has it",
    message: (db, id) => void run(db, "DELETE FROM engine_reply_outbox WHERE message_id = ?", id),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_reply_outbox WHERE thread_id = ?", threadId),
  },
  engine_pick_wait: {
    holds: "the event of a message waiting for an agent to be picked: ids, never its words",
    message: (db, id) => void run(db, "DELETE FROM engine_pick_wait WHERE message_id = ?", id),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_pick_wait WHERE thread_id = ?", threadId),
  },
  engine_checkpoint_asks: {
    holds: "ids of the questions the engine asked when a turn reached its ceiling, and who they were put to (no words)",
    chat: (db, threadId) => void run(db, "DELETE FROM engine_checkpoint_asks WHERE thread_id = ?", threadId),
    conversation: (db, w) =>
      void run(db, "DELETE FROM engine_checkpoint_asks WHERE thread_id = ? AND agent_id = ?", w.threadId, w.agentId),
  },
  // the Details of a reply: erased with the reply's own message too, in this order (the blocks and the journal are found through the Details row)
  engine_turn_blocks: {
    holds: "the cards and tool results of each turn, as the reply's Details shows them",
    message: (db, id) =>
      void run(
        db,
        "DELETE FROM engine_turn_blocks WHERE turn_id IN (SELECT turn_id FROM engine_turn_info WHERE reply_message_id = ?)",
        id,
      ),
    chat: (db, threadId) =>
      void run(
        db,
        "DELETE FROM engine_turn_blocks WHERE turn_id IN (SELECT turn_id FROM engine_turns WHERE thread_id = ?)",
        threadId,
      ),
  },
  engine_turn_journal: {
    holds: "each tool call a turn made, with its input and a line of what came back",
    message: (db, id) =>
      void run(
        db,
        "DELETE FROM engine_turn_journal WHERE turn_id IN (SELECT turn_id FROM engine_turn_info WHERE reply_message_id = ?) OR (turn_id LIKE 'job:%' AND substr(call_id, 1, instr(call_id, '|') - 1) IN (SELECT turn_id FROM engine_turn_info WHERE reply_message_id = ?))",
        id,
        id,
      ),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_turn_journal WHERE thread_id = ?", threadId),
  },
  engine_turn_info: {
    holds: "what a reply's Details shows: the account, the cost, the steps",
    message: (db, id) => void run(db, "DELETE FROM engine_turn_info WHERE reply_message_id = ?", id),
    chat: (db, threadId) => void run(db, "DELETE FROM engine_turn_info WHERE thread_id = ?", threadId),
  },
};

/** Every other engine table, and why it holds none of a chat's words. */
export const NO_CONTENT: Readonly<Record<string, string>> = {
  engine_account_limits: "limit windows of an AI account",
  engine_agent_state: "mode and model choices per chat and agent",
  engine_audience_marks: "who read how far, as numbers",
  engine_capture_state: "timestamps of memory capture",
  engine_checkpoint_rules: "a person's ceiling rule: numbers",
  engine_compact_keep: "the person's own 'Keep this every time' setting, not words of the chat",
  engine_talks: "which message an agent's current talk starts at: ids",
  engine_crew_job: "a teammate's work record, owned by the crew and removed with it",
  engine_crew_repo: "a project's repository path",
  engine_crew_wait: "a wait on a crew job: counts and states",
  engine_defaults: "a person's default model choice",
  engine_slim: "byte counts of chats made smaller",
  engine_egress: "network verdicts: host, port, verdict",
  engine_hearts: "who gave a heart to which answer until memory has read it: ids and times",
  engine_helper_tests: "counts of passed and failed checks",
  engine_incident_notes: "notes people write about an incident, not chat words",
  engine_incidents: "incident records: titles and states set by people",
  engine_last_pick: "last model choice",
  engine_limit_cards: "ids of cards",
  engine_limit_asked: "who was asked about a limit: ids",
  engine_limit_raise: "what a limit card raises: ids and numbers",
  engine_limit_stop: "who pressed Stop on a limit card: ids",
  engine_limit_round: "what a limit card raises: ids and numbers",
  engine_mcp_oauth: "sealed connection tokens",
  engine_model_account: "ids",
  engine_model_cache: "model lists of an account",
  engine_my_model: "a person's model choice per agent",
  engine_named_key: "ids of a chat, an agent, a person and a key, and a time",
  engine_model_health: "model states",
  engine_model_limits: "model limit times",
  engine_own_subagent: "a subagent's title and state",
  engine_hello: "ids and a time",
  engine_paid_ok: "ids of a payment ok",
  engine_person_flags: "flags",
  engine_pick_history: "model picks",
  engine_policy: "Space policy values",
  engine_raises: "limit raises: numbers",
  engine_review: "review sampling: ids and states",
  engine_quiet_chats: "ids and a time",
  engine_forum_posted: "ids and a time",
  engine_forum_wakes: "ids of posts and of the agents started for them, a count and a time",
  engine_reviewer: "ids",
  engine_reviewed: "ids of chats, and of the card a reviewer was started for",
  engine_review_job: "ids of chats and of the cards a running check is about, no words",
  engine_review_tries: "a chat id, a count and a time, no words",
  engine_rewind: "sequence numbers",
  engine_routine_chats: "ids",
  engine_routine_own: "ids and a time",
  engine_routine_runs: "ids",
  engine_routine_turns: "ids and states",
  engine_routine_unmet: "ids",
  engine_session_gen: "a number per conversation, moved by an erase",
  engine_spend_caps: "numbers",
  engine_spend_state: "pause state",
  engine_step_turns: "an automation step's result (not a chat)",
  engine_task_baton: "ids and signatures of a task baton",
  engine_thread_device: "ids",
  engine_thread_lease: "a lease holder and time",
  engine_thread_once: "ids",
  engine_thread_place: "where a chat runs",
  engine_thread_queue: "message ids and states, never the words",
  engine_tool_use: "counts per tool",
  engine_turn_fallbacks: "which account took over",
  engine_turn_node: "ids",
  engine_turn_parks: "ids and times",
  engine_turn_stop: "who stopped a turn",
  engine_turn_where: "where a turn ran",
  engine_turns: "a turn's row: ids, times, token counts and the error code",
  engine_typed_message: "ids",
  engine_pressed_message: "ids",
  engine_word: "ids: which person's own message, routine or goal a piece of work goes back to",
  engine_unblock: "ids",
  engine_wait_wakes: "ids of waits whose agent was started",
  engine_usage: "numbers, a model name, and the project and the tool or key a turn was spent through",
  engine_tool_cost: "money a paid tool cost: a tool name, ids and numbers",
  engine_step_usage: "one model step: ids, a model name, the tool or key and numbers",
  engine_usage_item: "ids",
  engine_usage_maker: "ids",
  engine_waits: "ids and a tool name",
};

/** Walk the conversation entries: everything the engine stores for one agent in one chat. Returns how many log rows went. */
export function eraseConversationTables(
  db: Db,
  w: Required<Pick<Where, "threadId" | "agentId">> & { person?: string },
): number {
  let n = 0;
  for (const e of Object.values(CONTENT)) {
    const r = e.conversation?.(db, w);
    if (typeof r === "number") n += r;
  }
  return n;
}

/** The engine's copy of a chat message goes (a delete or a purge). */
export function eraseMessageRows(db: Db, messageId: string): void {
  for (const e of Object.values(CONTENT)) e.message?.(db, messageId);
}

/** What the engine keeps per chat beyond the conversations, for a chat erased for good. */
export function eraseChatTables(db: Db, threadId: string): void {
  for (const e of Object.values(CONTENT)) e.chat?.(db, threadId);
}
