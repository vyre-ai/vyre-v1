// What a person gets when Vyre's check sent the agent back (turn-engine/finish.ts), end to end on the runtime with the real reader and look-up (done-check.ts): one post with the answer that counts, and one line under it only
// when it still does not fit.
// @reads /modules/engine/migrations/0001_init.sql
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostSeams } from "../impl.ts";
import { ensureRuntime } from "../runtime.ts";
import { harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";

const FALSE = "I created the project **Harbor**.";
type Post = { body: string; blocks: Array<{ type: string; data: Record<string, unknown> }> };

async function world(thread: string, again: DriverEvent[], projects: string[], first: DriverEvent[] = [{ type: "text", text: FALSE }, { type: "done" }]) {
  const row = { threadId: thread, kind: "chat", starter: "usr_dana", agents: [{ agentId: "agt_intake", mode: "lead" as const, model: "claude-sonnet-5-5" }] };
  const h = harness({ threads: [row] });
  const p = scriptedProvider({ script: first, onFinish: () => again });
  const posts: Post[] = [];
  const lookedAs: string[] = [];
  hostSeams.setEngineHost({
    holder: "host:spc_enginetest",
    openSession: p.openSession,
    now: () => h.clock.t,
    async call(cap: string, input: unknown, as?: string) {
      if (cap === "projects.list") {
        lookedAs.push(String(as));
        return { projects: projects.map((title) => ({ projectId: `prj_${title}`, title })) };
      }
      if (cap === "engine.account.resolve") return { accountRef: "#Dana_Key", payer: "usr_dana", reason: "starter", allowed: true };
      if (cap === "engine.accounts.list") return { accounts: [{ ref: "#Dana_Key", driver: "claude_code", provider: "anthropic", kind: "api_key", status: "ok" }] };
      if (cap === "engine.turn.record") return handlers[cap]!(h.server as never, input as never);
      if (cap === "threads.get") return { thread: row };
      if (cap === "engine.spend.agent_gate" || cap === "engine.turn.record_usage" || cap === "agents.status") return {};
      throw new Error(`unexpected ${cap}`);
    },
    postAs: async (_agent: string, post: unknown) => {
      posts.push(post as Post);
      return {};
    },
  } as never);
  const engine = (await ensureRuntime(h.ctx))!;
  engine.openThread({ id: thread, kind: "chat", starter: "usr_dana", agents: [{ id: "agt_intake", mode: "lead" }] });
  engine.receive({ threadId: thread, author: { kind: "person", id: "usr_dana" }, body: "Make the project Harbor" });
  await engine.idle(thread);
  await until(() => posts.length > 0);
  const notes = posts.flatMap((x) => x.blocks).filter((b) => b.type === "turn_status" && String(b.data["text"]).startsWith("Not found"));
  hostSeams.setEngineHost(null);
  return { posts, notes: notes.map((b) => b.data["text"]), injected: p.sessions.flatMap((s) => s.injected), lookedAs };
}

test("a false done is written again before anybody reads it, and the corrected answer stands alone", async () => {
  const w = await world("thr_fix", [{ type: "text", text: "I could not make the project Harbor." }, { type: "done" }], []);
  assert.deepEqual(w.posts.map((p) => p.body), ["I could not make the project Harbor."]);
  assert.deepEqual(w.notes, []);
  assert.equal(w.injected.length, 1);
  assert.deepEqual([...new Set(w.lookedAs)], ["usr_dana"], "looked up as the person the answer is for");
});

test("said again and still not there: the answer goes out with one line of Vyre's own, not in the agent's words", async () => {
  const w = await world("thr_still", [{ type: "text", text: FALSE }, { type: "done" }], []);
  assert.deepEqual(w.posts.map((p) => p.body), [FALSE]);
  assert.deepEqual(w.notes, ['Not found in Vyre: the project "Harbor".']);
});

test("a true done goes out untouched", async () => {
  const w = await world("thr_true", [{ type: "text", text: "never" }, { type: "done" }], ["Harbor"]);
  assert.deepEqual(w.posts.map((p) => p.body), [FALSE]);
  assert.deepEqual([w.notes, w.injected], [[], []]);
});

test("words posted before a card are not said again, and a new answer that follows them is whole", async () => {
  const w = await world("thr_card", [{ type: "text", text: "I could not make it." }, { type: "done" }], [], [
    { type: "text", text: "Here is the plan." },
    { type: "tool_call", id: "c1", name: "plan_propose", input: {} },
    { type: "text", text: FALSE },
    { type: "done" },
  ]);
  assert.deepEqual(w.posts.map((p) => p.body), ["Here is the plan.", "I could not make it."]);
});

test("sent back, it shows a second plan: neither the false words nor the first ones are posted with it", async () => {
  const card = (id: string): DriverEvent => ({ type: "tool_call", id, name: "plan_propose", input: {} });
  const w = await world("thr_two", [{ type: "text", text: "Here is a new plan." }, card("c2"), { type: "text", text: "Harbor is not made yet." }, { type: "done" }], [], [
    { type: "text", text: "Here is the plan." },
    card("c1"),
    { type: "text", text: FALSE },
    { type: "done" },
  ]);
  assert.deepEqual(w.posts.map((p) => p.body), ["Here is the plan.", "Here is a new plan.", "Harbor is not made yet."]);
});
