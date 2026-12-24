// On a booted server: an agent in a private chat waits for work that everybody sees. Whoever sees that work, but not the chat, learns nothing of the wait: not its name, not the note, not which chat it is, before and after it ends.
// The person it works for sees it, finds it and stops it.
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
  return {
    space: "spc_core",
    principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" },
    device: "mac",
  };
};

test("only who may read the chat an agent waits in learns of its wait, also when the work it waits for is open to all", async () => {
  const dir = seededDir();
  const notices: string[] = [];
  const model = scriptedModel(async function* (input: TurnInput, run: RunTool) {
    const body = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
    const want = /wait (\{.*\})/.exec(body);
    if (input.notice) notices.push(input.notice);
    if (want && !input.notice) {
      yield* run("tool_search", { query: "wait_for" });
      yield* run("wait_for", JSON.parse(want[1]!));
    }
    yield { type: "text", text: "Here I am." };
  });
  const d = await boot(dir, model, undefined, { providerFetch, session } as never);
  const waits = (): Array<{ id: string; status: string }> =>
    d.db!.all("SELECT id, status FROM runs_items WHERE kind = 'wait' ORDER BY started_at, id") as never;
  /** The whole answer as text, whatever it is: a refusal must not carry it either. */
  const text = async (who: string, cap: string, input: Record<string, unknown>): Promise<string> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
    });
    return r.text();
  };
  try {
    await connect(d);
    const agent = (await ok(d, "agents.create", { name: "Waiter", role: "Waits" })).agent.agentId as string;
    const folder = (await ok(d, "vault.folders.create", { name: "Team AI", scope: "shared" })).folder.id;
    const key = { providerKey: "openai", connection: "api_key", apiKey: "sk-test-turnasker-0123456789" }; // secret-scan: fake
    await ok(d, "providers.add", { ...key, scope: "shared", name: "Team OpenAI", folderId: folder });
    const open = (await ok(d, "channels.create", { name: "open-work", visibility: "public" })).channel
      .mainThreadId as string;
    const quiet = (await ok(d, "channels.create", { name: "pay-talk", visibility: "invite" })).channel;
    const chat = quiet.mainThreadId as string;
    await ok(d, "channels.members.add", { channelId: quiet.channelId, personIds: ["usr_mia"] });
    await ok(d, "channels.agents.add", { channelId: quiet.channelId, agentId: agent, mode: "listen" });
    await ok(d, "threads.set_mode", { threadId: chat, mode: "auto" });

    // any work in a private chat, not only a wait: its events are for that chat too
    const quietJob = (
      await ok(d, "runs.start", { kind: "routine", owner: "usr_olivia", name: "Quietwork", threadId: chat })
    ).runId as string;
    await ok(d, "runs.stop", { runId: quietJob, reason: "Quietwork is over" });

    /** Mia asks the agent in a chat to wait. The clock stands still here, so the new wait is the one that was not there before, not the last. */
    const askToWait = async (threadId: string, input: Record<string, unknown>): Promise<string> => {
      const before = new Set(waits().map((x) => x.id));
      await okAs(d, "usr_mia", "chat.post", {
        threadId,
        body: `wait ${JSON.stringify(input)}`,
        mentions: [{ kind: "agent", id: agent }],
      });
      return waitFor(
        async () => {
          await d.hooks!.pump();
          return waits().find((x) => !before.has(x.id))?.id ?? null;
        },
        20_000,
        () => hostLog(d).slice(-2000),
      );
    };
    const wait = async (note: string): Promise<{ job: string; id: string }> => {
      const job = (
        await ok(d, "runs.start", { kind: "routine", owner: "usr_olivia", name: "Open job", threadId: open })
      ).runId as string;
      return { job, id: await askToWait(chat, { on: { run: job }, label: "Quietlabel", note }) };
    };
    const outside = async (w: { job: string; id: string }, when: string): Promise<void> => {
      for (const who of ["usr_sana", "usr_tess", "usr_adam"]) {
        // a guest is told of neither; the others see the job, so what they do not see is the wait
        if (who !== "usr_tess")
          assert.match(await text(who, "runs.get", { runId: w.job }), /Open job/, `${who} sees the job itself`);
        const reads: Array<[string, Record<string, unknown>]> = [
          ["runs.get", { runId: w.id }],
          ["runs.get", { runId: w.job }],
          ["runs.list", { scope: "all" }],
          ["runs.list", { scope: "subject", threadId: open }],
          ["events.since", { after: 0, types: ["run.*"], limit: 1000 }],
          ["events.list", { runId: w.id }],
          ["events.list", { types: ["run.waiting", "run.succeeded", "run.stopped"], limit: 500 }],
          ["search.query", { query: "Quietnote" }],
        ];
        for (const [cap, input] of reads) {
          const got = await text(who, cap, input);
          for (const word of ["Quietnote", "Quietlabel", "Quietwork", quietJob, chat])
            assert.ok(!got.includes(word), `${when}: ${who} reads ${word} with ${cap} ${JSON.stringify(input)}`);
        }
      }
    };

    const w = await wait("Quietnote about pay");
    await outside(w, "while it waits");
    assert.match(await text("usr_mia", "runs.get", { runId: w.id }), /Quietlabel/, "the one it works for sees it");
    assert.match(
      await text("usr_mia", "events.since", { after: 0, types: ["run.*"], limit: 1000 }),
      new RegExp(quietJob),
      "who is in the chat reads the events of its work",
    );
    assert.match(await text("usr_mia", "runs.list", { scope: "mine" }), new RegExp(w.id), "and finds it in their list");
    await ok(d, "runs.stop", { runId: w.job });
    await waitFor(
      async () => {
        await d.hooks!.pump();
        await d.hooks!.runPeriodic("runs.sweep_waits");
        return notices.some((n) => n.includes("Quietnote about pay")) ? true : null;
      },
      20_000,
      () => JSON.stringify({ waits: waits(), notices, log: hostLog(d).slice(-2000) }),
    );
    await outside(w, "after it ended");

    const second = await wait("Quietnote again");
    await okAs(d, "usr_mia", "runs.stop", { runId: second.id });
    assert.equal(waits().find((x) => x.id === second.id)!.status, "stopped", "the one it works for stops it");
    await outside(second, "after it was stopped");

    // the other way round: an agent in an open chat waits for any work that ends, and private work ends it. The wait tells how that ended, never what came of it
    await ok(d, "channels.agents.add", {
      channelId: (await ok(d, "threads.get", { threadId: open })).thread.channelId,
      agentId: agent,
      mode: "listen",
    });
    await ok(d, "threads.set_mode", { threadId: open, mode: "auto" });
    const ways: Array<[string, (job: string) => unknown]> = [
      ["any work that ends", () => ({ event: "run.succeeded", filter: { kind: "routine" } })],
      [
        "one of several",
        (job) => ({
          any: [
            { event: "run.succeeded", filter: { runId: job } },
            { event: "run.failed", filter: { runId: job } },
          ],
        }),
      ],
    ];
    for (const [way, on] of ways) {
      const job = (
        await ok(d, "runs.start", { kind: "routine", owner: "usr_olivia", name: "Quietwork", threadId: chat })
      ).runId as string;
      const id = await askToWait(open, { on: on(job), note: "back to it" });
      await ok(d, "runs.finish", { runId: job, status: "succeeded", summary: "Quietresult: pay goes up" });
      await waitFor(
        async () => {
          await d.hooks!.pump();
          await d.hooks!.runPeriodic("runs.sweep_waits");
          return waits().find((x) => x.id === id)!.status === "succeeded" ? true : null;
        },
        20_000,
        () => JSON.stringify({ waits: waits(), log: hostLog(d).slice(-2000) }),
      );
      for (const who of ["usr_sana", "usr_adam", "usr_tess"])
        for (const [cap, input] of [
          ["runs.get", { runId: id }],
          ["runs.list", { scope: "all" }],
          ["events.since", { after: 0, types: ["run.*"], limit: 1000 }],
          ["events.list", { runId: id }],
        ] as Array<[string, Record<string, unknown>]>)
          assert.ok(
            !/Quietresult|Quietwork/.test(await text(who, cap, input)),
            `${way}: ${who} reads the private result with ${cap}`,
          );
      assert.match(
        await text("usr_sana", "runs.get", { runId: id }),
        new RegExp(`Run ${job} succeeded`),
        `${way}: the wait says which work ended, and how`,
      );
    }
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
