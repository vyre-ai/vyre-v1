// An agent in a project's chat is told the project's goal, as the person who asks may see it.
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

async function told(goals: unknown[] | undefined, thread: Record<string, unknown> = { projectId: "prj_1" }) {
  const seen: { cap: string; input: unknown; as?: string | undefined }[] = [];
  const answers: Record<string, unknown> = {
    "agents.get": { agent: { agentId: "agt_a", name: "Ada" } },
    "threads.get": { thread: { kind: "chat", members: [{ kind: "person", id: "usr_olivia" }], agents: [], ...thread } },
    ...(goals ? { "goals.list": { goals } } : {}),
  };
  const call = async (cap: string, i: unknown, as?: string): Promise<unknown> => {
    seen.push({ cap, input: i, as });
    if (answers[cap] === undefined) throw new Error(`no ${cap}`);
    return answers[cap];
  };
  const ctx = await createContextBuilder({ call, now: () => 1 }).build(input);
  return { s: ctx.sections.find((x) => x.id === "goal"), seen };
}

test("a chat of a project with a goal is told it, read as the person who asks", async () => {
  const { s, seen } = await told([{ id: "gol_1", title: "Have the\nsite live" }]);
  assert.match(s?.text ?? "", /The goal of this project is "Have the site live" \(goal gol_1\)/);
  assert.deepEqual(seen.filter((x) => x.cap === "goals.list"), [{ cap: "goals.list", input: { scope: "project", projectId: "prj_1", open: true }, as: "usr_olivia" }]);
});

test("no goal, a refused read and a chat of no project tell nothing", async () => {
  assert.equal((await told([])).s, undefined);
  assert.equal((await told(undefined)).s, undefined);
  const none = await told([{ id: "gol_1", title: "Secret" }], {});
  assert.equal(none.s, undefined);
  assert.ok(!none.seen.some((x) => x.cap === "goals.list"));
});
