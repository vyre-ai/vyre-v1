// A new chat in a project from the phone: with the agent that leads it, or one line saying why there is none.
import test from "node:test";
import assert from "node:assert/strict";
import { openNewChat } from "./send.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { maps } from "./live.ts";

function world(agents: Array<{ agentId: string; mode: string }>) {
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const caps: Record<string, unknown> = {
    "projects.get": { project: { title: "Reminders", channelId: "chn_1" } },
    "channels.get": { channel: { mainThreadId: "th_main", agents } },
    "threads.start": { thread: { threadId: "th_new" } },
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input: input as Record<string, unknown> });
    if (!(cap in caps)) throw new Error("no such capability: " + cap);
    return caps[cap];
  };
  const data = createLiveProvider({ call }, maps, createTestClock());
  const opened: unknown[] = [];
  const said: string[] = [];
  const host = { ctx: () => ({ data, onOpen: (t: unknown) => void opened.push(t) }) as never, view: () => "threads", failed: (_w: string, why: string) => void said.push(why) };
  return { host, calls, opened, said };
}

test("a new chat in a project is started with the agent that leads it, in that project, and opens", async () => {
  const w = world([{ agentId: "agt_zed", mode: "lead" }]);
  await openNewChat(w.host, "prj_1");
  const start = w.calls.find((c) => c.cap === "threads.start")!.input;
  assert.deepEqual({ agentIds: start["agentIds"], projectId: start["projectId"], scopeType: start["scopeType"] }, { agentIds: ["agt_zed"], projectId: "prj_1", scopeType: undefined });
  assert.deepEqual(w.opened, [{ kind: "thread", id: "prj_1:th_new" }]);
  assert.deepEqual(w.said, []);
});

test("a project that no agent leads says so, and no chat is started", async () => {
  const w = world([]);
  await openNewChat(w.host, "prj_1");
  assert.deepEqual(w.said, ["No agent leads this project yet. Pick one on a computer."]);
  assert.equal(w.calls.some((c) => c.cap === "threads.start"), false);
  assert.deepEqual(w.opened, []);
});
