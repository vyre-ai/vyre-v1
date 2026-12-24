// "Copy context" holds what people really wrote, also where no agent has ever worked: two people, no agent, a real server-role daemon.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, join } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

let h: Hour;
before(async () => {
  h = await bootHour("briefwords");
});
after(async () => {
  await h?.stop();
});

test("two people with no agent: the page holds what both wrote, as edited, without what was deleted", async () => {
  const roles = (await h.owner.call("access.roles.list")).roles as Array<{ id: string; name: string }>;
  const inv = await h.owner.call("members.invites.create", {
    role: roles.find((r) => r.name === "Member")!.id,
    email: "mia@firm.test",
  });
  const mia = h.person("Mia Moss", "mia", "mia@firm.test", "mia horse battery staple 9");
  await join(h, mia, decodeURIComponent(new URL(String(inv.link)).pathname.split("/").pop()!), { device: "web" });
  const made = (await h.owner.call("channels.create", {
    name: "Northwind",
    visibility: "invite",
    memberIds: [mia.personId],
    idempotencyKey: "bw-ch",
  })) as { channel: { mainThreadId: string } };
  const threadId = made.channel.mainThreadId;
  const post = async (who: { call: typeof h.owner.call }, body: string, k: string): Promise<string> =>
    ((await who.call("chat.post", { threadId, body, idempotencyKey: k })) as { message: { messageId: string } }).message
      .messageId;
  await post(h.owner, "Please call Northwind on Friday", "bw-1");
  const edited = await post(mia, "I will ring them at nine", "bw-2");
  const gone = await post(mia, "zzdeleted words", "bw-3");
  await mia.call("chat.edit", { threadId, messageId: edited, body: "I will ring them at ten" });
  await mia.call("chat.delete_message", { threadId, messageId: gone });

  for (const who of [h.owner, mia]) {
    const { text } = (await who.call("chat.transcript.brief", { threadId })) as { text: string };
    assert.match(text, /## The job\n {2}\| Person 1: Please call Northwind on Friday/, text);
    assert.match(text, /Person 2: I will ring them at ten/, text);
    assert.ok(!text.includes("at nine") && !text.includes("zzdeleted"), text);
  }
});
