// An alarm is words that run later. One saved or changed from a chat that read a stranger's words keeps their mark.
import test from "node:test";
import assert from "node:assert/strict";
import { createTextSource } from "../src/seams/text-source.ts";

const AGENT = "agt_0190000000004000800000000000000a";
const OLD = "rtn_0190000000004000800000000000000b";

/** The ids that were labelled as holding a stranger's words. */
const labelled = async (chatReadMail: boolean): Promise<string[]> => {
  const marked: string[] = [];
  const source = createTextSource({
    db: {
      all: (sql: string) => (chatReadMail && sql.includes("FROM gate_taint") ? [{ thread_id: "thr_1", source: "text:mail.get" }] : []),
      run: (sql: string, ...args: unknown[]) => {
        if (sql.startsWith("INSERT INTO gate_text_source")) marked.push(String(args[0]));
        return { changes: 1 };
      },
    },
    records: { all: () => [] },
    now: () => Date.UTC(2026, 11, 30),
    guest: () => undefined,
    subject: () => "/agentId",
    threads: (chat) => [chat],
    mark: async () => {},
  });
  const cap = { name: "agents.routine.save", effects: "write", emits: ["agent.routine_changed"] } as unknown as Parameters<typeof source.begin>[0];
  const seed = { principal: { kind: "agent", id: AGENT }, thread: "thr_1" } as Parameters<typeof source.begin>[2];
  const input = { agentId: AGENT, routineId: OLD, title: "t", prompt: "p", cron: "0 9 * * *" };
  const write = source.begin(cap, input, seed);
  await write?.wrote([{ type: "agent.routine_changed", entityId: AGENT, payload: { agentId: AGENT, routineId: OLD, op: "updated" } }] as never, { routine: { routineId: OLD } });
  return marked;
};

test("changing an alarm after reading a stranger's words marks the alarm", async () => {
  assert.ok((await labelled(true)).includes(OLD));
});

test("changing an alarm in a clean chat marks nothing", async () => {
  assert.deepEqual(await labelled(false), []);
});
