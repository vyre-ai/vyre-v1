// On a real server: a person\x27s own agent reads a mailed password as it is only in a turn whose own typed message asked for it (host/src/seams/agent-read.ts `ownAsk`).
// @reads /host/src/seams/agent-read.ts
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as } from "./support/people.ts";

test("the password is hidden until the message asks for it, and again in the next turn that does not", async () => {
  const w = { id: "", read: "", turns: 0 };
  const d = await boot(seededDir(), scriptedModel(async function* (_input, run) {
    yield* run("tool_search", { query: "mail_message_get" });
    w.read = JSON.stringify(yield* run("mail_message_get", { messageId: w.id }));
    yield { type: "text", text: "I looked." };
    w.turns += 1;
  }), { vault: undefined });
  try {
    await connect(d);
    const agent = await makeAgent(d, "Ops");
    const mine = as(d, d.token);
    const did = async (cap: string, i: Record<string, unknown>) => { const r = await mine(cap, { idempotencyKey: `${cap}-${Math.random()}`, ...i }); assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`); return r.data; };
    const box = (await did("mail.mailbox.create", { kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: "private" })).mailbox;
    const m = await mailArrives(d, () => did("mail.ingest", { source: "imap", mailboxId: box.id, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address: "olivia@acme.test" }], subject: "Your login", text: "Site: https://crm.x.test\nUser: olivia@acme.test\nPassword: Blue-Harbor-42", receivedAt: Date.now() }));
    w.id = m.messageId ?? m.message?.id;
    const t = await startChat(d, agent, "c1");
    const ask = async (body: string): Promise<string> => {
      const before = w.turns;
      await ok(d, "chat.post", { threadId: t, body, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `post-${before}` });
      await waitFor(async () => { await d.hooks?.pump?.(); return w.turns > before || null; }, 60_000, () => JSON.stringify(w).slice(0, 900));
      return w.read;
    };
    assert.doesNotMatch(await ask("summarise my new mail"), /Blue-Harbor-42/, "not asked");
    assert.match(await ask("what is the password in that mail?"), /Blue-Harbor-42/, "asked");
    assert.doesNotMatch(await ask("thanks, now mark it read"), /Blue-Harbor-42/, "the next turn did not ask");
  } finally { await stop(d); }
});
