// The host list of what Automation content may not do without a yes (lib/automation-content.ts), on the Gate hook: held only for an agent, only in a thread whose chain carries an
// Automation-origin mark; a page-read mark, a person's own call and an unmarked thread are as in rc.25; a new task's, helper's or crew job's thread takes the Run's mark (runs-as review pass 3, 4).
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook } from "../src/daemon/gate-hook.ts";
import { GIVES_ACCESS, HELD_FROM_AUTOMATION_CONTENT } from "../../lib/automation-content.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const AUTO = "automation:aut_0123456789abcdef0123456789abcdef:webhook:usr_olivia";
function hook(
  marks: Record<string, string>,
  made: Record<string, number> = { thr_new: 10, thr_help: 10, thr_new2: 10, thr_new3: 10 },
  outside: readonly string[] = [],
) {
  const calls: Array<[string, unknown]> = [];
  const h = createGateHook({
    call: async (cap, input) => {
      calls.push([cap, input]);
      return { ok: true };
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    holdsOutside: (ids) => ids.some((id) => outside.includes(id)),
    automationMarked: (ids) => {
      for (const id of ids) if (marks[id]?.startsWith("automation:")) return marks[id]!;
      return null;
    },
    madeSince: (id, at) => (made[id] ?? -1) >= at,
    threads: (id) => (id === "thr_child" ? ["thr_child", "thr_run"] : [id]),
  });
  return { h, calls };
}
const cap = (name: string) => ({ name, v: 1, effects: "write" }) as unknown as CapabilityDef;
const agent = (thread?: string) => ({
  space: "spc_core",
  principal: { kind: "agent" as const, id: "agt_desk" },
  actingFor: "usr_olivia",
  ...(thread ? { thread } : {}),
});
const person = (thread: string) => ({
  space: "spc_core",
  principal: { kind: "person" as const, id: "usr_olivia" },
  thread,
});

test("every listed capability is held for an agent in an Automation-marked thread or one under it, and nothing else is", async () => {
  const { h } = hook({ thr_run: AUTO, thr_read: "automations.read_docs" });
  for (const name of HELD_FROM_AUTOMATION_CONTENT) {
    assert.equal(
      await h.fromAutomationContent!(cap(name), agent("thr_run") as never, {}),
      true,
      `${name} held in the Run's thread`,
    );
    assert.equal(
      await h.fromAutomationContent!(cap(name), agent("thr_child") as never, {}),
      true,
      `${name} held in a thread under it`,
    );
    assert.equal(
      await h.fromAutomationContent!(cap(name), agent("thr_read") as never, {}),
      false,
      `${name}: a page-read mark is as in rc.25`,
    );
    assert.equal(
      await h.fromAutomationContent!(cap(name), agent("thr_plain") as never, {}),
      false,
      `${name}: an unmarked chat`,
    );
    assert.equal(
      await h.fromAutomationContent!(cap(name), person("thr_run") as never, {}),
      false,
      `${name}: a person's own call`,
    );
  }
  assert.equal(
    await h.fromAutomationContent!(cap("webhooks.create"), agent() as never, {}),
    true,
    "no chat: what it read is unknown, so giving access is held",
  );
  assert.equal(
    await h.fromAutomationContent!(cap("automations.create"), agent() as never, {}),
    false,
    "no chat: keeping words is not access",
  );
  assert.equal(
    await h.fromAutomationContent!(cap("members.invites.create"), { ...agent(), setupGrant: true } as never, {}),
    false,
    "the person's setup grant said yes ahead of time",
  );
  assert.equal(
    await h.fromAutomationContent!(cap("records.create"), agent("thr_run") as never, {}),
    false,
    "a plain create is not listed",
  );
  assert.equal(
    await h.fromAutomationContent!(cap("files.move"), agent("thr_run") as never, {}),
    false,
    "moves are not listed (rc.27 risk)",
  );
});

test("a task, helper or crew job the Run's agent starts gets the Run's mark; from a page-read or unmarked chat, nothing is marked", async () => {
  const { h, calls } = hook({ thr_run: AUTO, thr_read: "automations.read_docs" });
  await h.seen!(cap("tasks.create"), {}, { task: { id: "tsk_1", threadId: "thr_new" } }, agent("thr_run") as never, 5);
  await h.seen!(cap("chat.helper.start"), {}, { helper: { threadId: "thr_help" } }, agent("thr_run") as never, 5);
  assert.deepEqual(
    calls.filter(([c]) => c === "gate.taint.mark").map(([, i]) => i),
    [
      { threads: ["thr_new"], source: AUTO },
      { threads: ["thr_help"], source: AUTO },
    ],
  );
  calls.length = 0;
  await h.seen!(cap("tasks.create"), {}, { task: { threadId: "thr_new2" } }, agent("thr_read") as never, 5);
  await h.seen!(cap("tasks.create"), {}, { task: { threadId: "thr_new3" } }, agent("thr_plain") as never, 5);
  assert.deepEqual(
    calls.filter(([c]) => c === "gate.taint.mark"),
    [],
  );
});

test("a read that names threads never marks them, and a creating call marks only the thread it made, not one it names that existed before (pass 4b)", async () => {
  const { h, calls } = hook({ thr_run: AUTO }, { thr_made: 10, thr_old: 1 });
  await h.seen!(
    { name: "tasks.list", v: 1, effects: "read" } as unknown as CapabilityDef,
    {},
    { tasks: [{ threadId: "thr_old" }, { threadId: "thr_made" }] },
    agent("thr_run") as never,
    5,
  );
  await h.seen!(
    { name: "chat.search", v: 1, effects: "read" } as unknown as CapabilityDef,
    {},
    { hits: [{ threadId: "thr_old" }] },
    agent("thr_run") as never,
    5,
  );
  assert.deepEqual(
    calls.filter(([c]) => c === "gate.taint.mark"),
    [],
    "reads mark nothing",
  );
  await h.seen!(
    cap("tasks.plan"),
    {},
    { tasks: [{ threadId: "thr_old" }, { threadId: "thr_made" }] },
    agent("thr_run") as never,
    5,
  );
  assert.deepEqual(
    calls.filter(([c]) => c === "gate.taint.mark").map(([, i]) => i),
    [{ threads: ["thr_made"], source: AUTO }],
    "only the thread this call made",
  );
});

test("a crew started in a marked Run is marked: engine.crew.start returns the crew's new thread (job.threadId, made by its nested helper start during the call) beside the lead's existing one, and only the new one is marked (pass 4c)", async () => {
  const { h, calls } = hook({ thr_run: AUTO }, { thr_crew: 10, thr_lead: 1 });
  await h.seen!(
    cap("engine.crew.start"),
    {},
    { job: { jobId: "crw_1", threadId: "thr_crew", leadThreadId: "thr_lead", agentId: "agt_mate" } },
    agent("thr_run") as never,
    5,
  );
  assert.deepEqual(
    calls.filter(([c]) => c === "gate.taint.mark").map(([, i]) => i),
    [{ threads: ["thr_crew"], source: AUTO }],
  );
});

test("every way of giving access is held for an agent in a chat that holds a stranger's words, or one under it; keeping words for later is not", async () => {
  const { h } = hook({}, {}, ["thr_run"]);
  const held = (name: string, seed: unknown) => h.fromAutomationContent!(cap(name), seed as never, {});
  for (const name of GIVES_ACCESS) {
    assert.equal(await held(name, agent("thr_run")), true, `${name} held`);
    assert.equal(await held(name, agent("thr_child")), true, `${name} held in a thread under it`);
    assert.equal(await held(name, agent("thr_plain")), false, `${name}: a clean chat`);
    assert.equal(await held(name, person("thr_run")), false, `${name}: a person's own call`);
  }
  for (const name of HELD_FROM_AUTOMATION_CONTENT)
    if (!GIVES_ACCESS.includes(name)) assert.equal(await held(name, agent("thr_run")), false, `${name}: not access`);
});

test("a copy is held only when it gives more people the words, in a chat that holds a stranger's words or with no chat", async () => {
  let widens = true;
  const h = createGateHook({
    call: async () => ({}), unseal: () => new Uint8Array(), now: () => 0, hold: () => null,
    holdsOutside: (ids) => ids.includes("thr_run"), evaluators: { "files.move_widens": () => widens },
  });
  const copy = (seed: unknown) => h.fromAutomationContent!(cap("files.copy"), seed as never, {});
  assert.equal(await copy(agent("thr_run")), true, "marked");
  assert.equal(await copy(agent()), true, "no chat");
  assert.equal(await copy(agent("thr_plain")), false, "clean chat");
  widens = false;
  assert.equal(await copy(agent("thr_run")), false, "a copy nobody new can read");
});

test("a step an agent wrote gives access only after a yes when that agent's chat has read outside words, also when they came after the step; a person's step never asks", async () => {
  const outside: string[] = [];
  const { h } = hook({}, undefined, outside);
  const step = (by: object) => ({
    space: "spc_core",
    principal: { kind: "person", id: "usr_olivia" },
    step: { automationId: "aut_1", nodeId: "s", defHash: "h", ...by },
  });
  const held = (by: object, name = "files.share") => h.fromAutomationContent!(cap(name), step(by) as never, {});
  const by = { agentId: "agt_desk", person: "usr_olivia", threadId: "thr_child" };
  assert.equal(await held({ wrote: by }), false, "a clean chat");
  outside.push("thr_run");
  assert.equal(await held({ wrote: by }), true, "the chat above it read outside words since");
  assert.equal(await held({ chosen: by }), true, "it filled the step in");
  assert.equal(await held({ wrote: by }, "records.create"), false, "what gives nobody access goes on");
  assert.equal(await held({ wrote: { agentId: "agt_desk", person: "usr_olivia" } }), true, "nobody knows what an agent with no chat has read");
  assert.equal(await held({}), false, "a person's step, or one a person turned on");
});
