// A failed AI program's own words can quote a private file or chat, and a colleague in the chat reads turns. None of them is saved, put in an event or read back; Vyre's own sentences stay.
import test from "node:test";
import assert from "node:assert/strict";
import { extraHandlers } from "../handlers/extra/index.ts";
import { linkReply } from "../handlers/extra/reply-info.ts";
import { createNodeMirror } from "../node-mirror.ts";
import { asServer, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";
import { UNSHOWN } from "../../../lib/engine-said.ts";
import { noModelWords } from "../model-fallback.ts";
import { lockedWords } from "../locked-account.ts";
import { plainRefusal } from "../../../agent/src/drivers/api/errors.ts";
import { codexFailure } from "../../../agent/src/drivers/cli/codex.ts";

const T = "thr_intake",
  A = "agt_intake",
  MSG = "msg_reply1";
const H = extraHandlers;
const PRIVATE = "Could not read /home/agent/private/salary.txt: SECRETSECRET is what Olivia earns";
const LEAK = /SECRET|salary|Olivia/;

/** A colleague in the same chat: not the asker, and no manager of AI spend. */
const colleague = (h: Harness): EngineCtx =>
  ({
    ...harness({ raw: h.raw, principal: { kind: "person", id: "usr_omar" }, threads: [{ threadId: T, agents: [] }] }).ctx,
    authorize: (a: { perm: string | null }) => ({ effect: a.perm === "ai.spend" ? "deny" : "allow" }),
  }) as unknown as EngineCtx;

async function fail(h: Harness, code: string, message: string, turnId = "trn_f"): Promise<string> {
  const ctx = asServer({
    ...h.ctx,
    call: async (cap: string, input: unknown) =>
      cap === "settings.get" ? { row: { value: { percent: 0, labels: [] } } } : h.ctx.call(cap, input),
  });
  const base = { threadId: T, turnId, agentId: A, qseq: 1, asker: "usr_dana" };
  await H["engine.turn.record"](ctx, { ...base, phase: "started" });
  const out = await H["engine.turn.record"](ctx, { ...base, phase: "failed", code, message });
  linkReply(h.db, { threadId: T, turnId, messageId: MSG }, 1);
  return out.turn.error!.message;
}

/** Every door a colleague reads a turn's failure by. */
async function doors(h: Harness, turnId: string): Promise<Record<string, unknown>> {
  const c = colleague(h);
  return {
    get: (await H["engine.turn.get"](c, { turnId })).what.turn.error?.message,
    list: (await H["engine.turns.list"](c, { threadId: T })).turns[0]?.error?.message,
    ofMessage: (await H["engine.turn.of_message"](c, { threadId: T, messageId: MSG })).turn.error?.message,
  };
}
const all = (m: string): Record<string, string> => ({ get: m, list: m, ofMessage: m });

test("a failed turn's row and turn.failed event hold none of the program's words, under any code they arrive with", async () => {
  for (const code of [
    "engine.cli_error",
    "engine.cli_failed",
    "engine.cli_missing",
    "engine.cli_unusable",
    "engine.model_unavailable",
    "engine.step_limit",
    "engine_error",
    "unknown",
    "provider.context_too_long",
    "provider.auth_failed",
    "provider.network",
    "provider.overloaded",
    "provider.rate_limited",
    "provider.unavailable",
    "provider.bad_request",
    "provider.bad_response",
  ]) {
    const h = harness({ threads: [{ threadId: T, agents: [] }] });
    assert.equal(await fail(h, code, PRIVATE), UNSHOWN, code);
    assert.deepEqual(await doors(h, "trn_f"), all(UNSHOWN), code);
    assert.equal(h.named("turn.failed")[0]?.payload["message"], UNSHOWN, code);
    assert.doesNotMatch(JSON.stringify([h.rows("SELECT * FROM engine_turns"), h.emitted]), LEAK, code);
  }
});

test("a known reason is kept as Vyre says it, and reading it again does not lose it; one lone word is no sentence", async () => {
  for (const [printed, said] of [
    ["ENOSPC: no space left on device, write '/home/agent/private/salary.txt'", "The server's disk is full."],
    ["SECRETSECRET", "The turn failed."],
    ["salary.olivia", "The turn failed."],
  ] as const) {
    const h = harness({ threads: [{ threadId: T, agents: [] }] });
    assert.equal(await fail(h, "engine.cli_error", printed), said, printed);
    assert.deepEqual(await doors(h, "trn_f"), all(said), printed);
  }
});

test("what Vyre itself wrote stays word for word", async () => {
  const limit = codexFailure("You've hit your usage limit. Try again at Nov 5th, 2026 3:45 PM.").message;
  assert.match(limit, /used again at Nov 5th, 2026 3:45 PM\./);
  for (const [code, words] of [
    ["engine.model_unavailable", noModelWords("claude-sonnet-5-5", ["gpt-5", "kimi-k3"])],
    ["engine.model_unavailable", noModelWords(null, [])],
    ["engine.model_unavailable", lockedWords({ driver: "claude_code" })],
    ["provider.auth_failed", "No usable key for this account."],
    ["provider.auth_failed", codexFailure("401 authentication_error").message],
    ["provider.rate_limited", limit],
    ["provider.rate_limited", codexFailure("usage limit").message],
    ["provider.network", "Could not reach the provider."],
    ["provider.bad_response", "The provider sent no stream."],
    ["provider.unavailable", "The provider stopped answering."],
    ["provider.unavailable", "The provider answered 503."],
    ["provider.bad_request", plainRefusal(400, "MissingSessionID")!],
    ["provider.bad_request", plainRefusal(413, "payload too large", { pictures: true })!],
    ["provider.bad_request", plainRefusal(400, "image not supported", { pictures: true })!],
    ["engine.cli_error", "The engine ended before it answered."],
    ["engine.cli_error", "the engine exited with code 137"],
    ["engine.spend_limit", "Team credits has reached its monthly cap."],
    ["no_account", "No AI account"],
  ] as const) {
    const h = harness({ threads: [{ threadId: T, agents: [] }] });
    assert.equal(await fail(h, code, words), words, code);
    assert.deepEqual(await doors(h, "trn_f"), all(words), words);
  }
});

test("Codex's own sentence does not carry words of the program along in the time it names", async () => {
  const { message } = codexFailure("usage limit. try again at SECRETSECRET is what Olivia earns");
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  assert.equal(await fail(h, "provider.rate_limited", message), UNSHOWN);
});

test("a row saved before this is made safe when it is read, at every door and in the sidebar's failed line", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  await fail(h, "engine.cli_error", "x y");
  h.db.run(
    "UPDATE engine_turns SET error = ? WHERE turn_id = 'trn_f'",
    JSON.stringify({ code: "engine.cli_error", message: PRIVATE, next: [], traceId: "0".repeat(32) }),
  );
  assert.deepEqual(await doors(h, "trn_f"), all(UNSHOWN));
  const asker = harness({ raw: h.raw, principal: { kind: "person", id: "usr_dana" } }).ctx;
  assert.equal(H["engine.thread_states"](asker, { threadIds: [T] }).states[0]?.failedLine, UNSHOWN);
});

