// A running Vyre with a mail service that sends nothing, an agent that tries to send, and the questions that come of it. For tests of when a send asks.
import assert from "node:assert/strict";
import { setDefaultDns } from "../../modules/mail/handlers/extra/dns.ts";
import { call, connect, hostLog, newAgent, waitFor } from "../memory-live-kit.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";

export type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
export const ok = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<J> => {
  const r = await call(d, cap, { idempotencyKey: `sbi-${cap}-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
};

const DOMAIN = "acme.test";
/** A mail service that accepts whatever it is handed: nothing leaves the test. */
export const mailService = ((url: string, init?: J) => {
  const u = new URL(url);
  const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve(JSON.stringify(body)), arrayBuffer: () => Promise.resolve(new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer) });
  if (u.host !== "api.resend.com") return json({ apps: { http: {} } });
  if (u.pathname === "/emails" && init?.method === "POST") return json({ id: `re_sbi_${++n}` });
  const records = [{ record: "SPF", type: "TXT", name: DOMAIN, value: "v=spf1 include:amazonses.com ~all", status: "verified" }, { record: "DKIM", type: "TXT", name: `resend._domainkey.${DOMAIN}`, value: "p=fake", status: "verified" }];
  return json(u.pathname.startsWith("/domains") ? { id: "dom_sbi", name: DOMAIN, status: "verified", records } : { data: [] });
}) as J;

// The stand-in AI takes the mail from the person's message. A link in it is the agent's own, not one the person wrote, so it is spelled so that no reader of the message sees an address in it.
const unwritten = (mail: unknown): string => JSON.stringify(mail).replaceAll("/", "\\u002f");

export async function world(d: Daemon) {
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
  const tries = async (threadId: string, text: string, to = ["dana@fox.test"], mailboxId: string = box.id, more: Record<string, unknown> = {}): Promise<J | null> => {
    const before = await sent();
    const known = new Set((await held()).map((h) => h.id));
    // the stand-in drops a message that reaches it in the middle of a turn (a goal that just started runs one of its own), so wait for a quiet chat
    await waitFor(async () => ((await ok(d, "engine.turns.list", { threadId })).turns as J[]).some((t) => t.state === "running" || t.state === "queued") ? null : true, 40_000, () => hostLog(d));
    const mail = { mailboxId, to: to.map((address) => ({ address })), subject: "Update", text, ...more, idempotencyKey: `sbi-mail-${++n}` };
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
