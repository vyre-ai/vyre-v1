// Another AI takes over a chat: it gets the chat's one page at the moment it answers, whichever way the change was made.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostSeams } from "../impl.ts";
import { ensureRuntime } from "../runtime.ts";
import { harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import type { EngineHostSeam } from "../runtime.ts";

const THREAD = "thr_handover";
const THREADS = [{ threadId: THREAD, kind: "chat", starter: "usr_dana", agents: [{ agentId: "agt_intake", mode: "lead" as const }] }];
const PAGE = "## The job\n  | Build the intake form.";
const DRIVERS: Record<string, string> = { "#Claude": "claude_code", "#ChatGPT": "codex", "#Key_A": "anthropic", "#Key_B": "openai" };

type Ended = "done" | "error" | "stopped";

/** Each answer runs on the next account of the list; what comes back is the hand-over each one was given, or null. */
async function answers(accounts: string[], ended: (i: number) => Ended = () => "done"): Promise<Array<string | null>> {
  const h = harness({ threads: THREADS });
  let i = 0;
  const provider = scriptedProvider({
    script: () => (ended(i) === "error" ? [{ type: "error", code: "engine.bad", message: "It broke." }] : [{ type: "text", text: "Done." }, { type: "done" }]),
    beforeEvent: (_n, ev) => (ev.type === "done" && ended(i) === "stopped" ? new Promise<void>(() => {}) : undefined),
  });
  const host: EngineHostSeam = {
    holder: "host:spc_enginetest",
    openSession: provider.openSession,
    now: () => 1_760_000_000_000,
    postAs: async () => ({}),
    async call(cap, input) {
      if (cap === "engine.turn.record") return handlers[cap]!(h.server as never, input as never);
      if (cap === "engine.account.resolve") return { accountRef: accounts[i], payer: "usr_dana", reason: "starter", allowed: true, itemId: "vit_aaaaaaaaaaaa" };
      if (cap === "engine.accounts.list")
        return { accounts: Object.entries(DRIVERS).map(([ref, driver]) => ({ ref, driver, kind: ref.startsWith("#Key") ? "api_key" : "subscription", status: "ok" })) };
      if (cap === "chat.transcript.brief") return { text: PAGE };
      if (cap === "threads.get") return { thread: { mode: "auto", agents: [{ agentId: "agt_intake" }] } };
      if (cap === "agents.status") return { status: "awake" };
      if (cap === "engine.spend.agent_gate" || cap === "engine.turn.record_usage") return {};
      throw new Error(`unexpected ${cap}`);
    },
  };
  hostSeams.setEngineHost(host);
  try {
    const engine = (await ensureRuntime(h.ctx))!;
    await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never); // the engine now knows the chat
    for (; i < accounts.length; i++) {
      engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: `ask ${i}` });
      if (ended(i) === "stopped") {
        await until(() => provider.sends() === i + 1);
        await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never);
      }
      await engine.idle(THREAD);
      await until(() => h.db.all("SELECT 1 FROM engine_turns WHERE thread_id = ? AND state IN ('completed', 'failed', 'cancelled')", THREAD).length === i + 1);
    }
    const given = provider.sessions.flatMap((s) => s.inputs).sort((a, b) => (a.trigger?.threadSeq ?? 0) - (b.trigger?.threadSeq ?? 0));
    assert.equal(given.length, accounts.length);
    return given.map((g) => g.context?.sections.find((s) => s.id === "handoff")?.text ?? null);
  } finally {
    hostSeams.setEngineHost(null);
  }
}

test("another company's AI that takes over gets the page, once; the same one going on gets none", async () => {
  const [first, second, taken, after] = await answers(["#Claude", "#Claude", "#ChatGPT", "#ChatGPT"]);
  assert.equal(first, null);
  assert.equal(second, null);
  assert.match(taken ?? "", /Another AI worked in this chat before you/);
  assert.ok(taken?.includes(PAGE), String(taken));
  assert.equal(after, null);
});

test("the first AI coming back gets the page too: it missed what the other did", async () => {
  const got = await answers(["#Claude", "#ChatGPT", "#Claude"]);
  assert.ok(got[2]?.includes(PAGE), String(got[2]));
});

test("an answer that failed does not use the page up", async () => {
  const got = await answers(["#Claude", "#ChatGPT", "#ChatGPT"], (i) => (i === 1 ? "error" : "done"));
  assert.ok(got[2]?.includes(PAGE), String(got[2]));
});

test("two keys share the memory Vyre keeps, so changing between them hands over nothing", async () => {
  assert.deepEqual(await answers(["#Key_A", "#Key_B"]), [null, null]);
});

for (const how of ["error", "stopped"] as const) {
  test(`an AI that takes over from an answer that ended as ${how} gets the page`, async () => {
    const got = await answers(["#Claude", "#ChatGPT"], (i) => (i === 0 ? how : "done"));
    assert.equal(got[0], null);
    assert.ok(got[1]?.includes(PAGE), String(got[1]));
  });

  test(`the first AI hears that another one worked in between, also when that ended as ${how}`, async () => {
    const got = await answers(["#Claude", "#ChatGPT", "#Claude", "#Claude"], (i) => (i === 1 ? how : "done"));
    assert.ok(got[2]?.includes(PAGE), String(got[2]));
    assert.equal(got[3], null);
  });
}

test("an AI whose own answer failed, with no other in between, gets no page", async () => {
  assert.deepEqual(await answers(["#Claude", "#Claude"], (i) => (i === 0 ? "error" : "done")), [null, null]);
});
