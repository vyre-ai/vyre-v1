// A real server, a chat that Mia reads too: whether a mail was sent is not told when Mia may not open that mail, and it sounds like a mail that is not there. Alone with the agent it is told.
import test from "node:test";
import assert from "node:assert/strict";
import { mailArrives } from "./mail-arrives-kit.ts";
import { bootReach } from "./support/reach-kit.ts";

test("in a chat others read, a closed mail has no delivery to tell of", { timeout: 300_000 }, async () => {
  process.env["REACH_WAIT"] ??= "60000"; // a busy machine answers late, and a late answer is not a refusal
  const r = await bootReach();
  try {
    const O = "owner";
    const bot = (await r.must(O, "agents.create", { name: "Botty", role: "You help.", sharing: "everyone" })).agent.agentId as string;
    let n = 0;
    const mailIn = async (name: string, closed: boolean): Promise<string> => {
      const address = `${name}@acme.test`;
      const box = (await r.must(O, "mail.mailbox.create", { kind: "shared", address, title: address, privacy: "space" })).mailbox.id as string;
      if (closed) await r.must(O, "mail.mailbox.set_privacy", { mailboxId: box, privacy: "private" });
      const p = `p${++n}`;
      const m = await mailArrives(r.d, () => r.must(O, "mail.ingest", { source: "imap", mailboxId: box, providerId: p, rfcMessageId: `<${p}@x.test>`, direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address }], subject: `${name} subject`, text: "words", receivedAt: Date.now() }));
      const id = /eml_[a-z0-9]+/.exec(JSON.stringify(m))![0];
      // no provider here: the mail counts as one that was sent and came back
      r.d.db!.run("UPDATE mail_message SET direction = ?, status = ?, \"sentAt\" = ? WHERE id = ?", "out", "bounced", Date.now(), id);
      return id;
    };
    const [shut, open] = [await mailIn("zebra", true), await mailIn("openly", false)];
    assert.equal((await r.as("usr_mia", "mail.delivery_state", { messageId: open })).status, 200, "Mia may open this one");
    assert.notEqual((await r.as("usr_mia", "mail.delivery_state", { messageId: shut })).status, 200, "and not that one");
    const alone = (await r.must(O, "chat.start", { kind: "chat", agentIds: [bot] })).thread.threadId as string;
    const shared = (await r.must(O, "channels.create", { name: "room", visibility: "invite", memberIds: ["usr_mia"], agentIds: [bot] })).channel.mainThreadId as string;
    const ask = async (thread: string) => {
      const steps = { closed: { messageId: shut }, none: { messageId: "eml_01k00000000000000000000000" }, open: { messageId: open }, list: {} };
      const got = await r.chain(O, Object.entries(steps).map(([k, input]) => ({ k, tool: "mail_delivery_state", input: () => input })), undefined, bot, thread);
      return (k: keyof typeof steps): string => (got[k]?.text ?? "no answer").replace(/trc_[a-z0-9]+|"traceId":"[^"]*"/g, "");
    };
    const own = await ask(alone);
    assert.match(own("closed"), /"sent"/, "alone: " + own("closed"));
    assert.match(own("list"), /zebra subject/, "alone, the list: " + own("list"));
    const here = await ask(shared);
    assert.match(here("open"), /"sent"/, "everybody here may open it: " + here("open"));
    assert.equal(here("closed"), here("none"), "closed and not there are one answer");
    assert.doesNotMatch(here("closed"), /"sent"|zebra/);
    assert.match(here("list"), /openly subject/, "the list still has the open one: " + here("list"));
    assert.doesNotMatch(here("list"), new RegExp(`zebra|${shut}`), "and nothing of the closed one");
  } finally {
    await r.stop();
  }
});
