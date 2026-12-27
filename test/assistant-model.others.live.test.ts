// What a person's own Assistant answers with (model, account, effort) is that person's to choose, also in a chat it was brought into. For a colleague and for a guest of that chat it is an agent that does not exist.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";

type W = Awaited<ReturnType<typeof world>>;
type Call = (cap: string, input: Record<string, unknown>) => Promise<{ status: number; data: Record<string, unknown> }>;
let w: W;
let room: W["pub"];
let main = "";
let mine = "";
let n = 0;
const as = (token: string): Call => (cap, input) => api(w.d, token, cap, { idempotencyKey: `am-${++n}`, ...input }) as ReturnType<Call>;

/** Everything the server keeps of what this agent answers with in the chat. */
const kept = (agentId: string): string =>
  JSON.stringify([
    w.d.db!.all("SELECT model, provider, effort, accountRef, accountPick, mode FROM chat_thread_agent WHERE thread = ? AND agentId = ? AND deleted_at IS NULL", main, agentId),
    w.d.db!.all("SELECT * FROM engine_agent_state WHERE thread_id = ? AND agent_id = ?", main, agentId),
  ]);

const PICK = { model: "gpt-4o-mini", provider: "openai" };
const WAYS: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ["only the model", "engine.set_model", PICK],
  ["only the effort", "engine.set_model", { ...PICK, effort: "max" }],
  ["model and account", "engine.set_model", { ...PICK, accountRef: "#OpenAI" }],
  ["another engine", "engine.switch", { ...PICK, driver: "openai" }],
  ["the chat told directly", "threads.agent.configure", { ...PICK, accountRef: "#OpenAI" }],
  ["the chat told to forget the account", "threads.agent.configure", { accountRef: null }],
  ["the agent itself", "threads.agent.configure", { ...PICK, scope: "agent" }],
];

before(async () => {
  w = await world();
  mine = (await w.o("agents.create", { name: "Pip", role: "Help me." })).agent.agentId as string;
  w.d.db!.run("UPDATE agents_agent SET kind = ? WHERE id = ?", "assistant", mine);
  // its own channel, not one that was already talked in: the engine learns who is in a chat when it first opens it
  room = (await w.o("channels.create", { name: "launch", visibility: "public", memberIds: [w.maya.personId], agentIds: [mine, w.agent] })).channel;
  main = room.mainThreadId;
  await w.o("threads.add_agent", { threadId: main, agentId: mine, mode: "lead" });
});
after(async () => {
  await w?.stop();
});

test("a colleague in the chat can not choose what somebody else's Assistant answers with, by any way", async () => {
  const maya = as(w.maya.token);
  assert.equal((await maya("threads.get", { threadId: main })).status, 200, "she is in the chat");
  const before = kept(mine);
  for (const [what, cap, input] of WAYS) {
    const r = await maya(cap, { threadId: main, agentId: mine, ...input });
    assert.equal(r.status, 404, `${what}: ${JSON.stringify(r.data).slice(0, 300)}`);
    assert.match(JSON.stringify(r.data), /That agent does not exist\./, what);
  }
  const unnamed = await maya("engine.switch", { threadId: main, driver: "openai", ...PICK });
  assert.equal(unnamed.status, 404, `the lead, not named: ${JSON.stringify(unnamed.data).slice(0, 300)}`);
  assert.equal(kept(mine), before, "nothing was kept");
});

test("nor can a guest of the chat", async () => {
  const g = await w.invite(room, "reply", "gil@example.com", "gil");
  const before = kept(mine);
  for (const [what, cap, input] of WAYS) {
    const r = await g.call(cap, { threadId: main, agentId: mine, ...input });
    assert.ok(r.status === 404 || r.status === 403, `${what}: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  }
  assert.equal(kept(mine), before, "nothing was kept");
});

test("its own person still chooses, and a teammate everybody uses can still be set by a colleague", async () => {
  for (const [what, cap, input] of WAYS.filter(([, c, i]) => c !== "engine.switch" && i["scope"] === undefined)) {
    const r = await as(w.d.token)(cap, { threadId: main, agentId: mine, ...input });
    assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.data).slice(0, 300)}`);
  }
  assert.match(kept(mine), /gpt-4o-mini/);
  const r = await as(w.maya.token)("engine.set_model", { threadId: main, agentId: w.agent, ...PICK });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  assert.match(kept(w.agent), /gpt-4o-mini/);
});
