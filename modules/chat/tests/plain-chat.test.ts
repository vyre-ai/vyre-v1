// A plain Claude or ChatGPT chat in a folder: no agent is picked, only the service. The person's Assistant answers underneath and the seat says it is plain.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { DANA, INTAKE, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<{ thread: { agents: { plain?: boolean }[] } }>>;
const ASSISTANT = INTAKE;
const FOLDER = "fld_00000000000000000000000001";
let n = 0;
const start = (hn: Harness, input: Record<string, unknown>) =>
  h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [], idempotencyKey: `p${++n}`, ...input });
const world = () => {
  const asked: unknown[] = [];
  const hn = harness({ calls: { "agents.assistant_of": (input: unknown) => (asked.push(input), { agentId: ASSISTANT }) } });
  return { hn, asked };
};

test("no agent and a service picked, in a folder: the person's Assistant answers as a plain seat on that service", async () => {
  const { hn, asked } = world();
  const { thread } = await start(hn, { folderId: FOLDER, provider: "openai", first: "What is in here?" });
  assert.deepEqual(asked, [{ personId: DANA }]);
  assert.deepEqual(thread.agents, [{ agentId: ASSISTANT, mode: "lead", provider: "openai", plain: true }]);
});

test("a chat with an agent picked is not plain", async () => {
  const { hn, asked } = world();
  const { thread } = await start(hn, { folderId: FOLDER, provider: "openai", agentIds: [INTAKE] });
  assert.deepEqual(asked, []);
  assert.equal(thread.agents[0]?.plain, undefined);
});

test("no agent and no service, or no folder, is still refused", async () => {
  const { hn } = world();
  for (const input of [{ folderId: FOLDER }, { provider: "openai" }])
    assert.equal(await failure(() => start(hn, input)), "validation.bad_input");
});

test("a person with no Assistant is told so", async () => {
  const hn = harness({ calls: { "agents.assistant_of": () => ({}) } });
  assert.equal(await failure(() => start(hn, { folderId: FOLDER, provider: "anthropic" })), "validation.bad_input");
});
