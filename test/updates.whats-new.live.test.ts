// "What is new" is for everyone: a plain member reads the release notes, and so does an agent answering that member. updates.status stays the server operator's.
// Real server-role daemon. Found on a real Space: an agent looked for what is new, could only reach updates.status, and was refused.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, join } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

let h: Hour;
before(async () => {
  h = await bootHour("whatsnew");
});
after(async () => {
  await h?.stop();
});

test("a member and the member's agent both read what is new", async () => {
  const roles = (await h.owner.call("access.roles.list")).roles as Array<{ id: string; name: string }>;
  const inv = await h.owner.call("members.invites.create", {
    role: roles.find((r) => r.name === "Member")!.id,
    email: "nadia@firm.test",
  });
  const n = h.person("Nadia Reed", "nadia", "nadia@firm.test", "nadia horse battery staple 9");
  await join(h, n, decodeURIComponent(new URL(String(inv.link)).pathname.split("/").pop()!), { device: "web" });

  const own = (await n.call("updates.whats_new")) as { lines: string[] };
  assert.ok(own.lines.length > 0, "the member reads the notes");
  const status = await n.attempt("updates.status", {});
  assert.equal(status.ok, false, "the server's update state is still not a member's");

  const chat = ((await n.call("chat.start", { kind: "chat", agentIds: [h.agentId] })) as { thread: { threadId: string } }).thread.threadId;
  await n.call("chat.post", { threadId: chat, body: "WHATSNEW please", idempotencyKey: "wn-1" });
  let said = "";
  for (let i = 0; i < 60 && !said; i++) {
    for (let k = 0; k < 3; k++) await h.d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 500));
    const list = (await n.call("chat.messages.list", { threadId: chat })) as { messages: Array<{ body?: string }> };
    said = list.messages.map((m) => m.body ?? "").find((b) => b.startsWith("NEWS ")) ?? "";
  }
  assert.ok(said.includes('"lines"'), `the agent read the notes: ${said || "no answer"}`);
});
