// What is typed on a file reaches an agent, or says why not. Nothing is reported as sent before the message is posted.
import test from "node:test";
import assert from "node:assert/strict";
import { prepare, sayMap } from "./say.ts";

const space = (over: Record<string, unknown> = {}) => {
  const calls: { cap: string; input: unknown }[] = [];
  const answers: Record<string, unknown> = {
    "engine.accounts.list": { accounts: [{ status: "ok" }] },
    "agents.get": { agent: { name: "Dex", status: "asleep" } },
    "agents.list": { agents: [{ agentId: "agt_me", name: "Ada", kind: "assistant" }] },
    "threads.main": { threadId: "th_1" },
    "chat.post": { message: { messageId: "msg_1" } },
    ...over,
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input });
    const a = answers[cap];
    if (a instanceof Error) throw a;
    return a;
  };
  return { call, calls };
};
const ask = { file: "fil_1", name: "Price list.md", text: "make it shorter", by: "agt_dex", key: "k1" };

test("the last editor gets the words, with the file attached and what was marked", async () => {
  const s = space();
  const got = await prepare(s.call, { ...ask, marked: "Line one\nLine two" });
  assert.deepEqual(got.who, { agentId: "agt_dex", name: "Dex", thread: "th_1" });
  assert.deepEqual(got.post, { threadId: "th_1", body: 'About the file "Price list.md":\nmake it shorter\n\nMarked in the file:\n> Line one\n> Line two', attachments: ["fil_1"], idempotencyKey: "k1" });
});

test("a paused or unreadable last editor, or a person, hands it to the person's own Assistant", async () => {
  for (const over of [{ "agents.get": { agent: { name: "Dex", status: "paused" } } }, { "agents.get": new Error("not found") }]) {
    assert.equal((await prepare(space(over).call, ask)).who.name, "Ada");
  }
  assert.equal((await prepare(space().call, { ...ask, by: "usr_1" })).who.name, "Ada");
});

test("with no AI account, or nobody to ask, it says why and posts nothing", async () => {
  await assert.rejects(prepare(space({ "engine.accounts.list": { accounts: [] } }).call, ask), /No AI account is set up/);
  await assert.rejects(prepare(space({ "agents.list": { agents: [] } }).call, { ...ask, by: "usr_1" }), /no agent here to ask/);
});

test("the map posts with chat.post and tells the page who has it", async () => {
  const s = space();
  const input = { ...ask };
  const post = await sayMap.input?.(input, undefined as never, { call: s.call } as never);
  assert.equal(sayMap.cap, "chat.post");
  assert.equal((post as { threadId: string }).threadId, "th_1");
  assert.deepEqual(sayMap.out?.({}, input), { agentId: "agt_dex", name: "Dex", thread: "th_1" });
});
