// What a turn did is noted where every engine's calls pass: made, failed and held, by name; reads are not; the next turn starts empty.
import test from "node:test";
import assert from "node:assert/strict";
import { createToolSession } from "../src/tools/index.ts";
import { ctx, loadGenerated } from "../src/tools/harness.ts";
import { clearTurnCause, noteTurnStart, turnDidOf } from "../src/tools/turn-start.ts";
import type { Invoke } from "../../host/src/invoke.ts";

test("each change the agent makes is noted with how it ended", async () => {
  const loaded = loadGenerated();
  const invoke: Invoke = async (_cap, input) => {
    const title = (input as { title?: string }).title;
    if (title === "Bad") throw new Error("no room");
    if (title === "Ask") return { status: "held", taskId: "tsk_1", traceId: "t" };
    return { status: "ok", output: {}, traceId: "t" };
  };
  const s = createToolSession({ catalog: loaded.catalog, defaults: loaded.defaults, invoke, levelFor: () => "manage", canEngineer: () => false, traceId: () => "t" });
  s.preload("thr_did", ["projects_create", "projects_list"]);
  const c = ctx({ thread: { threadId: "thr_did", kind: "chat", planMode: false } });
  const did = () => turnDidOf("thr_did", c.agentId).map((d) => `${d.cap} ${d.name} ${d.how}`);
  noteTurnStart("thr_did", c.agentId, 1, "message");
  for (const title of ["Good", "Bad", "Ask"]) await s.call(c, "projects_create", { type: "project", title });
  await s.call(c, "projects_list", {});
  assert.deepEqual(did(), ["projects.create Good ok", "projects.create Bad failed", "projects.create Ask held"]);
  noteTurnStart("thr_did", c.agentId, 2, "message");
  assert.deepEqual(did(), []);
  await s.call(c, "projects_create", { type: "project", title: "Good" });
  clearTurnCause("thr_did", c.agentId);
  assert.deepEqual(did(), [], "nothing is kept after the turn");
});
