// A message no agent starts on, on a real server: it is tried again, the chat's lead gets one line, then the person gets one task that opens the chat. A restart in between repeats nothing, and when the chat is
// free again every message is answered.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, clock, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";

const MIN = 60_000;

test("a message nobody starts on reaches the lead, then a person, each once, also over a restart", { timeout: 240_000 }, async (t) => {
  const dir = seededDir();
  let d: Daemon = await boot(dir);
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const lena = await newAgent(d, "Lena");
  const dex = await newAgent(d, "Dex");
  const started = await call(d, "chat.start", { kind: "chat", agentIds: [lena.id, dex.id], idempotencyKey: "hu-start" });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  const threadId = started.data.thread.threadId as string;

  // something else holds the chat, so no turn can start in it
  const db = new DatabaseSync(d.paths.modules);
  t.after(() => db.close());
  db.prepare("INSERT INTO engine_thread_lease (thread_id, holder, expires_at, turn_id) VALUES (?, 'stuck:1', ?, NULL)").run(
    threadId,
    clock.t + 1_000 * MIN,
  );
  const posted = await call(d, "chat.post", {
    threadId,
    body: "the private words",
    mentions: [{ kind: "agent", id: dex.id }],
    idempotencyKey: "hu-post",
  });
  assert.equal(posted.status, 200, JSON.stringify(posted.data));
  const waits = (agentId: string): number =>
    (
      db
        .prepare("SELECT COUNT(*) AS n FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND state = 'queued'")
        .get(threadId, agentId) as { n: number }
    ).n;
  await waitFor(
    async () => {
      await d.hooks?.pump?.();
      return waits(dex.id) === 1 ? true : null;
    },
    30_000,
    () => hostLog(d),
  );

  const later = async (minutes: number): Promise<void> => {
    clock.t += minutes * MIN;
    await d.hooks!.runPeriodic("engine.handoffs");
    await d.hooks!.runPeriodic("engine.handoffs");
    await d.hooks?.pump?.();
  };
  const notices = async (): Promise<string[]> =>
    (
      (await call(d, "chat.messages.list", { threadId })).data.messages as Array<{ author: { id: string }; body?: string }>
    )
      .filter((m) => m.author.id === "svc_host") // the stand-in model answers with the words it was given
      .map((m) => m.body ?? "")
      .filter((b) => /has not started on a message/.test(b));
  const tasks = async (): Promise<Array<Record<string, unknown>>> =>
    ((await call(d, "tasks.list", { scope: "mine", kinds: ["unblock"], states: ["todo"], limit: 50 })).data.tasks ??
      []) as Array<Record<string, unknown>>;

  await later(5);
  assert.deepEqual([await notices(), (await tasks()).length], [[], 0], "the second try comes first");
  await later(1);
  assert.equal((await notices()).length, 1, hostLog(d));
  assert.match((await notices())[0]!, /^Dex /);
  assert.equal(waits(lena.id), 1, "the line wakes the lead");
  assert.equal((await tasks()).length, 0);

  await d.stop();
  d = await boot(dir);
  await later(0);
  assert.equal((await notices()).length, 1, "a restart repeats nothing");
  await later(5);
  await later(20);
  const open = await tasks();
  assert.equal(open.length, 1, hostLog(d));
  assert.match(String(open[0]!["title"]), /^Dex /);
  assert.equal(open[0]!["threadId"], threadId, "the task opens the chat");
  assert.doesNotMatch(JSON.stringify(open), /private words/);

  db.prepare("DELETE FROM engine_thread_lease WHERE thread_id = ?").run(threadId);
  await d.hooks!.runPeriodic("engine.handoffs");
  await later(0);
  await call(d, "chat.post", {
    threadId,
    body: "and now?",
    mentions: [{ kind: "agent", id: dex.id }],
    idempotencyKey: "hu-after",
  });
  await waitFor(
    async () => {
      await d.hooks?.pump?.();
      return waits(dex.id) + waits(lena.id) === 0 ? true : null;
    },
    30_000,
    () => hostLog(d),
  );
  await later(60);
  assert.deepEqual([(await notices()).length, (await tasks()).length], [1, 1], "nothing new is said once it moves");
});
