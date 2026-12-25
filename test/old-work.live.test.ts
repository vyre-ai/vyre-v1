// The cards for old work on Home, pressed against a booted server: what the screen sends and reads is what the server takes and gives.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadConfig } from "../host/src/daemon/config.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { createLiveProvider } from "../ui/src/v2/provider/index.ts";
import { startProject } from "../ui/src/v2/shell/first-project.ts";
import { maps } from "../ui/src/v2/shell/live.ts";
import { boot, ok as okOf, seededDir } from "./support/eco-live.ts";

/* Home speaks here to a real server: a stand-in answered in the shape the screen expected, and three presses on old work failed for real */
test("old work on Home: a piece becomes a project with its goal whatever its name, and Continue gives back one chat", async () => {
  const dir = seededDir();
  const noModel = () => Promise.reject(new Error("no model runs here"));
  const d = await boot(dir, noModel, { config: loadConfig(["--data-dir", dir, "--port", "0", "--space-kind", "personal"], {}, "1.2.3") });
  try {
    const ok = async <T>(cap: string, input: unknown): Promise<T> => (await okOf(d, cap, input)) as T;
    const home = createLiveProvider({ call: ok }, maps, createTestClock());
    for (const name of ["Tea shop", "Q3/Q4 <b>taxes</b> & more", `#1 ${"a very long name ".repeat(7)}`.trim(), "###"]) {
      const { projectId, recordId } = await startProject(home, name, `old-work:${name}`);
      assert.deepEqual(await startProject(home, name, `old-work:${name}`), { projectId, recordId }, "a second press finds the same project");
      await home.act("shell.project.goal", { recordId, goal: "It is done" });
      const { fields } = (await ok<{ record: { fields: { title: string; goal: string } } }>("records.get", { type: "project", recordId })).record;
      assert.deepEqual([fields.title, fields.goal], [name, "It is done"]);
    }
    const imported = await ok<{ sessions: { conversationId: string }[] }>("sessions.import", {
      provider: "codex",
      sourceKey: "codex:old",
      consent: { previewedAt: 1, confirmedAt: 2 },
      idempotencyKey: "old-import",
      sessions: [{ sourceSessionId: "old", title: "Old", startedAt: 1, messages: [{ sourceMessageId: "m1", role: "user", text: "Sort my receipts", at: 1 }] }],
    });
    const conversationId = imported.sessions[0]!.conversationId;
    const { agent } = await ok<{ agent: { agentId: string } }>("agents.create", { name: "Carrier", idempotencyKey: "old-agent" });
    const go = () => home.act("shell.old_work.continue", { conversationId, spaceId: "spc_core", agentId: agent.agentId }) as Promise<{ threadId: string }>;
    const first = await go();
    assert.match(first.threadId, /^thr_/);
    assert.deepEqual(await go(), first, "a second press opens the same chat");
    await home.act("shell.old_work.settle", { conversationIds: [conversationId] });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
