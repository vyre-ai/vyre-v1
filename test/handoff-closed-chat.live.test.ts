// A message nobody starts on, on a real server: whether the chat is open or closed, a person hears of it once, and what is written in the chat is Vyre's own line.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { boot, call, clock, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
const MIN = 60_000;
for (const close of [false, true])
  test(`a message waits and the chat is ${close ? "closed" : "open"}: a person gets a task`, { timeout: 200_000 }, async (t) => {
    const dir = seededDir();
    const d = await boot(dir);
    t.after(async () => { await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
    await connect(d);
    const lena = await newAgent(d, "Lena"), dex = await newAgent(d, "Dex");
    const s = await call(d, "chat.start", { kind: "chat", agentIds: [lena.id, dex.id], idempotencyKey: "s" });
    const threadId = s.data.thread.threadId as string;
    const db = new DatabaseSync(d.paths.modules);
    t.after(() => db.close());
    db.prepare("INSERT INTO engine_thread_lease (thread_id, holder, expires_at, turn_id) VALUES (?, ?, ?, NULL)").run(threadId, "stuck:1", clock.t + 9_000 * MIN);
    await call(d, "chat.post", { threadId, body: "please do this", mentions: [{ kind: "agent", id: dex.id }], idempotencyKey: "p" });
    const states = () => db.prepare("SELECT agent_id, state, retried_at, lead_told_at, person_told_at FROM engine_thread_queue WHERE thread_id = ?").all(threadId);
    await waitFor(async () => { await d.hooks?.pump?.(); return states().length ? true : null; }, 30_000, () => hostLog(d));
    if (close) { const c = await call(d, "threads.close", { threadId, idempotencyKey: "c" }); assert.equal(c.status, 200, JSON.stringify(c.data)); }
    await d.hooks?.pump?.();
    for (let i = 0; i < 36; i++) { clock.t += 5 * MIN; await d.hooks!.runPeriodic("engine.handoffs"); await d.hooks?.pump?.(); }
    const notes = ((await call(d, "chat.messages.list", { threadId })).data.messages as Array<{ author: { kind: string; id: string }; body: string }>).filter((m) =>
      m.body.includes("has not started"),
    );
    assert.deepEqual(notes.map((m) => m.author.id), close ? [] : ["svc_host"], "the note is Vyre's own, never the person's");
    const tasks = (await call(d, "tasks.list", { scope: "mine", kinds: ["unblock"], states: ["todo"], limit: 50 })).data.tasks ?? [];
    assert.equal(tasks.length, 1, JSON.stringify(states()) + hostLog(d).slice(0, 700));
  });
