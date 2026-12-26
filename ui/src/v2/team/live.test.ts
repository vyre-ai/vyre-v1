// The Team live map over a fake client: each name calls the capability it should, with the input the server accepts, and the answer arrives in the screen\x27s shape.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { contractErrors } from "../../../../modules/agents/fixtures/harness.ts";
import { maps, nameFor } from "./live.ts";

const ID = "agt_0123456789abcdef0123456789abcdef";
const agent = { agentId: ID, name: "Intake", kind: "agent", face: "f.dome.coral.cap", team: "Legal", role: "Takes intake.", status: "idle", ownerId: "usr_1", hasComputer: false, toolsAllowed: [], toolsDenied: ["x"], vaultKeys: [] };

function world(answers: Record<string, unknown>) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input: input as Record<string, unknown> });
      return answers[cap] ?? {};
    },
  };
  return { calls, data: createLiveProvider(client, maps, createTestClock(0)) };
}

test("the list and a profile carry the face, the team and the role", async () => {
  const w = world({ "agents.list": { agents: [agent] }, "agents.get": { agent } });
  const list = (await w.data.get("team.list", {})) as { members: unknown[] };
  assert.deepEqual(list.members[0], { id: ID, name: "Intake", role: "Takes intake.", team: "Legal", face: "f.dome.coral.cap", ownerId: "usr_1", status: "idle", outside: false, assistant: false });
  const p = (await w.data.get("team.profile", { id: ID })) as { tools: unknown };
  assert.deepEqual(p.tools, { allowed: [], denied: ["x"] });
  assert.equal(w.calls[1]!.input.agentId, ID);
});

test("what is sent as a new agent's name is what was typed, cleaned, and never the description", async () => {
  const w = world({ "agents.create": { agent } });
  assert.deepEqual(await w.data.act("team.create", { name: " Shorts / Editor ", role: "Runs our YouTube / shorts\n channel", team: "Marketing", onlyMe: true, key: "k1" }), { id: ID });
  const sent = w.calls[0]!.input;
  assert.equal(sent.name, "Shorts Editor");
  assert.equal(sent.role, "Runs our YouTube / shorts channel");
  assert.equal(sent.sharing, "me");
  assert.deepEqual(contractErrors("agents.create", "in", sent), []);
  assert.equal(nameFor({ name: "" }), "");
});

test("moving a line, joining a team and forgetting a lesson send what the server accepts", async () => {
  const w = world({});
  await w.data.act("team.line", { id: ID, act: "send", asks: false });
  await w.data.act("team.join", { id: ID, team: "Coders" });
  await w.data.act("team.forget", { id: ID, line: "Reply in two lines." });
  await w.data.act("team.draft", { sentence: "a developer" }).catch(assert.ok);
  assert.deepEqual(w.calls.slice(0, 3).map((c) => c.cap), ["gate.agent_lines.set", "agents.team.set", "agents.instruction.remove"]);
  for (const c of w.calls.slice(1, 3)) assert.deepEqual(contractErrors(c.cap, "in", c.input), [], c.cap);
});

test("an agent's threads are the chats it is in, latest first", async () => {
  const row = (threadId: string, lastAt: number, agents: string[]) => ({ threadId, title: threadId, preview: "p", lastAt, agents, working: false });
  const w = world({ "chat.recent": { starred: [row("a", 1, [ID])], today: [row("b", 5, [ID, "agt_other"])], yesterday: [row("c", 9, ["agt_other"])], earlier: [] } });
  const got = (await w.data.get("team.chats", { id: ID })) as { chats: { id: string }[] };
  assert.deepEqual(got.chats.map((c) => c.id), ["b", "a"]);
});

test("a thread knows if it is the main one, shared or in a project, and what waits in it", async () => {
  const row = (threadId: string, more: Record<string, unknown>) => ({ threadId, title: threadId, kind: "chat", lastAt: 1, agents: [ID], working: false, ...more });
  const w = world({
    "chat.recent": { starred: [], today: [row("a", { mainWith: ID }), row("b", { people: ["usr_2"] }), row("c", { projectId: "p1" })], yesterday: [], earlier: [] },
    "tasks.needs_you": { items: [{ task: { id: "t1", askThreadId: "c", ask: { question: "Send it?" } } }, { task: { id: "t2" } }] },
  });
  const got = (await w.data.get("team.chats", { id: ID })) as { chats: Record<string, unknown>[] };
  assert.deepEqual(got.chats.map((c) => [c["main"], c["shared"], c["projectId"]]), [[true, false, undefined], [false, true, undefined], [false, false, "p1"]]);
  const asks = (await w.data.get("team.asks", {})) as { asks: { thread: string }[] };
  assert.deepEqual(asks.asks.map((a) => a.thread), ["c", ""], "one asked outside any chat is kept, so the agent that waits is still shown");
});

test("words for an agent go to the main chat as a post the server accepts", async () => {
  const w = world({ "threads.main": { thread: { threadId: "thr_0123456789abcdef0123456789abcdef" } } });
  const { threadId } = (await w.data.act("team.main", { id: ID })) as { threadId: string };
  await w.data.act("team.post", { threadId, text: "Hello", key: "team:1" });
  assert.deepEqual(w.calls.map((c) => c.cap), ["threads.main", "chat.post"]);
  assert.deepEqual(w.calls[1]!.input, { threadId, body: "Hello", idempotencyKey: "team:1" });
});

test("the hello after a new agent asks the engine for it, and answers with the chat", async () => {
  const w = world({ "engine.hello": { threadId: "thr_1" } });
  assert.deepEqual(await w.data.act("team.hello", { id: ID }), { threadId: "thr_1" });
  assert.deepEqual(w.calls, [{ cap: "engine.hello", input: { agentId: ID } }]);
});

