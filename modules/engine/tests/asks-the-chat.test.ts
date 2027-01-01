// Every engine call that names a chat, a turn or a teammate's job asks whether the caller is in that chat (handlers/in-the-chat.ts), or stands here with the reason it does not. A new call that does
// neither fails this test: that is how an outsider could stop and steer the agent of a private chat (22 Dec 2026).
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { harness } from "../fixtures/harness.ts";
import { asksFirst } from "../handlers/in-the-chat.ts";
import { handlers } from "../handlers/index.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";

const NOT_IN_FRONT: Record<string, string> = {
  "engine.live_turns": "asks threads.get itself",
  "engine.swarm.claim": "only chat.helper.start, which has checked the caller, checked inside",
  "engine.route.preview": "asks threads.get itself",
  "engine.account.resolve": "asks threads.get itself",
  "engine.warm": "asks threads.get itself, and answers the same either way",
  "engine.turn.get": "asks isInChat itself: the asker and a manager of AI spending see less",
  "engine.turn.retry": "asks isInChat itself, with the answer for a turn that does not exist",
  "engine.turn.record_usage": "only the engine itself, checked inside",
  "engine.pause": "only for other parts of Vyre, checked inside",
  "engine.resume_paused": "only for other parts of Vyre, checked inside",
  "engine.subagent.stop": "only for other parts of Vyre, checked inside",
  "engine.thread_states": "answers about the caller's own turns only",
  "engine.checkpoint.get": "answers with a limit in minutes, nothing of the chat",
  "engine.models.list": "a list of models, nothing of the chat",
  "engine.providers.list": "a list of AI companies, nothing of the chat",
  "engine.incident.open": "a report about a turn, for whoever may edit the Space's incidents",
  "engine.review.mark": "asks isInChat itself, with the answer for a turn that does not exist",
  "engine.spend.agent_gate": "only the server asks, checked inside",
  "engine.spend.ask_raise": "only the budget door, checked inside",
  "engine.spend.charge": "only the budget door, checked inside",
  "engine.spend.record_tool": "only a paid tool's own code, checked inside",
};

const registry = JSON.parse(fs.readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as {
  capabilities: Array<{ name: string; resource?: unknown; input?: unknown }>;
};
const namesAChat = (c: { resource?: unknown; input?: unknown }): boolean =>
  /"(threadIds?|turnId|jobId)"/.test(JSON.stringify(c.input ?? {})) || /"type":"thread"/.test(JSON.stringify(c.resource ?? {}));
const engine = Object.values(registry.capabilities).filter((c) => c.name.startsWith("engine.") && namesAChat(c));

test("an engine call that names a chat asks whether the caller is in it, or says why not", () => {
  assert.ok(engine.length > 40, `only ${engine.length} calls found: the registry has another shape`);
  const silent = engine
    .filter((c) => !asksFirst((handlers as Record<string, unknown>)[c.name]) && !(c.name in NOT_IN_FRONT))
    .map((c) => c.name);
  assert.deepEqual(silent, []);
});

test("no reason is kept for a call that asks, or that is gone", () => {
  const stale = Object.keys(NOT_IN_FRONT).filter(
    (name) => !engine.some((c) => c.name === name) || asksFirst((handlers as Record<string, unknown>)[name]),
  );
  assert.deepEqual(stale, []);
});

// ---- who is let through: every call that asks, run as somebody who may only read, and as a call another part of Vyre makes for an outsider ----

/** What somebody who may only read the chat can call. Any other call that asks changes something, and needs somebody who may write there. */
const FOR_READERS = [
  "engine.crew.chat_repo",
  "engine.crew.list",
  "engine.crew.status",
  "engine.crew.workspace",
  "engine.helpers.status",
  "engine.placement.decide",
  "engine.placement.options",
  "engine.queue.list",
  "engine.queue.peek",
  "engine.reviewer.get",
  "engine.rewind.points",
  "engine.round.get",
  "engine.swarm.get",
  "engine.turn.of_message",
  "engine.turns.list",
  "engine.usage.get",
  "engine.work.view",
];
/** Another part of Vyre makes these after a check of its own (whoever runs a workflow stops its step). */
const FOR_INSIDE_CALLS = ["engine.set_mode", "engine.stop", "engine.stop_all"];

const CHAT = "thr_private";
const REFUSED = /^(That chat does not exist or is not yours\.|There is no such teammate job\.|Only the server does this\.)$/;
const eve = { kind: "person", id: "usr_eve" } as const;

/** The calls that ask first and still let this caller through to their work. */
async function letThrough(open: boolean, over: Partial<EngineCtx>): Promise<string[]> {
  const through: string[] = [];
  for (const [name, run] of Object.entries(handlers as Record<string, unknown>)) {
    if (!asksFirst(run)) continue;
    const h = harness({ principal: eve, threads: open ? [{ threadId: CHAT, agents: [] }] : [] });
    ensure(h.db);
    h.raw.run(
      "INSERT INTO engine_crew_job (job_id, thread_id, lead_thread_id, project_id, agent_id, asker, title, branch, base_branch, repo_path, state, started_at) VALUES ('crw_1', 'thr_mate', ?, 'prj_1', 'agt_1', 'usr_dana', 'T', 'crew/a-1', 'main', '/r', 'working', 1)",
      CHAT,
    );
    const ctx = { ...h.ctx, origin: "api", ...over } as EngineCtx;
    const said = await (async () => (run as (c: EngineCtx, i: unknown) => unknown)(ctx, { threadId: CHAT, jobId: "crw_1", turnId: "trn_1" }))().then(
      () => "",
      (e: { error?: { message?: string } }) => e.error?.message ?? "",
    );
    if (!REFUSED.test(said)) through.push(name);
  }
  return through.sort();
}

test("somebody who may only read a chat sees what its agent does, and changes nothing: not the agent, not its model, not its jobs", async () => {
  const authorize = ((a: { level?: string }) => ({ effect: a.level === "view" ? "allow" : "deny" })) as unknown as EngineCtx["authorize"];
  assert.deepEqual(await letThrough(true, { authorize }), FOR_READERS);
});

test("a call that another part of Vyre makes for an outsider is asked too, except the few it makes after a check of its own", async () => {
  assert.deepEqual(await letThrough(false, { depth: 1 } as Partial<EngineCtx>), FOR_INSIDE_CALLS);
});

test("a call that was only passed on for an outsider gets none of them", async () => {
  assert.deepEqual(await letThrough(false, { depth: 1, forwarded: true } as Partial<EngineCtx>), []);
});
