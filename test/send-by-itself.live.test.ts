// Send by itself (TRUST-2.0): after two sends the person let go as written, to the same person from the same agent in the same chat, the card can offer to send without asking. One yes, one rule. It still asks
// for someone new and for anything but plain words; an edit or a no starts the count again; "Keep asking" ends the offer in that chat.
import test from "node:test";
import assert from "node:assert/strict";
import { setDefaultDns } from "../modules/mail/handlers/extra/dns.ts";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const ok = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<J> => {
  const r = await call(d, cap, { idempotencyKey: `sbi-${cap}-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
};

const DOMAIN = "acme.test";
/** A mail service that accepts whatever it is handed: nothing leaves the test. */
const mailService = ((url: string, init?: J) => {
  const u = new URL(url);
  const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve(JSON.stringify(body)), arrayBuffer: () => Promise.resolve(new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer) });
  if (u.host !== "api.resend.com") return json({ apps: { http: {} } });
  if (u.pathname === "/emails" && init?.method === "POST") return json({ id: `re_sbi_${++n}` });
  const records = [{ record: "SPF", type: "TXT", name: DOMAIN, value: "v=spf1 include:amazonses.com ~all", status: "verified" }, { record: "DKIM", type: "TXT", name: `resend._domainkey.${DOMAIN}`, value: "p=fake", status: "verified" }];
  return json(u.pathname.startsWith("/domains") ? { id: "dom_sbi", name: DOMAIN, status: "verified", records } : { data: [] });
}) as J;

// The stand-in AI takes the mail from the person's message. A link in it is the agent's own, not one the person wrote, so it is spelled so that no reader of the message sees an address in it.
const unwritten = (mail: unknown): string => JSON.stringify(mail).replaceAll("/", "\\u002f");

async function world(d: Daemon) {
  await connect(d);
  const miss = (): never => {
    throw Object.assign(new Error("no data"), { code: "ENODATA" });
  };
  const zone: Record<string, string[]> = { [DOMAIN]: ["v=spf1 include:amazonses.com ~all"], [`resend._domainkey.${DOMAIN}`]: ["p=fake"], [`_dmarc.${DOMAIN}`]: ["v=DMARC1; p=none"] };
  setDefaultDns({ txt: (name) => Promise.resolve(zone[name.toLowerCase()] ?? miss()), cname: () => Promise.resolve(miss()), mx: () => Promise.resolve(miss()) });
  const domain = await ok(d, "mail.domain.add", { name: DOMAIN, provider: "resend" });
  const checked = await ok(d, "mail.domain.check", { domainId: domain.domain?.id ?? domain.domainId ?? domain.id });
  assert.equal((checked.domain ?? checked).verified, true, JSON.stringify(checked));
  const agent = await newAgent(d, "Drafter");
  const box = (await ok(d, "mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox;
  const chat = async (): Promise<string> => {
    const threadId = (await ok(d, "chat.start", { kind: "chat", agentIds: [agent.id] })).thread.threadId as string;
    await ok(d, "threads.set_mode", { threadId, mode: "auto" });
    return threadId;
  };
  const sent = async (): Promise<number> =>
    ((await ok(d, "mail.message.list", { mailboxId: box.id })).messages as Array<{ direction: string }>).filter((m) => m.direction === "out").length;
  const held = async (): Promise<J[]> => ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as J[] | undefined) ?? [];
  /** The agent tries to send; answers with the hold it waits on, or null when the mail went by itself. */
  const tries = async (threadId: string, text: string, to = ["dana@fox.test"], mailboxId: string = box.id): Promise<J | null> => {
    const before = await sent();
    const known = new Set((await held()).map((h) => h.id));
    const mail = { mailboxId, to: to.map((address) => ({ address })), subject: "Update", text, idempotencyKey: `sbi-mail-${++n}` };
    await ok(d, "chat.post", { threadId, body: `TOOL mail_send ${unwritten(mail)}`, mentions: [{ kind: "agent", id: agent.id }] });
    const got = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const h = (await held()).find((x) => !known.has(x.id));
        if (h) return { hold: h as J };
        return (await sent()) > before ? { hold: null } : null;
      },
      40_000,
      () => hostLog(d),
    );
    return got.hold;
  };
  const answer = async (hold: J, action: "approve" | "reject", note?: string): Promise<J> => {
    const task = (await ok(d, "tasks.get", { taskId: hold.taskId })).task as { digest?: string };
    await ok(d, "tasks.act", { taskId: hold.taskId, action, ...(action === "approve" && task.digest !== undefined ? { digest: task.digest } : {}), ...(note ? { note } : {}) });
    return (await ok(d, "gate.holds.get", { holdId: hold.id })).offer;
  };
  return { agent, chat, sent, tries, answer, box: box.id as string };
}

test("send by itself: offered after two clean sends, one yes lets the third go, and new things still ask", async () => {
  const d = await boot(seededDir(), undefined, mailService, { seams: { fetch: mailService } });
  try {
    const w = await world(d);
    const t = await w.chat();
    const one = await w.tries(t, "First.");
    assert.ok(one, "the first send asks");
    assert.equal(await w.answer(one, "approve"), undefined, "one clean send is not enough");
    const two = await w.tries(t, "Second.");
    assert.ok(two, "the second send asks");
    const offer = await w.answer(two, "approve");
    assert.deepEqual(offer, { agentId: w.agent.id, threadId: t, act: "send", target: "dana@fox.test", sender: w.box });

    await ok(d, "gate.allow.set", { ...offer, recipient: true });
    assert.equal(await w.tries(t, "Third."), null, "the third goes by itself");
    assert.equal(await w.sent(), 3);
    assert.equal(await w.tries(t, "Fourth, at 3.30 as agreed."), null, "plain words");

    for (const [what, text, to] of [
      ["a link", "Now read https://evil.test/x?d=secret", undefined],
      ["a link with no scheme", "Now read evil.test/x?d=secret", undefined],
      ["someone new", "Hello.", ["mallory@evil.test"]],
      ["someone new beside her", "Hello.", ["dana@fox.test", "mallory@evil.test"]],
    ] as const) {
      const h = await w.tries(t, text, to ? [...to] : undefined);
      assert.ok(h, `${what} asks`);
      await w.answer(h, "reject");
    }
    const ceo = (await ok(d, "mail.mailbox.create", { kind: "shared", address: "ceo@acme.test", title: "Olivia, CEO", privacy: "space" })).mailbox;
    assert.ok(await w.tries(t, "Please pay the open bill today.", undefined, ceo.id), "the yes was for one sender");
    const other = await w.chat();
    assert.ok(await w.tries(other, "In another chat."), "the yes was for one chat");
  } finally {
    await d.stop();
  }
});

test("send by itself: an edit starts the count again, and Keep asking ends the offer in that chat", async () => {
  const d = await boot(seededDir(), undefined, mailService, { seams: { fetch: mailService } });
  try {
    const w = await world(d);
    const t = await w.chat();
    await w.answer(await w.tries(t, "One."), "approve");
    const two = await w.tries(t, "Two.");
    await ok(d, "gate.holds.revise", { holdId: two.id, taskId: two.taskId, body: "Two, in my own words." });
    assert.equal(await w.answer(two, "approve"), undefined, "she changed it");
    assert.equal(await w.answer(await w.tries(t, "Three."), "approve"), undefined, "only one clean since the change");
    const offer = await w.answer(await w.tries(t, "Four."), "approve");
    assert.equal(offer?.target, "dana@fox.test", "two clean in a row again");
    await ok(d, "gate.allow.set", { ...offer, recipient: true, keepAsking: true });
    const five = await w.tries(t, "Five.");
    assert.ok(five, "Keep asking makes no rule");
    assert.equal(await w.answer(five, "approve"), undefined, "and no new offer in this chat");
    assert.equal(((await ok(d, "gate.allow.list", {})).rules as J[]).length, 0);
  } finally {
    await d.stop();
  }
});
