// What an agent learned from a line in a channel goes when its writer deletes that line: chat tells memory. The real server; only the model is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";

test("a fact learned in a channel is forgotten when its writer deletes the message", { timeout: 200_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let n = 0;
  const ok = async (cap: string, input: object) => {
    const r = await call(d, cap, { idempotencyKey: `dc-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
    return r.data;
  };
  await connect(d);
  const agent = await newAgent(d, "Keeper");
  const { channel } = await ok("channels.create", { name: "harbour", visibility: "public", agentIds: [agent.id] });
  const threadId = channel.mainThreadId as string;
  const post = async (body: string) => (await ok("chat.post", { threadId, body })).message.messageId as string;
  // kept or still a suggestion: both are what the agent holds from the line
  const about = async (word: RegExp): Promise<string[]> => {
    const all = new Set<string>();
    for (const fromMe of [true, false])
      for (const f of (await ok("memory.facts.list", { agentId: agent.id, fromMe, status: ["current", "proposed"] })).facts as { text: string }[])
        if (word.test(f.text)) all.add(f.text);
    return [...all];
  };

  // the second line replaces the first: both say what the same person prefers for the same project
  await post("I prefer amber folders for the harbour project.");
  const said = await post("I prefer morning calls for the harbour project.");
  // the pass over the channel runs when somebody speaks to the agent and enough lines have come in
  for (let i = 0; i < 45; i++) await post(`Line ${i} about the plan.`);
  await ok("chat.post", { threadId, body: "What is the plan?", mentions: [{ kind: "agent", id: agent.id }] });
  await waitFor(
    async () => {
      await d.hooks?.pump?.();
      return (await about(/morning/i)).length > 0 ? true : null;
    },
    30_000,
    () => hostLog(d),
  );

  assert.deepEqual(await about(/amber/i), [], "the newer line replaced the older one");

  await ok("chat.delete_message", { threadId, messageId: said });
  assert.deepEqual(await about(/morning/i), [], "the fact went with its message");
  assert.equal((await about(/amber/i)).length, 1, "and what it had replaced is true again");
});
