// A chat with two agents for the tests of the work beside it (work-view.ts): what was typed, queued, run, asked and kept is written straight into the tables, at a chosen time.
import { ensureExtra } from "../handlers/extra/schema.ts";
import { ensureInfo } from "../handlers/extra/reply-info.ts";
import { workView } from "../handlers/work-view.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { shippedModels } from "../live-models.ts";
import { harness, NOW } from "./harness.ts";

export const T = "thr_work",
  A = "agt_mira",
  B = "agt_dex";
const MODEL = shippedModels("claude_code")[0]?.id ?? "";

interface Msg {
  messageId: string;
  threadSeq: number;
  author: { kind: string; id: string };
  body: string;
  blocks: unknown[];
  createdAt: number;
}

export function world() {
  const h = harness({ threads: [{ threadId: T, agents: [{ agentId: A, mode: "lead" }, { agentId: B, mode: "listen" }] }] });
  ensure(h.db);
  ensureExtra(h.db);
  ensureInfo(h.db);
  const me = h.ctx.principal.id;
  const messages: Msg[] = [];
  const stub: Record<string, (i: Record<string, unknown>) => unknown> = {
    "engine.accounts.list": () => ({ accounts: [] }),
    "engine.account.resolve": () => ({}),
    "access.principals.get": (i) => ({ principal: { name: (i["principal"] as { id: string }).id === A ? "Mira" : "Dex" } }),
    "machines.list": () => ({ machines: [] }),
    "chat.helpers.list": () => ({ helpers: [] }),
    "runs.node.find": () => ({ byThread: {}, byKey: {} }),
    "runs.tree.find": () => ({ roots: [] }),
    "tasks.needs_you": () => ({ items: [], total: 0 }),
    "chat.messages.list": (i) => {
      const before = (i["before"] as number | undefined) ?? Infinity;
      const all = messages.filter((m) => m.threadSeq < before);
      return { messages: all.slice(-200), hasMore: all.length > 200 };
    },
  };
  const ctx: EngineCtx = {
    ...h.ctx,
    async call(cap, input) {
      const s = stub[cap];
      return s ? s(input as Record<string, unknown>) : h.ctx.call(cap, input);
    },
  };
  let n = 0;
  const post = (author: string, body: string, at: number, blocks: unknown[] = []): string => {
    const messageId = `msg_${messages.length + 1}`;
    messages.push({ messageId, threadSeq: messages.length + 1, author: { kind: author.startsWith("usr_") ? "person" : "agent", id: author }, body, blocks, createdAt: at });
    return messageId;
  };
  return {
    h,
    ctx,
    me,
    stub,
    post,
    /** A person types a message; it is queued for these agents, `late` after it was written. */
    typed(body: string, at: number, agents: string[], state = "consumed", reason: string | null = null, kind = "message", late = 0): string {
      const id = post(me, body, at);
      h.db.run("INSERT INTO engine_typed_message (message_id, thread_id, at) VALUES (?, ?, ?)", id, T, at);
      h.db.run("INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at) VALUES (?, ?, ?, 'person', ?, '[]', 0, ?, ?)", id, T, messages.length, me, body, at);
      for (const a of agents) {
        n += 1;
        h.db.run("INSERT INTO engine_thread_queue (thread_id, qseq, kind, message_id, agent_id, from_principal, priority, state, enqueued_at, routine, steer, stop_reason) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 0, ?)", T, n, kind, id, a, me, state, at + late, reason);
      }
      return id;
    },
    /** A row of the queue that nobody typed now: an agent woken by itself, or the same message sent once more. */
    row(agent: string, at: number, o: { messageId?: string; from?: string; about?: string } = {}) {
      n += 1;
      h.db.run("INSERT INTO engine_thread_queue (thread_id, qseq, kind, message_id, agent_id, from_principal, priority, state, enqueued_at, routine, steer, about) VALUES (?, ?, ?, ?, ?, ?, 0, 'done', ?, 0, 0, ?)", T, n, o.messageId ? "message" : "wake", o.messageId ?? null, agent, o.from ?? me, at, o.about ?? null);
    },
    turn(agent: string, from: number, to: number | undefined, state: string, o: { asker?: string; cost?: number } = {}): string {
      const id = `trn_${agent}_${from}`;
      const q = (h.rows("SELECT MAX(qseq) AS q FROM engine_thread_queue WHERE agent_id = ?", agent)[0]?.["q"] as number | null) ?? ++n;
      const seq = 1000 + from - NOW + 10_000_000;
      h.db.run(
        `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, account_ref, engine, model, placement, state, trace_id, run_id, qseq, row_qseq, started_at, ended_at, tokens_in, tokens_out, cost_micros, error, retry_of)
         VALUES (?, ?, ?, ?, NULL, 'claude_code', ?, 'host', ?, ?, NULL, ?, ?, ?, ?, 1000, 100, ?, NULL, NULL)`,
        id, T, agent, o.asker ?? me, MODEL, state, "0".repeat(32), seq, q, from, to ?? null, o.cost ?? 0,
      );
      if (state === "running") {
        h.db.run("INSERT OR REPLACE INTO engine_thread_lease (thread_id, holder, expires_at, turn_id) VALUES (?, 'host', ?, ?)", T, NOW + 60_000, id);
        h.db.run("UPDATE engine_thread_queue SET state = 'running' WHERE thread_id = ? AND qseq = ?", T, q);
      }
      return id;
    },
    steps(agent: string, steps: unknown[], person = me) {
      h.db.run("INSERT OR REPLACE INTO engine_keep (thread_id, agent_id, person, steps, qseq, at) VALUES (?, ?, ?, ?, 1, ?)", T, agent, person, JSON.stringify(steps), NOW - 500);
    },
    own(id: string, o: { from: number; to?: number; state: string; command?: boolean; asker?: string }) {
      h.db.run("INSERT INTO engine_own_subagent (thread_id, call_id, agent_id, turn_id, asker, title, state, started_at, ended_at, background, command) VALUES (?, ?, ?, 'trn_x', ?, 'Build the app', ?, ?, ?, 1, ?)", T, id, A, o.asker ?? me, o.state, o.from, o.to ?? null, o.command ? 1 : 0);
    },
    view: (at?: number) => workView(ctx, { threadId: T, ...(at === undefined ? {} : { at }) }),
  };
}
export const question = (state: string, more: object = {}) => ({ type: "question", id: "blk_q", v: 1, state, data: { prompt: "Which price?", ...more } });
export const kinds = (v: { missing: Array<{ kind: string }> }): string[] => v.missing.map((m) => m.kind);
