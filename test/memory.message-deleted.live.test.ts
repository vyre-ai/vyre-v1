// What an agent learned from a message goes when the person deletes that message: chat tells memory, and no later chat hears it again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, close, connect, hostLog, newAgent, say, seededDir, waitFor } from "./memory-live-kit.ts";

type Fact = { text: string; sourceLink?: string };

test("a fact learned from a message is forgotten when its writer deletes the message", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const agent = (await newAgent(d, "Keeper")).id;
    const set = await call(d, "agents.update", { agentId: agent, patch: { captureMode: "auto_low_risk" }, idempotencyKey: "deleted-mode" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    const known = async (): Promise<Fact[]> => {
      const r = await call(d, "memory.facts.list", { agentId: agent, status: ["current"], fromMe: true });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return (r.data.facts as Fact[]).filter((f) => f.text.includes("purple folders"));
    };

    const first = await say(d, agent, "I prefer purple folders for client invoices.", "deleted-1");
    await close(d, first.threadId);
    const learned = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const f = await known();
        return f.length > 0 ? f : null;
      },
      20_000,
      () => hostLog(d),
    );
    assert.equal(learned[0]!.sourceLink, `/chats/${first.threadId}#${first.messageId}`, "it was learned from that message");
    const before = await say(d, agent, "which folders do I prefer for client invoices?", "deleted-2");
    assert.match(before.reply, /purple folders/, "and a later chat hears it");

    const gone = await call(d, "chat.delete_message", { threadId: first.threadId, messageId: first.messageId, idempotencyKey: "deleted-del" });
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    assert.deepEqual(await known(), [], "the fact went with its message");
    const after = await say(d, agent, "which folders do I prefer for client invoices?", "deleted-3");
    assert.doesNotMatch(after.reply, /purple folders/, "and no later chat hears it again");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
