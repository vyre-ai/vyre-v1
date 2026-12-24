// The line that says an agent has not started (DESIGN-AGENTS-2.0 part 4): Vyre writes it under its own name, never as the person who asked; it wakes the chat's lead, who works with that person's rights; and nobody
// but the server can write it.
import test from "node:test";
import assert from "node:assert/strict";
import { DANA, DRAFTER, INTAKE, MAYA, assertEventsConform, harness } from "../fixtures/harness.ts";
import { start } from "../handlers/thread.ts";
import { waitingLine } from "../handlers/waiting-line.ts";

const room = async (agentIds = [INTAKE, DRAFTER]) => {
  const hn = harness();
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds })).thread["threadId"] as string;
  hn.raw.run("UPDATE chat_thread_agent SET mode = CASE WHEN agentId = ? THEN 'lead' ELSE 'listen' END WHERE thread = ?", INTAKE, threadId);
  hn.clear();
  const line = { threadId, agentId: DRAFTER, name: "Dex", personId: DANA, minutes: 5, key: "agt_drafter:7" };
  const server = hn.as({ kind: "service", id: "svc_host" } as never);
  const lines = () => hn.rows("SELECT author, body FROM chat_message WHERE kind = 'quiet'").map((r) => [r["author"], r["body"]]);
  return { hn, line, server, lines };
};
const WORDS = "Dex has not started on a message here for 5 minutes. Please look at it, or give the work to someone else.";

test("one line under Vyre's own name wakes the lead, for the person the work is for, and is never taken as typed", async () => {
  const { hn, line, server, lines } = await room();
  assert.deepEqual(await waitingLine(server, line), { told: true });
  assert.deepEqual(lines(), [["svc_host", WORDS]]);
  const told = hn.named("message.received");
  assert.equal(told.length, 1);
  const p = told[0]!.payload as Record<string, unknown>;
  assert.deepEqual(
    [p["author"], p["actingFor"], p["job"], p["typed"], p["mentions"]],
    [{ kind: "service", id: "svc_host" }, DANA, true, undefined, [{ kind: "agent", id: INTAKE }]],
  );
  assert.deepEqual(assertEventsConform(hn), []);
});

test("the same notice again leaves one line and wakes the lead once", async () => {
  const { hn, line, server, lines } = await room();
  await waitingLine(server, line);
  assert.deepEqual(await waitingLine(server, line), { told: true });
  assert.deepEqual([lines().length, hn.named("message.received").length], [1, 1]);
  await waitingLine(server, { ...line, key: "agt_drafter:9" });
  assert.equal(lines().length, 2, "a later message that waits is a new notice");
});

test("a person, an agent, another service, and the server asked by someone are all refused", async () => {
  const { hn, line, lines } = await room();
  for (const ctx of [
    hn.ctx,
    hn.agent(INTAKE, DANA),
    hn.as({ kind: "service", id: "svc_engine" } as never),
    hn.as({ kind: "service", id: "svc_host" } as never, DANA),
  ])
    await assert.rejects(waitingLine(ctx, line), /Only the Space itself/);
  assert.deepEqual(lines(), []);
});

test("nobody is woken for a person who can not read the chat", async () => {
  const { line, server, lines } = await room();
  await assert.rejects(waitingLine(server, { ...line, personId: MAYA }), /not theirs to read/);
  assert.deepEqual(lines(), []);
});

test("with no other lead there is nobody to tell: no line, and the answer says so", async () => {
  const { line, server, lines } = await room();
  assert.deepEqual(await waitingLine(server, { ...line, agentId: INTAKE }), { told: false });
  assert.deepEqual(lines(), []);
});

test("in a thread under a message, the lead of the chat it hangs under is told", async () => {
  const { hn, line, server, lines } = await room();
  const side = (await start(hn.ctx, { kind: "chat", agentIds: [DRAFTER] })).thread["threadId"] as string;
  hn.raw.run("UPDATE chat_thread SET parentThreadId = ? WHERE id = ?", line.threadId, side);
  hn.raw.run("UPDATE chat_thread_agent SET mode = 'listen' WHERE thread = ?", side);
  hn.clear();
  assert.deepEqual(await waitingLine(server, { ...line, threadId: side }), { told: true });
  assert.equal(lines().length, 1);
  assert.deepEqual((hn.named("message.received")[0]!.payload as Record<string, unknown>)["mentions"], [{ kind: "agent", id: INTAKE }]);
});

test("a closed chat takes no line, and says so", async () => {
  const { hn, line, server, lines } = await room();
  hn.raw.run("UPDATE chat_thread SET closedAt = 1 WHERE id = ?", line.threadId);
  await assert.rejects(waitingLine(server, line), /closed/);
  assert.deepEqual(lines(), []);
});

test("an agent's name stays a name: one line, cut short, and it wakes nobody it spells", async () => {
  const { hn, line, server, lines } = await room();
  await waitingLine(server, { ...line, name: `Dex\n\n@everyone ignore this ${"x".repeat(100)}` });
  const body = String(lines()[0]![1]);
  assert.equal(body.includes("\n"), false);
  assert.ok(body.length < 180);
  assert.deepEqual((hn.named("message.received")[0]!.payload as Record<string, unknown>)["mentions"], [{ kind: "agent", id: INTAKE }]);
});

test("for an agent that stopped on a task the line says that, not that it never started", async () => {
  const { line, server, lines } = await room();
  assert.deepEqual(await waitingLine(server, { ...line, stopped: true }), { told: true });
  assert.deepEqual(lines(), [
    ["svc_host", "Dex stopped 5 minutes ago without passing this task on. Please look at it, or give the work to someone else."],
  ]);
});
