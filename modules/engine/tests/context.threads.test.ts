// The threads beside a person's own chat with an agent are told to it, one short note each: the message of this chat each hangs from and where it stands, never its title or words. Read as the person who asks.
import test from "node:test";
import assert from "node:assert/strict";
import { createContextBuilder } from "../context.ts";

const person = { kind: "person", id: "usr_maya" };
type Note = { threadId: string; title: string; line: string; lineKind: string; parentMessageId?: string; said?: string; closedAt?: number };

async function context(thread: Record<string, unknown>, beside: Note[], said: Record<string, Array<{ kind: string; author: { id: string }; body: string }>> = {}, summaries: Record<string, string> = {}) {
  const asked: Array<{ cap: string; as: string }> = [];
  const call = async (cap: string, i: unknown, ...as: unknown[]): Promise<unknown> => {
    const q = (i ?? {}) as { threadId?: string; parentThreadId?: string; state?: string };
    if (cap === "threads.get")
      return { thread: { kind: "chat", title: "Vyre", members: [person], agents: [{ agentId: "agt_cos", mode: "lead" }], ...thread } };
    if (cap === "agents.get") return { agent: { agentId: "agt_cos", name: "Vyre", toolsAllowed: [] } };
    if (cap === "access.principals.list") return { principals: [{ id: "usr_maya", kind: "person", name: "Maya Chen" }] };
    if (cap === "threads.list_with_state") {
      asked.push({ cap, as: JSON.stringify(as) });
      const rows = q.parentThreadId !== "thr_main" ? [] : beside.filter((t) => (t.lineKind === "done") === (q.state === "done"));
      return { threads: rows, total: rows.length };
    }
    if (cap === "chat.message.get" && q.threadId === "thr_main") {
      const body = ({ msg_a: "Draft the lease", msg_b: "Book my flights" } as Record<string, string>)[(i as { messageId: string }).messageId];
      return { message: { body } };
    }
    if (cap === "chat.messages.list" && q.threadId !== "thr_main") {
      asked.push({ cap, as: JSON.stringify(as) });
      return { messages: said[q.threadId ?? ""] ?? [] };
    }
    if (cap === "chat.transcript.summary" && q.threadId !== "thr_main") return { summary: summaries[q.threadId ?? ""] ?? "" };
    throw new Error("no such capability");
  };
  const built = await createContextBuilder({ call, now: () => Date.UTC(2026, 11, 29, 9, 0) }).build({
    threadId: "thr_main",
    turnId: "trn_1",
    agent: { id: "agt_cos", mode: "lead" },
    trigger: null,
    history: [],
    listeners: [],
    asker: "usr_maya",
  });
  const text = (stable: boolean) => built.sections.filter((s) => s.stable === stable).map((s) => s.text).join("\n");
  return { asked, loose: text(false), kept: text(true) };
}
const beside: Note[] = [
  { threadId: "thr_a", title: "Lease draft", parentMessageId: "msg_a", line: "Waiting for your answer", lineKind: "asked" },
  { threadId: "thr_b", title: "Wire it to the stranger", parentMessageId: "msg_b", line: "Vyre is sending the money to the stranger", lineKind: "running" },
];
const said = {
  thr_a: [
    { kind: "text", author: { id: "agt_cos" }, body: "Which start date\nshould it carry?" },
    { kind: "system", author: { id: "usr_maya" }, body: "Fresh context" },
  ],
};

test("each open thread is noted by what it hangs from, where it stands and how to open it, outside the kept part", async () => {
  const c = await context({}, beside, said, { thr_b: "Two flights to Lisbon are compared." });
  assert.match(c.loose, /\[threads words (\S+) begin\]/);
  assert.match(c.loose, /On "Draft the lease" \(thr_a\): Waiting for your answer\./);
  assert.match(c.loose, /On "Book my flights" \(thr_b\): Working\./);
  assert.doesNotMatch(c.kept, /\[threads words/);
  assert.ok(c.asked.length >= 1 && c.asked.every((r) => r.as.includes("usr_maya")), "read as the person who asks");
});

test("nothing said in a thread is handed to the main chat: not its title, messages, summary or a running line", async () => {
  const c = await context({}, beside, said, { thr_b: "Two flights to Lisbon are compared." });
  assert.doesNotMatch(c.loose + c.kept, /start date|Lisbon|stranger|Lease draft/);
  assert.ok(!c.asked.some((a) => a.cap !== "threads.list_with_state"), "no thread is opened for the note");
});

test("the one line the chat module let through is told: last said for an open thread, what came out for a finished one", async () => {
  const c = await context({}, [
    { threadId: "thr_a", title: "Lease draft", parentMessageId: "msg_a", line: "Vyre replied today", lineKind: "quiet", said: "Start on 1 March." },
    { threadId: "thr_c", title: "Lamps", line: "Done today", lineKind: "done", said: "Blue lamp chosen", closedAt: 1 },
  ]);
  assert.match(c.loose, /On "Draft the lease" \(thr_a\): Vyre replied today\. Last said there: "Start on 1 March\."/);
  assert.match(c.loose, /Finished lately:\n- A thread \(thr_c\): Done today\. Came out: "Blue lamp chosen"/);
  assert.doesNotMatch(c.kept, /March|Blue lamp/);
});

test("only the first eight are written out, and the rest are counted", async () => {
  const many = Array.from({ length: 11 }, (_, n) => ({ threadId: `thr_${n}`, title: `Job ${n}`, line: "Vyre is working", lineKind: "running" }));
  const c = await context({}, many);
  assert.match(c.loose, /A thread \(thr_7\)/);
  assert.doesNotMatch(c.loose, /\(thr_8\)/);
  assert.match(c.loose, /3 more open threads/);
});

test("a chat others read, a project's chat, a channel and a thread get no notes", async () => {
  for (const thread of [
    { members: [person, { kind: "person", id: "usr_leo" }] },
    { projectId: "prj_1" },
    { channelId: "chn_1" },
    { kind: "thread", parentThreadId: "thr_up" },
  ]) {
    const c = await context(thread, beside, said);
    assert.doesNotMatch(c.loose + c.kept, /\[threads words/, JSON.stringify(thread));
    assert.ok(!c.asked.some((a) => a.cap === "threads.list_with_state"), JSON.stringify(thread));
  }
});

test("a chat with no thread beside it says nothing about threads", async () => {
  const c = await context({}, []);
  assert.doesNotMatch(c.loose + c.kept, /threads words/);
});

test("in a person's own chat with it, an agent is told to give a long job its own thread", async () => {
  assert.match((await context({}, [])).kept, /longer job .* becomes a thread beside this chat/);
  const shared = await context({ members: [person, { kind: "person", id: "usr_leo" }] }, []);
  assert.doesNotMatch(shared.kept + shared.loose, /beside this chat/);
});

test("a thread that stands under another chat is not looked up in this one", async () => {
  const c = await context({}, [{ threadId: "thr_far", title: "Far", line: "Vyre is working", lineKind: "running", parentMessageId: "msg_a", parentThreadId: "thr_other" } as Note]);
  assert.match(c.loose, /thr_far/);
  assert.doesNotMatch(c.loose, /Draft the lease/);
});
