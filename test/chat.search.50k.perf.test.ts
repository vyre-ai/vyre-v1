// First hits in one search over a company with 50,000 messages, through search.query and the real chat.search as the asker.
// A budget of 200 ms for the first page; the numbers go to the test diagnostic and a failing line.
import test from "node:test";
import assert from "node:assert/strict";
import { timeCpuAsync } from "../testkit/src/cpu-time.ts";
import { query } from "../modules/search/handlers/query.ts";
import { harness as searchHarness } from "../modules/search/fixtures/harness.ts";
import { handlers as chatBase } from "../modules/chat/impl.ts";
import { harness as chatHarness, INTAKE } from "../modules/chat/fixtures/harness.ts";
import { search as chatSearch } from "../modules/chat/handlers/g27.ts";

const THREADS = 200;
const PER = 250;
const BUDGET_MS = 200;
const WORDS = ["harbor", "lease", "lorem", "zzznotfound"];

test("50,000 messages: the first search page comes back inside 200 ms", async (t) => {
  const s = searchHarness({ respond: { "sessions.list": () => ({ sessions: [] }) } });
  const c = chatHarness({ raw: s.raw });
  s.respond["chat.search"] = (input) => chatSearch(c.ctx, input as { q: string; mode?: "keyword" | "meaning" | "hybrid"; limit?: number });
  const threads: string[] = [];
  for (let i = 0; i < THREADS; i++) {
    const started = await chatBase["chat.start"](c.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: `perf-${i}` });
    threads.push(started.thread.threadId);
  }
  const now = c.clock.t;
  const insert =
    "INSERT INTO chat_message (id, thread, threadSeq, author, kind, body, blocks, replyTo, via, depth, attachments, pinned, reactions, editedAt, createdAt, version, updated_at, deleted_at, askedBy) VALUES (?, ?, ?, ?, 'text', ?, '[]', NULL, NULL, 0, '[]', 0, '[]', NULL, ?, 0, ?, NULL, NULL)";
  c.raw.run("BEGIN");
  for (let i = 0; i < THREADS; i++) {
    for (let j = 0; j < PER; j++) {
      const idx = i * PER + j;
      const body =
        idx === 12345 || idx === 49999
          ? "please review the harbor lease before friday"
          : `chat ${idx % 97} lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore`;
      const at = now - 500_000 + idx;
      c.raw.run(insert, `msg_${idx}`, threads[i], j + 1, j % 2 ? INTAKE : "usr_dana", body, at, at);
    }
  }
  c.raw.run("COMMIT");

  const times: Record<string, { cpu: number[]; wall: number[] }> = {};
  for (const q of WORDS) {
    const cpu: number[] = [];
    const wall: number[] = [];
    for (let run = 0; run < 4; run++) {
      const timed = await timeCpuAsync(() => query(s.ctx, { q }));
      const out = timed.out;
      cpu.push(timed.cpuMs);
      wall.push(timed.wallMs);
      if (q === "harbor" || q === "lease") assert.equal(out.hits.some((h) => h.kind === "chat" && h.messageId === "msg_12345"), true, `${q}: found the old message`);
      if (q === "harbor") assert.equal(out.hits[0]?.messageId, "msg_49999", "newest matching message first");
      if (q === "lorem") assert.ok(out.hits.length > 0, "common word finds messages");
      if (q === "zzznotfound") assert.equal(out.hits.filter((h) => h.kind === "chat").length, 0);
    }
    times[q] = { cpu, wall };
  }
  const summary = WORDS.map((q) => {
    const c = times[q]!;
    const worstCpu = Math.max(...c.cpu);
    return `${q} cpu ${c.cpu.map((x) => Math.round(x)).join("/")} ms (worst ${Math.round(worstCpu)}), wall ${c.wall.map((x) => Math.round(x)).join("/")} ms`;
  }).join("; ");
  t.diagnostic(`50,000 chat messages, search.query first page: ${summary}`);
  for (const q of WORDS) assert.ok(Math.max(...times[q]!.cpu) < BUDGET_MS, `${q}: worst CPU ${Math.round(Math.max(...times[q]!.cpu))} ms (budget ${BUDGET_MS} ms); ${summary}`);
});
