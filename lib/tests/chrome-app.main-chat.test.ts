// One chat per agent in the Chrome side panel: what is typed goes into the person's one chat with that agent, opening an agent shows it, and New thread starts a separate one.
import assert from "node:assert/strict";
import test from "node:test";
import { createChromeApp, KEYED } from "../chrome-app.ts";

function app() {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const a = createChromeApp({
    sessions: () => [{ id: "spc_a", name: "Northwind", address: "https://n.test", token: "tok_abcdefgh" }],
    call: async (_s, cap, input) => {
      calls.push({ cap, input });
      if (cap === "threads.main") return { thread: { threadId: `thr_main_${String(input["agentId"])}` } };
      if (cap === "chat.start") return { thread: { threadId: "thr_new" } };
      if (cap === "chat.post") return { message: { messageId: "msg_1", threadSeq: 4 } };
      if (cap === "threads.get") return { thread: { title: "Mira", agents: [{ agentId: "agt_mira" }] } };
      if (cap === "chat.messages.list") return { messages: [{ messageId: "msg_0", body: "Earlier", author: { kind: "agent", id: "agt_mira" } }] };
      if (cap === "agents.list") return { agents: [{ agentId: "agt_mira", name: "Mira" }] };
      if (cap === "identity.whoami") return { principal: { id: "usr_me" } };
      return {};
    },
    push: () => undefined,
    setTimer: () => 0,
  });
  return { a, calls, ran: (cap: string) => calls.filter((c) => c.cap === cap).map((c) => c.input) };
}

test("a message with no chat named goes into the person's one chat with that agent, and starts no other", async () => {
  const t = app();
  const out = (await t.a.op("chat.ask", { agentId: "agt_mira", text: "Hello" })) as { threadId: string };
  assert.equal(out.threadId, "thr_main_agt_mira");
  assert.deepEqual(t.ran("chat.start"), []);
  assert.equal(t.ran("chat.post")[0]!["threadId"], "thr_main_agt_mira");
});

test("the model picked in the panel is set on that chat before the message", async () => {
  const t = app();
  await t.a.op("chat.ask", { agentId: "agt_mira", text: "Hello", model: "anthropic/claude-x" });
  assert.equal(t.ran("threads.agent.configure")[0]!["threadId"], "thr_main_agt_mira");
});

test("New thread starts a separate chat with only that agent", async () => {
  const t = app();
  const out = (await t.a.op("chat.ask", { agentId: "agt_mira", text: "Side job", thread: "new" })) as { threadId: string };
  assert.equal(out.threadId, "thr_new");
  assert.deepEqual(t.ran("threads.main"), []);
  assert.deepEqual(t.ran("chat.start")[0]!["agentIds"], ["agt_mira"]);
});

test("opening an agent answers with the one chat and what is already in it", async () => {
  const t = app();
  const out = (await t.a.op("chat.main", { agentId: "agt_mira" })) as { threadId: string; messages: { text: string }[] };
  assert.equal(out.threadId, "thr_main_agt_mira");
  assert.deepEqual(out.messages.map((m) => m.text), ["Earlier"]);
  assert.deepEqual(t.ran("chat.post"), [], "looking sends nothing");
});

test("the call that finds the chat carries a key, which its route asks for", () => {
  assert.ok(KEYED.includes("threads.main"));
});

test("the list for an agent is its one chat first, then its threads with what needs you on top, then the other chats", async () => {
  const a = createChromeApp({
    sessions: () => [{ id: "spc_a", name: "Northwind", address: "https://n.test", token: "tok_abcdefgh" }],
    call: async (_s, cap, input) => {
      if (cap === "agents.list") return { agents: [{ agentId: "agt_mira", name: "Mira" }] };
      if (cap === "threads.list_with_state") {
        assert.equal(input["agentId"], "agt_mira");
        return {
          main: "thr_main",
          threads: [
            { threadId: "thr_done", title: "Old job", closedAt: 5, lineAt: 5 },
            { threadId: "thr_busy", title: "Research", working: true, line: "Mira is working", lineAt: 2 },
            { threadId: "thr_ask", title: "Invoices", lineKind: "asked", line: "Which month?", lineAt: 1 },
          ],
        };
      }
      if (cap === "chat.recent") return { chats: [{ threadId: "thr_main", title: "Mira" }, { threadId: "thr_team", title: "Launch" }] };
      return {};
    },
    push: () => undefined,
    setTimer: () => 0,
  });
  const out = (await a.op("chat.search", { q: "", agentId: "agt_mira" })) as { threads: { threadId: string; title: string; section?: string; snippet?: string }[] };
  assert.deepEqual(out.threads.map((t) => [t.threadId, t.section ?? ""]), [["thr_main", "main"], ["thr_ask", "thread"], ["thr_busy", "thread"], ["thr_done", "thread"], ["thr_team", ""]]);
  assert.equal(out.threads[0]!.title, "Mira");
  assert.equal(out.threads[1]!.snippet, "Which month?");
});
