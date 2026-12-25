// The agent is told which message a person answers (slide to answer): one line, read as the person who asks, outside the cached part, and nothing when that message cannot be read.
import test from "node:test";
import assert from "node:assert/strict";
import { createContextBuilder } from "../context.ts";
import type { StoredMessage, TurnInput } from "../../../agent/src/turn-engine/types.ts";

const said = (id: string, kind: "person" | "agent", body: string): StoredMessage => ({
  id,
  threadId: "thr_1",
  threadSeq: 1,
  author: { kind, id: kind === "person" ? "usr_maya" : "agt_docs" },
  mentions: [],
  depth: 0,
  body,
});
type Msg = { messageId: string; author: { kind: string; id: string }; body: string; replyTo?: string };

async function context(messages: Record<string, Record<string, Msg>>, input: Partial<TurnInput>, thread: Record<string, unknown> = {}) {
  const reads: Array<{ threadId: string; messageId: string; as: string }> = [];
  const call = async (cap: string, i: unknown, ...as: unknown[]): Promise<unknown> => {
    if (cap === "threads.get")
      return {
        thread: {
          kind: "chat",
          title: "Intake desk",
          members: [{ kind: "person", id: "usr_maya" }],
          agents: [{ agentId: "agt_intake", mode: "lead" }, { agentId: "agt_docs", mode: "listen" }],
          ...thread,
        },
      };
    if (cap === "agents.get") return { agent: { agentId: "agt_intake", name: "Intake", toolsAllowed: [] } };
    if (cap === "access.principals.list")
      return { principals: [{ id: "usr_maya", kind: "person", name: "Maya Chen" }, { id: "agt_docs", kind: "agent", name: "Docs" }] };
    if (cap === "chat.message.get") {
      const q = i as { threadId: string; messageId: string };
      reads.push({ ...q, as: JSON.stringify(as) });
      const m = messages[q.threadId]?.[q.messageId];
      if (m) return { message: m };
    }
    throw new Error("no such capability");
  };
  const built = await createContextBuilder({ call, now: () => Date.UTC(2026, 11, 25, 9, 0) }).build({
    threadId: "thr_1",
    turnId: "trn_1",
    agent: { id: "agt_intake", mode: "lead" },
    trigger: null,
    history: [],
    listeners: [],
    asker: "usr_maya",
    ...input,
  });
  const text = (stable: boolean) => built.sections.filter((s) => s.stable === stable).map((s) => s.text).join("\n");
  return { reads, loose: text(false), kept: text(true) };
}
const answer: Msg = { messageId: "m2", author: { kind: "person", id: "usr_maya" }, body: "Shorter please", replyTo: "m1" };
const draft: Msg = { messageId: "m1", author: { kind: "agent", id: "agt_docs" }, body: "Here is the\nlease draft." };
const trigger = said("m2", "person", "Shorter please");

test("the answered message is told with its writer and words, as data, outside the cached part", async () => {
  const c = await context({ thr_1: { m1: draft, m2: answer } }, { trigger });
  assert.match(c.loose, /\[answered words (\S+) begin\]\n.*Shorter please.*Docs.*Here is the lease draft\.\n\[answered words \1 end\]/);
  assert.doesNotMatch(c.kept, /lease draft/);
  assert.ok(c.reads.length >= 2 && c.reads.every((r) => r.as.includes("usr_maya")), "read as the person who asks");
});

test("messages that waited are told too, and an agent's message is not looked up", async () => {
  const c = await context(
    { thr_1: { m1: draft, m2: answer, m3: { ...answer, messageId: "m3", body: "And the date" }, m4: { ...draft, messageId: "m4", replyTo: "m1" } } },
    { waiting: [trigger, said("m4", "agent", "x")], trigger: said("m3", "person", "And the date") },
  );
  assert.match(c.loose, /Shorter please.*lease draft/);
  assert.match(c.loose, /And the date.*lease draft/);
  assert.ok(!c.reads.some((r) => r.messageId === "m4"));
});

test("a message in the chat above a thread is found there", async () => {
  const c = await context({ thr_up: { m1: draft, m2: answer } }, { trigger }, { kind: "thread", parentThreadId: "thr_up" });
  assert.match(c.loose, /answered words/);
});

test("nothing is said for an ordinary message, or when the answered one cannot be read", async () => {
  const { replyTo: _none, ...plain } = answer;
  const ordinary = await context({ thr_1: { m2: plain } }, { trigger });
  assert.ok(ordinary.reads.some((r) => r.messageId === "m2"), "it looked");
  assert.doesNotMatch(ordinary.loose, /answered words/);
  const deleted = await context({ thr_1: { m2: answer } }, { trigger });
  assert.ok(deleted.reads.some((r) => r.messageId === "m1"), "it looked");
  assert.doesNotMatch(deleted.loose, /answered words/);
});