test("engine.turn.finish saves, tells and puts on the Unblock card none of the program's words", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  const { qseq } = H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId: "msg_one", from: "usr_dana" });
  const { turn } = H["engine.turn.start"](h.server, {
    threadId: T,
    agentId: A,
    qseq,
    placement: "host",
    accountRef: "#Dana_Anthropic",
    engine: "anthropic",
    model: "claude-sonnet-5-5",
  });
  const cards: unknown[] = [];
  const server = asServer({
    ...h.ctx,
    call: async (cap: string, input: unknown) => {
      if (cap === "tasks.create") cards.push(input);
      return h.ctx.call(cap, input);
    },
  });
  const out = await H["engine.turn.finish"](server, {
    turnId: turn.turnId,
    outcome: "failed",
    error: { code: "provider.auth_failed", message: PRIVATE, next: [], traceId: "0".repeat(32) },
  });
  assert.equal(out.turn.error?.message, UNSHOWN);
  assert.equal(cards.length, 1);
  assert.equal(h.named("agent.blocked")[0]?.payload["what"], UNSHOWN);
  assert.doesNotMatch(JSON.stringify([cards, h.emitted, h.rows("SELECT * FROM engine_turns")]), LEAK);
});

test("the run tree's failed step holds none of the program's words", async () => {
  const moves: unknown[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "threads.get") return { thread: { kind: "chat", starter: "usr_dana" } };
    if (cap === "runs.node.start") return { node: { id: "run_1", status: "running", attempt: 1 } };
    if (cap === "runs.node.move") moves.push((input as { error?: unknown }).error);
    return {};
  };
  const t = { id: "trn_w", threadId: "thr_w", agentId: "agt_x", asker: "usr_dana" };
  await createNodeMirror({ call }).turn(t, "failed", { code: "engine.cli_error", message: PRIVATE });
  assert.deepEqual(moves, [{ code: "engine.cli_error", message: UNSHOWN }]);
});

test("a program that is missing or could not start: Vyre's own sentence stays whole, a path or anything else after it does not", async () => {
  for (const [code, words] of [
    ["engine.cli_missing", "claude is not installed on this server."],
    ["engine.cli_missing", "codex is not installed on this server (failed)."],
    ["engine.cli_missing", "codex is not installed on this computer (offline)."],
    ["engine.cli_missing", "grok is not installed here."],
    ["engine.cli_missing", "No program to start."],
    ["engine.cli_failed", "The process has no output."],
    ["engine.cli_failed", "This computer is stopping."],
  ] as const) {
    const h = harness({ threads: [{ threadId: T, agents: [] }] });
    assert.equal(await fail(h, code, words), words);
    assert.deepEqual(await doors(h, "trn_f"), all(words));
  }
  for (const [code, words, said] of [
    ["engine.cli_missing", "/home/olivia/salary/claude is not installed here.", UNSHOWN],
    ["engine.cli_missing", "claude is not installed here. SECRETSECRET", UNSHOWN],
    ["engine.cli_missing", "claude is not installed on this computer (salary of Olivia).", UNSHOWN],
    ["engine.cli_failed", "spawn /home/olivia/salary/claude EACCES", "The AI program was not allowed to open one of its files."],
  ] as const) {
    const h = harness({ threads: [{ threadId: T, agents: [] }] });
    assert.equal(await fail(h, code, words), said, words);
    assert.doesNotMatch(JSON.stringify([h.rows("SELECT * FROM engine_turns"), h.emitted]), /SECRET|salary|olivia/i, words);
  }
});
