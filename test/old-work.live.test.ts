// The cards for old work on Home, pressed against a booted server: what the screen sends and reads is what the server takes and gives.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadConfig } from "../host/src/daemon/config.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { createLiveProvider } from "../ui/src/v2/provider/index.ts";
import { startProject } from "../ui/src/v2/shell/first-project.ts";
import { messagesOf } from "../ui/src/v2/room/live.ts";
import { maps } from "../ui/src/v2/shell/live.ts";
import { boot, connect, lastAgentReply, ok as okOf, post, scriptedModel, seededDir, waitFor } from "./support/eco-live.ts";
import { okAs } from "./vault-turn-asker-kit.ts";

/* Old chats are brought into a Personal Space */
const personal = (dir: string) => ({ config: loadConfig(["--data-dir", dir, "--port", "0", "--space-kind", "personal"], {}, "1.2.3") });
const LONG = "Receipts of the shop ".repeat(12).trim();

/* Home speaks here to a real server: a stand-in answered in the shape the screen expected, and three presses on old work failed for real */
test("old work on Home: a piece becomes a project with its goal whatever its name, and Continue gives back one chat", async () => {
  const dir = seededDir();
  const noModel = () => Promise.reject(new Error("no model runs here"));
  const d = await boot(dir, noModel, personal(dir));
  try {
    const ok = async <T>(cap: string, input: unknown): Promise<T> => (await okOf(d, cap, input)) as T;
    const home = createLiveProvider({ call: ok }, maps, createTestClock());
    for (const name of ["Tea shop", "Q3/Q4 <b>taxes</b> & more", `#1 ${"a very long name ".repeat(7)}`.trim(), "###"]) {
      const { projectId, recordId } = await startProject(home, name, `old-work:${name}`);
      assert.deepEqual(await startProject(home, name, `old-work:${name}`), { projectId, recordId }, "a second press finds the same project");
      await home.act("shell.project.goal", { recordId, goal: "It is done" });
      const { fields } = (await ok<{ record: { fields: { title: string; goal: string } } }>("records.get", { type: "project", recordId })).record;
      assert.deepEqual([fields.title, fields.goal], [name, "It is done"]);
    }
    const imported = await ok<{ sessions: { conversationId: string }[] }>("sessions.import", {
      provider: "codex",
      sourceKey: "codex:old",
      consent: { previewedAt: 1, confirmedAt: 2 },
      idempotencyKey: "old-import",
      sessions: [{ sourceSessionId: "old", title: LONG, startedAt: 1, messages: [{ sourceMessageId: "m1", role: "user", text: "Sort my receipts", at: 1 }, { sourceMessageId: "m2", role: "assistant", text: "They are sorted.", at: 2 }] }],
    });
    const conversationId = imported.sessions[0]!.conversationId;
    const { agent } = await ok<{ agent: { agentId: string } }>("agents.create", { name: "Carrier", idempotencyKey: "old-agent" });
    const go = () => home.act("shell.old_work.continue", { conversationId, spaceId: "spc_core", agentId: agent.agentId }) as Promise<{ threadId: string }>;
    const first = await go();
    assert.match(first.threadId, /^thr_/);
    assert.deepEqual(await go(), first, "a second press opens the same chat");
    const { thread } = await ok<{ thread: { title: string } }>("threads.get", first);
    assert.equal(thread.title, LONG.slice(0, 200), "the chat keeps its name, up to the longest a chat can have");
    const { messages } = await ok<{ messages: Parameters<typeof messagesOf>[0][] }>("chat.messages.list", { ...first, limit: 80 });
    const old = messages.flatMap(messagesOf).flatMap((m) => (m.k === "old" ? [m.old.turns.map((t) => t.text)] : []));
    assert.deepEqual(old, [["Sort my receipts", "They are sorted."]], "the page gets the old words as a chat");
    await home.act("shell.old_work.settle", { conversationIds: [conversationId] });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an old chat waits for the first question, and that question is answered with the old words", async () => {
  const dir = seededDir();
  const asked: string[][] = [];
  const model = scriptedModel(async function* (input) {
    asked.push([...input.history.map((m) => m.body), String(input.trigger?.body)]);
    yield { type: "text", text: "The code is heron." };
    yield { type: "done" };
  });
  const d = await boot(dir, model, personal(dir));
  try {
    await connect(d);
    const { sessions } = await okOf(d, "sessions.import", {
      provider: "codex",
      sourceKey: "codex:code",
      consent: { previewedAt: 1, confirmedAt: 2 },
      idempotencyKey: "code-import",
      sessions: [{ sourceSessionId: "code", title: "The code", startedAt: 1, messages: [{ sourceMessageId: "m1", role: "user", text: "The code is heron", at: 1 }, { sourceMessageId: "m2", role: "assistant", text: "Noted.", at: 2 }] }],
    });
    const { agent } = await okOf(d, "agents.create", { name: "Carrier", idempotencyKey: "code-agent" });
    const { threadId } = await okOf(d, "sessions.continue", { conversationId: sessions[0].conversationId, destinationSpaceId: "spc_core", destinationScope: "personal", agentId: agent.agentId, idempotencyKey: "code-go" });
    for (let i = 0; i < 5; i++) await d.hooks?.pump?.();
    assert.deepEqual(asked, [], "nobody asked anything yet");
    assert.equal(await lastAgentReply(d, threadId), null);
    await post(d, threadId, agent.agentId, "Which code?", "code-ask");
    await waitFor(async () => { await d.hooks?.pump?.(); return lastAgentReply(d, threadId); });
    assert.equal(asked.length, 1, "one answer");
    assert.match(asked[0]!.join("\n"), /The code is heron[^]*Which code\?/);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* The whole way for an agent: what it is told, the tool it finds, its right to use it, and what comes back */
test("a very long old chat: the agent hears it has only the last part, and finds the start with the call it was given", async () => {
  const dir = seededDir();
  let had = "";
  const failed: unknown[] = [];
  const model = scriptedModel(async function* (input, run) {
    had = [...input.history.map((m) => m.body), String(input.trigger?.body)].join("\n");
    const told = /only the last part[^]*?conversationId "(isc_\w+)" and before (\d+)/.exec(had);
    yield* run("tool_search", { query: "sessions_get" });
    let found = "";
    for (let before: number | undefined = Number(told?.[2]), i = 0; before && !found && i < 50; i++) {
      const r = yield* run("sessions_get", { conversationId: told![1], before });
      if (!r.ok) { failed.push(r.content); break; }
      const { data: page } = r.content as { data: { messages: { text: string }[]; before?: number } };
      found = page.messages.find((m) => m.text.startsWith("The code is"))?.text ?? "";
      before = page.before;
    }
    yield { type: "text", text: found || "I did not find it." };
  });
  const d = await boot(dir, model, personal(dir));
  try {
    await connect(d);
    const messages = Array.from({ length: 200 }, (_, i) => ({ sourceMessageId: `m${i}`, role: i % 2 ? "assistant" : "user", text: i === 0 ? "The code is heron" : `Line ${i} ${"word ".repeat(200)}`, at: i + 1 }));
    const { sessions } = await okOf(d, "sessions.import", {
      provider: "codex",
      sourceKey: "codex:long",
      consent: { previewedAt: 1, confirmedAt: 2 },
      idempotencyKey: "long-import",
      sessions: [{ sourceSessionId: "long", title: "A long one", startedAt: 1, messages }],
    });
    const { agent } = await okOf(d, "agents.create", { name: "Carrier", idempotencyKey: "long-agent" });
    const { threadId } = await okOf(d, "sessions.continue", { conversationId: sessions[0].conversationId, destinationSpaceId: "spc_core", destinationScope: "personal", agentId: agent.agentId, idempotencyKey: "long-go" });
    await post(d, threadId, agent.agentId, "Which code?", "long-ask");
    const reply = await waitFor(async () => { await d.hooks?.pump?.(); return lastAgentReply(d, threadId); });
    assert.deepEqual(failed, []);
    assert.doesNotMatch(had, /The code is heron/, "the start is not in what the agent was given");
    assert.equal(reply, "The code is heron");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an old chat stays in its project when it is opened, and a colleague on the project never sees it", async () => {
  const dir = seededDir();
  const noModel = () => Promise.reject(new Error("no model runs here"));
  let d = await boot(dir, noModel, personal(dir));
  try {
    const { sessions } = await okOf(d, "sessions.import", {
      provider: "codex",
      sourceKey: "codex:shop",
      consent: { previewedAt: 1, confirmedAt: 2 },
      idempotencyKey: "shop-import",
      sessions: [{ sourceSessionId: "shop", title: "Pay of the shop", startedAt: 1, repo: { root: "/Users/dana/Work/shop" }, messages: [{ sourceMessageId: "m1", role: "user", text: "What does Sam earn", at: 1 }, { sourceMessageId: "m2", role: "assistant", text: "Not much.", at: 2 }] }],
    });
    assert.equal(sessions[0].destination.kind, "project");
    const { projectId } = sessions[0].destination;
    const { agent } = await okOf(d, "agents.create", { name: "Carrier", idempotencyKey: "shop-agent" });
    const { threadId } = await okOf(d, "sessions.continue", { conversationId: sessions[0].conversationId, destinationSpaceId: "spc_core", destinationScope: "personal", agentId: agent.agentId, idempotencyKey: "shop-go" });
    const mine = await okOf(d, "threads.list_with_state", { projectId });
    assert.ok(mine.threads.some((t: { threadId: string }) => t.threadId === threadId), "it is one of the project's threads");
    // the Personal Space becomes one of a team, and a colleague joins the project
    await d.stop();
    const session = (h: Record<string, string | undefined>) => ({ space: "spc_core", principal: { kind: "person", id: String(h["authorization"] ?? "") === "Bearer usr_mia" ? "usr_mia" : "usr_olivia" }, device: "mac" });
    d = await boot(dir, noModel, { session });
    await okOf(d, "projects.members.set", { projectId, principal: "usr_mia", role: "member", idempotencyKey: "shop-mia" });
    const still = await okOf(d, "threads.list_with_state", { projectId, state: "all" });
    assert.ok(still.threads.some((t: { threadId: string }) => t.threadId === threadId), "its owner still has it");
    const hers = await okAs(d, "usr_mia", "threads.list_with_state", { projectId, state: "all" });
    assert.ok(!JSON.stringify(hers).includes(threadId) && !JSON.stringify(hers).includes("Pay of the shop"));
    assert.equal(hers.total, hers.threads.length);
    assert.equal(hers.total, still.total - 1, "and it is not counted");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
