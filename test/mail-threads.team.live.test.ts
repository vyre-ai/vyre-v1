// A real server, a chat that Mia reads too: the list of email threads does not say that a word is in a mail Mia may not open, also when it is asked for one at a time. Open threads are still found, and the same ones however many are asked for; so are the customers.
import test from "node:test";
import assert from "node:assert/strict";
import { mailArrives } from "./mail-arrives-kit.ts";
import { bootReach } from "./support/reach-kit.ts";

test("in a chat others read, a search of email threads tells nothing of closed mail", { timeout: 300_000 }, async () => {
  process.env["REACH_WAIT"] ??= "60000"; // a busy machine answers late, and a late answer is not a refusal
  const r = await bootReach();
  try {
    const O = "owner";
    const bot = (await r.must(O, "agents.create", { name: "Botty", role: "You help.", sharing: "everyone" })).agent.agentId as string;
    const box = async (address: string, closed: boolean): Promise<string> => {
      const id = (await r.must(O, "mail.mailbox.create", { kind: "shared", address, title: address, privacy: "space" })).mailbox.id as string;
      if (closed) await r.must(O, "mail.mailbox.set_privacy", { mailboxId: id, privacy: "private" });
      return id;
    };
    const [shut, open] = [await box("shut@acme.test", true), await box("open@acme.test", false)];
    let n = 0;
    const started = Date.now() - 500_000;
    const mailIn = async (mailboxId: string, from: string, subject: string, text: string, to?: string): Promise<string> => {
      const id = `<p${++n}@x.test>`;
      await mailArrives(r.d, () => r.must(O, "mail.ingest", { source: "imap", mailboxId, providerId: `p${n}`, rfcMessageId: id, direction: "in", from: { address: from }, to: [{ address: "team@acme.test" }], subject, text, receivedAt: started + n * 1000, ...(to ? { headers: { inReplyTo: to, references: to } } : {}) }));
      return id;
    };
    // each of them wrote an open mail too, so the conversation itself is open to everybody in the chat
    for (const from of ["a@both.test", "b@both.test", "c@both.test"]) {
      await mailIn(open, from, "plain", "plain words");
      await mailIn(shut, from, "ZEBRA subject", "ZEBRA words");
    }
    await mailIn(open, "d@open.test", "YESWORD subject", "YESWORD words");
    // a thread that starts with a closed mail and has an open answer: its subject is of the closed one
    await mailIn(open, "e@reply.test", "Re: ZEBRA start", "an open answer", await mailIn(shut, "e@reply.test", "ZEBRA start", "closed start"));
    // a word in an open mail, and in newer closed ones
    await mailIn(open, "pair1@open.test", "PAIRWORD open", "plain words");
    for (const from of ["pair1@open.test", "pair2@shut.test"]) await mailIn(shut, from, "PAIRWORD shut", "plain words");
    const alone = (await r.must(O, "chat.start", { kind: "chat", agentIds: [bot] })).thread.threadId as string;
    const shared = (await r.must(O, "channels.create", { name: "room", visibility: "invite", memberIds: ["usr_mia"], agentIds: [bot] })).channel.mainThreadId as string;
    const steps = {
      right: { query: "ZEBRA" }, wrong: { query: "QQQQQ" },
      rightOne: { query: "ZEBRA", limit: 1 }, wrongOne: { query: "QQQQQ", limit: 1 },
      rightNext: { query: "ZEBRA", limit: 1, cursor: "1" }, wrongNext: { query: "QQQQQ", limit: 1, cursor: "1" },
      open: { query: "YESWORD" }, all: {},
      pair: { query: "PAIRWORD" }, pairOne: { query: "PAIRWORD", limit: 1 }, pairTwo: { query: "PAIRWORD", limit: 2 },
    };
    const ask = async (thread: string, tool = "inbox_list_by_thread") => {
      const got = await r.chain(O, Object.entries(steps).map(([k, input]) => ({ k, tool, input: () => input })), undefined, bot, thread);
      return (k: keyof typeof steps): string => (got[k]?.text ?? "no answer").replace(/trc_[a-z0-9]+|"traceId":"[^"]*"/g, "").replace(/ZEBRA|QQQQQ/g, "GUESS");
    };
    const own = await ask(alone);
    assert.match(own("right"), /a@both.test/, "alone: " + own("right"));
    assert.match(own("right"), /e@reply.test/, "alone, the thread with an open answer: " + own("right"));
    const here = await ask(shared);
    assert.match(here("wrongOne"), /"total":\s*0/, "nothing found says so: " + here("wrongOne"));
    assert.equal(here("right"), here("wrong"));
    assert.equal(here("rightOne"), here("wrongOne"), "one at a time");
    assert.equal(here("rightNext"), here("wrongNext"), "page two");
    for (const k of ["pair", "pairOne", "pairTwo"] as const) {
      assert.match(here(k), /PAIRWORD open/, `${k}: ` + here(k));
      assert.match(here(k), /"total":\s*1\b/, `${k}: ` + here(k));
      assert.equal(here(k), here("pair"), "however many are asked for");
    }
    Object.assign(steps, { pair: { query: "pair" }, pairOne: { query: "pair", limit: 1 }, pairTwo: { query: "pair", limit: 2 } });
    const customers = await ask(shared, "inbox_list_by_contact");
    for (const k of ["pair", "pairOne", "pairTwo"] as const) {
      assert.match(customers(k), /pair1@open.test/, `customers, ${k}: ` + customers(k));
      assert.doesNotMatch(customers(k), /pair2|PAIRWORD/, `customers, ${k}: ` + customers(k));
      assert.equal(customers(k), customers("pair"), "customers, however many are asked for");
    }
    assert.match(here("open"), /d@open.test/, "an open thread is still found: " + here("open"));
    assert.doesNotMatch(here("all"), /e@reply.test|GUESS/, "the whole list: " + here("all"));
  } finally {
    await r.stop();
  }
});
