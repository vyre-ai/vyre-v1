// A shared mailbox set to Private is closed to members, both when it is switched later and when it is made that way.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, connect, scriptedModel, seededDir, stop } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as, join } from "./support/people.ts";
for (const how of ["switched later", "made private"] as const)
  test(`a shared mailbox ${how}: a member can not open its mail`, async () => {
    const d = await boot(seededDir(), scriptedModel(async function* () { yield { type: "text", text: "ok" }; }), {});
    try {
      await connect(d);
      const mia = await join(d, as(d, d.token), "Member", "mia", "Mia");
      const mine = as(d, d.token), hers = as(d, mia.token);
      const did = async (cap: string, i: Record<string, unknown>) => { const r = await mine(cap, { idempotencyKey: `${cap}-${Math.random()}`, ...i }); assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`); return r.data; };
      const box = (await did("mail.mailbox.create", { kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: how === "made private" ? "private" : "space" })).mailbox;
      if (how === "switched later") await did("mail.mailbox.set_privacy", { mailboxId: box.id, privacy: "private" });
      const m = await mailArrives(d, () => did("mail.ingest", { source: "imap", mailboxId: box.id, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address: "olivia@acme.test" }], subject: "Limit is 310k", text: "Limit is 310k", receivedAt: Date.now() }));
      const id = m.messageId ?? m.message?.id;
      assert.equal((await mine("mail.message.get", { messageId: id })).status, 200, "its owner opens it");
      assert.notEqual((await hers("mail.message.get", { messageId: id })).status, 200, "Mia can not open it");
    } finally { await stop(d); }
  });

test("a mailbox made private before it was enforced is closed at the next start", async () => {
  const dir = seededDir();
  const model = () => scriptedModel(async function* () { yield { type: "text", text: "ok" }; });
  let d = await boot(dir, model(), {});
  try {
    await connect(d);
    const mia = await join(d, as(d, d.token), "Member", "mia", "Mia");
    const made = await as(d, d.token)("mail.mailbox.create", { idempotencyKey: "b", kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: "space" });
    const id = made.data.mailbox.id;
    const mail = await mailArrives(d, async () => (await as(d, d.token)("mail.ingest", { idempotencyKey: "m", source: "imap", mailboxId: id, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address: "olivia@acme.test" }], subject: "Limit is 310k", text: "Limit is 310k", receivedAt: Date.now() })).data);
    const sees = async () => (await as(d, mia.token)("mail.message.get", { messageId: mail.messageId ?? mail.message?.id })).status === 200;
    assert.equal(await sees(), true, "open to members while it is the Space's");
    await stop(d);
    // the row of a mailbox that was made private and never said so
    const file = readdirSync(dir, { recursive: true }).map(String).find((x) => x.endsWith("modules.db"))!;
    const raw = new DatabaseSync(path.join(dir, file));
    raw.prepare("UPDATE mail_mailbox SET privacy = 'private' WHERE id = ?").run(id);
    raw.close();
    d = await boot(dir, model(), {});
    assert.equal(await sees(), false, "closed after the start");
  } finally { await stop(d); }
});
