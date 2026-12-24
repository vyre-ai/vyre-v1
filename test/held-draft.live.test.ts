// An agent asks to send a draft, on a booted daemon: the card shows the draft's own words and not the agent's, a draft edited while it waits is not sent and the card shows the new words, and a
// template is filled in before the person reads it. The server here has no sending domain, so a yes that gets as far as sending answers with that and nothing leaves.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { heldMail } from "../apps/app/src/places/chats/needsyou/heldmail.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const ok = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<Json> => {
  const r = await call(d, cap, { idempotencyKey: `hd-${cap}-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
};

test("held draft live: the card is the draft, a changed draft is not sent, a template is filled before it is read", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Drafter");
    const box = (await ok(d, "mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox;
    const threadId = (await ok(d, "chat.start", { kind: "chat", agentIds: [agent.id] })).thread.threadId as string;
    await ok(d, "threads.set_mode", { threadId, mode: "auto" });
    const ask = async (tool: string, input: Record<string, unknown>): Promise<void> => {
      await ok(d, "chat.post", { threadId, body: `TOOL ${tool} ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agent.id }] });
    };
    const seen = new Set<string>();
    const nextHold = async (): Promise<string> => {
      const hold = await waitFor(
        async () => {
          await d.hooks?.pump?.();
          const holds = (await call(d, "gate.holds.list", { states: ["held"] })).data.holds as Array<{ capName: string; taskId: string }> | undefined;
          return holds?.find((h) => h.capName === "mail.send" && !seen.has(h.taskId)) ?? null;
        },
        40_000,
        () => hostLog(d),
      );
      seen.add(hold.taskId);
      return hold.taskId;
    };
    const card = async (taskId: string): Promise<NonNullable<ReturnType<typeof heldMail>>> => {
      const { task } = await ok(d, "tasks.get", { taskId });
      read = task.digest;
      const mail = heldMail(task);
      assert.ok(mail, "the held task carries the mail");
      return mail;
    };
    let read: string | undefined; // which card was read: an Allow hands it back
    const allow = (taskId: string) => call(d, "tasks.act", { taskId, action: "approve", digest: read, idempotencyKey: `hd-allow-${++n}` });
    const to = [{ address: "dana@fox.test", name: "Dana Fox" }];

    await ask("mail_draft", { mailboxId: box.id, to, subject: "Fee", text: "The fee is 90.", idempotencyKey: "hd-draft" });
    const draftId = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        return ((await call(d, "mail.drafts.list", { mailboxId: box.id })).data.drafts as Array<{ id: string }> | undefined)?.[0]?.id ?? null;
      },
      40_000,
      () => hostLog(d),
    );
    await ask("mail_send", { mailboxId: box.id, to, subject: "Hello", text: "Just saying hello.", draftId, idempotencyKey: "hd-send" });
    const held = await nextHold();
    assert.equal((await card(held)).subject, "Fee");
    assert.match((await card(held)).body, /The fee is 90/);

    await ok(d, "mail.draft", { mailboxId: box.id, draftId, subject: "Fee", text: "The fee is 900." });
    const first = await allow(held);
    assert.equal(first.status, 422, JSON.stringify(first.data));
    assert.match((await card(held)).body, /The fee is 900/, "the card now shows the new words");
    const second = await allow(held);
    assert.match(JSON.stringify(second.data), /sending domain/i, "the yes on the new words gets as far as sending");

    await ok(d, "mail.template.save", { key: "welcome", subject: "Welcome", text: "Dear friend, welcome." });
    await ask("mail_send", { mailboxId: box.id, to, templateKey: "welcome", idempotencyKey: "hd-template" });
    const templated = await nextHold();
    assert.equal((await card(templated)).subject, "Welcome");
    assert.match((await card(templated)).body, /Dear friend, welcome/);
  } finally {
    await d.stop();
  }
});
