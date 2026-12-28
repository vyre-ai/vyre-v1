// On a booted server: work that goes on by itself after a wait goes on for the person who asked for it, never for whoever the chat belongs to, also after the server stopped meanwhile.
// When that person can no longer open the chat it does not go on, and the chat says so.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { ok, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import { scriptedModel } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";

const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
};

test("after a wait an agent goes on for the person who asked, and for nobody when they are out of the chat", async () => {
  const dir = seededDir();
  const went: Array<{ asker: string; notice: string }> = [];
  const model = scriptedModel(async function* (input: TurnInput, run: RunTool) {
    const want = /wait (\{.*\})/.exec(String((input as { trigger?: { body?: string } }).trigger?.body ?? ""));
    if (input.notice) went.push({ asker: String(input.asker ?? ""), notice: input.notice });
    else if (want) {
      yield* run("tool_search", { query: "wait_for" });
      yield* run("wait_for", JSON.parse(want[1]!));
    }
    yield { type: "text", text: "Here I am." };
  });
  const start = () => boot(dir, model, undefined, { providerFetch, session } as never);
  let d = await start();
  const waits = (): Array<{ id: string; status: string }> => d.db!.all("SELECT id, status FROM runs_items WHERE kind = 'wait'") as never;
  try {
    await connect(d);
    const agent = (await ok(d, "agents.create", { name: "Waiter", role: "Waits" })).agent.agentId as string;
    const folder = (await ok(d, "vault.folders.create", { name: "Team AI", scope: "shared" })).folder.id;
    const key = { providerKey: "openai", connection: "api_key", apiKey: "sk-test-turnasker-0123456789" }; // secret-scan: fake
    await ok(d, "providers.add", { ...key, scope: "shared", name: "Team OpenAI", folderId: folder });
    // a chat Olivia started, with Mia let in
    const chat = (await ok(d, "threads.start", { kind: "chat", agentIds: [agent], title: "Parts" })).thread.threadId as string;
    await ok(d, "threads.members.add", { threadId: chat, personId: "usr_mia" });
    await ok(d, "threads.set_mode", { threadId: chat, mode: "auto" });
    const open = (await ok(d, "channels.create", { name: "open-work", visibility: "public" })).channel.mainThreadId as string;

    /** `who` asks the agent to wait for a job; the job comes back. */
    const waitFrom = async (who: string, note: string): Promise<string> => {
      const job = (await ok(d, "runs.start", { kind: "routine", owner: "usr_olivia", name: "Open job", threadId: open })).runId as string;
      const before = waits().length;
      await okAs(d, who, "chat.post", { threadId: chat, body: `wait ${JSON.stringify({ on: { run: job }, note })}`, mentions: [{ kind: "agent", id: agent }] });
      await waitFor(async () => {
        await d.hooks!.pump();
        const running = d.db!.all("SELECT 1 AS x FROM engine_thread_queue WHERE state IN ('queued', 'running')").length;
        return waits().length > before && running === 0 ? true : null;
      }, 20_000, () => hostLog(d).slice(-2000));
      return job;
    };
    const look = async (): Promise<void> => {
      await d.hooks!.pump();
      await d.hooks!.runPeriodic("runs.sweep_waits");
      await d.hooks!.pump();
    };

    const jobs = [await waitFrom("usr_mia", "Note of Mia"), await waitFrom("usr_olivia", "Note of Olivia")];
    await d.stop();
    d = await start();
    for (const runId of jobs) await ok(d, "runs.stop", { runId });
    await waitFor(async () => {
      await look();
      return went.length >= 2 ? true : null;
    }, 20_000, () => JSON.stringify({ went, waits: waits(), log: hostLog(d).slice(-2000) }));
    const of = (word: string): string[] => went.filter((t) => t.notice.includes(word)).map((t) => t.asker);
    assert.deepEqual([of("Note of Mia"), of("Note of Olivia")], [["usr_mia"], ["usr_olivia"]], "each goes on for the one who asked, and reads only their own note");

    const last = await waitFrom("usr_mia", "Second note of Mia");
    const before = went.length;
    await ok(d, "threads.members.remove", { threadId: chat, personId: "usr_mia" });
    await ok(d, "runs.stop", { runId: last });
    const said = async (): Promise<number> => JSON.stringify(await ok(d, "chat.messages.list", { threadId: chat })).split("can no longer open this chat").length - 1;
    await waitFor(async () => {
      await look();
      return (await said()) > 0 ? true : null;
    }, 20_000, () => JSON.stringify({ went, waits: waits(), log: hostLog(d).slice(-2000) }));
    await look();
    assert.equal(await said(), 1, "the chat says it once");
    assert.equal(went.length, before, "it does not go on, not for Mia and not for the owner of the chat");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
