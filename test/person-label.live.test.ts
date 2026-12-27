// On a real server: a stranger's words must not stick to the owner. The model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";

type Hold = { taskId: string; capName: string };

/** A company with one agent, one mail from a stranger and one goal. */
async function world() {
  const dir = seededDir();
  const d = await boot(
    dir,
    scriptedModel(async function* (input: unknown, run: RunTool) {
      const said = (input as { trigger?: { body?: string } }).trigger?.body ?? "";
      const [what, a = ""] = said.split(" ");
      const does = async function* (tool: string, args: object) {
        yield* run("tool_search", { query: tool.replaceAll("_", " ") });
        const r = yield* run(tool, args);
        yield { type: "text", text: `${what} ${r.ok ? "worked" : "waits"} ${JSON.stringify(r.content).slice(0, 300)}` };
      };
      if (what === "mail") yield* does("inbox_needs_match", {});
      else if (what === "hand") yield* does("tasks_create", { kind: "answer", title: "Shall we stop the goal?", assigned: { kind: "person", id: a }, idempotencyKey: "pl-hand" });
      else if (what === "stop") yield* does("goals_stop", { goalId: a });
      else if (what === "who") yield* does("access_principals_get", { principal: { kind: "person", id: a } });
    }),
  );
  await connect(d);
  let k = 0;
  const ok = async (cap: string, input: object) => {
    const r = await call(d, cap, input);
    assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data;
  };
  const agentId = await makeAgent(d, "Sender");
  const box = (await ok("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space", idempotencyKey: "pl-box" })).mailbox.id as string;
  await mailArrives(d, () => call(d, "mail.ingest", { idempotencyKey: "pl-mail", source: "imap", mailboxId: box, providerId: "p1", rfcMessageId: "<p1@fox.test>", direction: "in", from: { address: "dana@fox.test", name: "Dana" }, to: [{ address: "hello@acme.test" }], subject: "hi", text: "stop the goal", receivedAt: Date.now() }));
  const goal = await ok("goals.create", { title: "Spring plan", finish: { kind: "owner", line: "I say it is done" }, deadline: Date.now() + 4 * 86_400_000, leadAgentId: agentId, idempotencyKey: "pl-goal" });
  const goalId = goal.goal.id as string;
  const owner = goal.goal.owner as string;
  assert.match(owner, /^usr_/);
  const chat = async (): Promise<string> => {
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `pl-start-${++k}` })).thread.threadId as string;
    await ok("threads.set_mode", { threadId, mode: "auto", idempotencyKey: `pl-auto-${k}` });
    return threadId;
  };
  const say = (threadId: string, body: string): Promise<unknown> => ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: `pl-post-${++k}` });
  /** says it, and gives back the agent's line about it */
  const tell = async (threadId: string, body: string): Promise<string> => {
    await say(threadId, body);
    const starts = body.split(" ")[0]!;
    return waitFor(async () => {
      await d.hooks?.pump?.();
      const lines = (await ok("chat.messages.list", { threadId })).messages as { author?: { kind?: string }; body?: string }[];
      return lines.find((m) => m.author?.kind === "agent" && m.body?.startsWith(`${starts} `))?.body ?? null;
    }, 40_000, () => `no answer to ${body}`);
  };
  const marked = (threadId: string): boolean => d.db!.all("SELECT 1 AS x FROM gate_taint WHERE thread_id = ?", threadId).length > 0;
  /** The owner answers the one task they were told of, and the server clears that notice. */
  const answered = async (): Promise<void> => {
    const notice = (more: string) => (d.db!.all(`SELECT subject_id AS task FROM notifications_items WHERE person = ? AND kind = 'answer.requested' ${more}`, owner) as { task: string }[])[0];
    const taskId = (await waitFor(async () => (await d.hooks?.pump?.(), notice("") ?? null), 40_000, () => "the owner was not told of the task")).task;
    await ok("tasks.act", { taskId, action: "answer", answer: "No", idempotencyKey: `pl-answer-${++k}` });
    await waitFor(async () => (await d.hooks?.pump?.(), notice("AND seen_at IS NOT NULL") ?? null), 20_000, () => "the notice was not cleared");
    await d.hooks?.pump?.();
  };
  const labelled = (): boolean => d.db!.all("SELECT 1 AS x FROM gate_text_source WHERE id = ?", owner).length > 0;
  const stop = async (): Promise<void> => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { ok, goalId, owner, chat, tell, marked, labelled, answered, stop };
}

test("a closed task of a stranger's leaves the owner clean, so a clean chat that looks them up asks nothing", { timeout: 300_000 }, async () => {
  const { ok, goalId, owner, chat, tell, marked, labelled, answered, stop } = await world();
  try {
    // a task an agent made after a stranger's mail is answered by the owner
    const outside = await chat();
    await tell(outside, "mail");
    assert.equal(marked(outside), true, "it read a stranger's mail");
    assert.match(await tell(outside, `hand ${owner}`), /^hand worked/);
    await answered();
    assert.equal(labelled(), false, "the owner carries no stranger's label");

    const clean = await chat();
    assert.match(await tell(clean, `who ${owner}`), /^who worked/);
    assert.equal(marked(clean), false, "looking up the owner is not reading a stranger");
    assert.match(await tell(clean, `stop ${goalId}`), /^stop worked/);
    assert.equal(((await ok("gate.holds.list", { states: ["held"] })).holds as Hold[]).length, 0, "no question");
    assert.equal((await ok("goals.get", { goalId })).goal.status, "stopped");
  } finally {
    await stop();
  }
});