test("a new rule is sent as the server accepts it", async () => {
  const w = world({});
  await w.data.act("team.teach", { id: ID, line: "One question per email." });
  assert.equal(w.calls[0]!.cap, "agents.instruction.append");
  assert.deepEqual(contractErrors("agents.instruction.append", "in", w.calls[0]!.input), []);
});

test("suspending and letting back in send what the server accepts, and suspended people are asked for", async () => {
  const w = world({ "members.list": { people: [{ id: "usr_2", name: "Dee", status: "suspended", roles: ["rol_owner"] }] } });
  assert.deepEqual(await w.data.get("team.suspended", {}), { people: [{ id: "usr_2", name: "Dee", owner: true }] });
  assert.equal(w.calls[0]!.input.status, "suspended");
  await w.data.get("team.active", {});
  await w.data.act("team.suspend", { id: "usr_2" });
  await w.data.act("team.letback", { id: "usr_2" });
  assert.deepEqual(w.calls.map((c) => c.cap), ["members.list", "members.list", "members.suspend", "members.reactivate"]);
  for (const c of w.calls) assert.deepEqual(contractErrors(c.cap, "in", c.input), [], c.cap);
});

const acct = (ref: string, more: Record<string, unknown> = {}) => ({ ref, driver: "anthropic", kind: "api_key", title: ref, mine: false, status: "ok", ...more });
const models = (...rows: [string, boolean, string?][]) => ({ models: rows.map(([model, allowed, reason]) => ({ provider: "anthropic", model, title: model, driver: "anthropic", allowed, ...(reason ? { reason } : {}) })) });
async function listFor(answers: Record<string, unknown>) {
  const w = world(answers);
  const got = (await w.data.get("team.models", { id: ID })) as { models: { id: string }[] };
  return { ids: got.models.map((m) => m.id), asked: w.calls.filter((c) => c.cap === "engine.models.list").map((c) => c.input["accountRef"]) };
}

test("the models offered for an agent are those of the Space's accounts, without the ones the Space's rule keeps out", async () => {
  const got = await listFor({
    "agents.get": { agent },
    "engine.accounts.list": { accounts: [acct("#Team"), acct("#Mine", { mine: true }), acct("#Off", { status: "expired" })] },
    "engine.models.list": models(["claude-sonnet-5-5", true], ["claude-opus-5-5", false, "policy_model"], ["claude-haiku-5", false, "checking"]),
  });
  assert.deepEqual(got, { ids: ["claude-sonnet-5-5", "claude-haiku-5"], asked: ["#Team"] });
});

test("an agent that always runs on one account is offered that account's models, and a Space with no shared account offers your own", async () => {
  const accounts = { accounts: [acct("#Team"), acct("#Own_Key", { mine: true })] };
  const pinned = await listFor({ "agents.get": { agent: { ...agent, accountPolicy: "key", accountKey: "#Own_Key" } }, "engine.accounts.list": accounts, "engine.models.list": models(["m1", true]) });
  assert.deepEqual(pinned.asked, ["#Own_Key"]);
  const own = await listFor({ "agents.get": { agent }, "engine.accounts.list": { accounts: [acct("#Own_Key", { mine: true })] }, "engine.models.list": models(["m1", true]) });
  assert.deepEqual(own.asked, ["#Own_Key"]);
});

test("picking a model saves it on the agent, and picking the usual one clears it", async () => {
  const w = world({});
  await w.data.act("team.model", { id: ID, model: "claude-opus-5-5" });
  await w.data.act("team.model", { id: ID, model: "" });
  assert.deepEqual(w.calls.map((c) => c.input["patch"]), [{ model: "claude-opus-5-5" }, { model: null }]);
  for (const c of w.calls) assert.deepEqual(contractErrors("agents.update", "in", c.input), []);
});

test("what an agent did: finished jobs and posts are asked for in a way the server accepts, and arrive in the screen's shape", async () => {
  const task = { id: "tsk_1", title: "Emails", summary: "40 sent", updatedAt: 5, askThreadId: "thr_1" };
  const post = { postId: "pst_1", by: { kind: "agent", id: ID }, body: "Done", place: "project", projectId: "prj_1", parentId: "pst_0", reactions: [{ reaction: "agree", count: 4 }, { reaction: "thanks", count: 2 }], createdAt: 7 };
  const w = world({ "tasks.list": { tasks: [task, { id: "tsk_2", title: "Bare", updatedAt: 4 }], total: 9, next: "c1" }, "forum.did": { posts: 1, answers: 2, thanks: 3, did: [post] } });
  assert.deepEqual(await w.data.get("team.jobs", { id: ID }), { jobs: [{ id: "tsk_1", title: "Emails", line: "40 sent", at: 5, thread: "thr_1" }, { id: "tsk_2", title: "Bare", line: "", at: 4 }], total: 9, next: "c1" });
  assert.deepEqual(await w.data.get("team.did", { id: ID, cursor: "c2" }), { posts: 1, answers: 2, thanks: 3, did: [{ id: "pst_1", text: "Done", answer: true, place: "project", projectId: "prj_1", thanks: 2, at: 7 }] });
  assert.deepEqual(w.calls[0]!.input, { scope: "all", states: ["done"], assignee: { kind: "agent", id: ID }, limit: 100 });
  assert.equal(w.calls[1]!.input.cursor, "c2");
  assert.equal(w.calls[1]!.input.agentId, ID);
});
