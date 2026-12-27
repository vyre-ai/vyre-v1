// An agent is told how the person it answers works, from that person's own page Instructions, and only where nobody else reads the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { createContextBuilder } from "../context.ts";
import type { StoredMessage, TurnInput } from "../../../agent/src/turn-engine/types.ts";

const input: TurnInput = {
  threadId: "thr_1",
  turnId: "trn_1",
  agent: { id: "agt_a", mode: "lead" },
  history: [],
  listeners: [],
  asker: "usr_olivia",
  trigger: { id: "msg_1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_olivia" }, mentions: [], depth: 0, body: "go" } as StoredMessage,
};

async function told(page: unknown, asked: { input: unknown; as?: string | undefined }[] = []): Promise<string | undefined> {
  const call = async (cap: string, i: unknown, as?: string): Promise<unknown> => {
    if (cap === "agents.get") return { agent: { agentId: "agt_a", name: "Ada" } };
    if (cap === "threads.get") return { thread: { kind: "chat", members: [{ kind: "person", id: "usr_olivia" }], agents: [] } };
    if (cap === "memory.page.get" && page !== undefined) {
      asked.push({ input: i, as });
      return page;
    }
    throw new Error("no " + cap);
  };
  const ctx = await createContextBuilder({ call, now: () => 1 }).build(input);
  return ctx.sections.find((s) => s.id === "yours")?.text;
}

test("the person's own page is read as that person, for this chat, and stands in the context as their words", async () => {
  const asked: { input: unknown; as?: string | undefined }[] = [];
  const text = await told({ page: { pageId: "pag_1", title: "Instructions" }, notes: "Answer short. Never use emoji." }, asked);
  assert.match(text ?? "", /\[own words ([0-9a-f]{16}) begin\]\nAnswer short\. Never use emoji\.\n\[own words \1 end\]/);
  assert.deepEqual(asked, [{ input: { title: "Instructions", layer: "person", threadId: "thr_1" }, as: "usr_olivia" }]);
});

test("a page that may not be opened in this chat, and an empty one, leave nothing behind", async () => {
  assert.equal(await told(undefined), undefined);
  assert.equal(await told({ page: { pageId: "pag_1", title: "Instructions" }, notes: "  " }), undefined);
});

test("a person or a project with no Instructions page is nothing written: the page is not asked for, so nothing is refused", async () => {
  const asked: string[] = [];
  const call = async (cap: string): Promise<unknown> => {
    asked.push(cap);
    if (cap === "agents.get") return { agent: { agentId: "agt_a", name: "Ada" } };
    if (cap === "threads.get") return { thread: { kind: "chat", scopeType: "project", scopeId: "prj_1", members: [{ kind: "person", id: "usr_olivia" }], agents: [] } };
    if (cap === "memory.page.list") return { pages: [{ title: "Notes on instructions" }], total: 1 };
    throw new Error("no " + cap);
  };
  const ctx = await createContextBuilder({ call, now: () => 1 }).build(input);
  assert.equal(ctx.sections.find((s) => s.id === "yours" || s.id === "project"), undefined);
  assert.equal(asked.filter((c) => c === "memory.page.list").length, 2);
  assert.equal(asked.includes("memory.page.get"), false);
});
