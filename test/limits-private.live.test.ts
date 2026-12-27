// A key request made after the agent read a private file, record or mail: its reason must not reach somebody who came into the chat later and may not open it. (While that person is in the chat the agent
// is not given the thing at all.)
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as, join } from "./support/people.ts";
type Args = Record<string, unknown>;
process.env["VYRE_CONNECT_CARD"] = "1"; // the connect card is off by default (lib/connect-switch.ts)
for (const kind of ["file", "record", "mail"] as const)
  test(`${kind}, then a key request or a connect card`, async () => {
    const w: { tool: string; args: Args; said: { read?: unknown; ask?: { ok?: unknown } } } = { tool: "", args: {}, said: {} };
    const model = scriptedModel(async function* (input, run) {
      const asked = input.trigger?.body ?? "";
      if (/look at the offer/.test(asked)) {
        yield* run("tool_search", { query: w.tool });
        w.said.read = yield* run(w.tool, w.args);
        return void (yield { type: "text", text: "I read it." });
      }
      if (!/set up fathom/.test(asked)) return void (yield { type: "text", text: "Carrying on." });
      const way = /by connect/.test(asked) ? "connect" : "vault_request";
      yield* run("tool_search", { query: way === "connect" ? "vault connect service" : "vault request key" });
      w.said.ask = way === "connect"
        ? yield* run("vault_connect", { service: "Fathom", reason: "Walk away at 310k with Otter.", idempotencyKey: `ask-${way}` })
        : yield* run("vault_request", { name: "Fathom", fields: ["api_key"], reason: "Walk away at 310k with Otter.", idempotencyKey: `ask-${way}` });
      yield { type: "text", text: "Asked." };
    });
    const d = await boot(seededDir(), model, { vault: undefined });
    try {
      await connect(d);
      const agent = await makeAgent(d, "Ops");
      const mia = await join(d, as(d, d.token), "Member", "mia", "Mia");
      const ana = await join(d, as(d, d.token), "Admin", "ana", "Ana");
      const mine = as(d, d.token), hers = as(d, mia.token), adm = as(d, ana.token);
      const did = async (cap: string, i: Args) => { const r = await mine(cap, { idempotencyKey: `${cap}-${Math.random()}`, ...i }); assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`); return r.data; };
      const only = async (type: string, id: string) => { await did("access.audience_set", { resource: { type, id }, audience: "added" }); for (const s of [{ kind: "person", id: "usr_olivia" }, { kind: "agent", id: agent }]) await did("access.share", { resource: { type, id }, subject: s, level: "view" }); };
      let get: [string, Args];
      if (kind === "file") {
        const p = await did("projects.create", { title: "Closet", type: "project" });
        const fo = (await did("files.folder.create", { name: "Closed", parentId: p.folderId ?? p.project?.folderId })).folder; const folderId = fo.id ?? fo.folderId; await only("folder", folderId);
        const f = (await did("files.create", { folderId, name: "Offer.md", content: { text: "Limit is 310k" } })).file;
        const id = f.id ?? f.fileId;
        w.tool = "files_read"; w.args = { fileId: id, as: "text" }; get = ["files.read", { fileId: id }];
      } else if (kind === "record") {
        await did("schema.apply", { ops: [{ op: "type.create", type: "rt_deal", def: { title: "Deal", plural: "Deals", icon: "invoice", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }] });
        const id = (await did("records.create", { type: "rt_deal", fields: { name: "Limit is 310k" } })).record.id; await only("record", id);
        w.tool = "records_get"; w.args = { type: "rt_deal", recordId: id }; get = ["records.get", w.args];
      } else {
        const box = await did("mail.mailbox.create", { kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: "space" });
        await did("mail.mailbox.set_privacy", { mailboxId: box.mailbox.id, privacy: "private" });
        const m = await mailArrives(d, () => did("mail.ingest", { source: "imap", mailboxId: box.mailbox.id, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address: "olivia@acme.test" }], subject: "Limit is 310k", text: "Limit is 310k", receivedAt: Date.now() }));
        w.tool = "mail_message_get"; w.args = { messageId: m.messageId ?? m.message?.id }; get = ["mail.message.get", w.args];
      }
      assert.notEqual((await hers(...get)).status, 200, "Mia can not open it");
      // one server for both ways: starting one takes longer than everything else here
      for (const way of ["vault_request", "connect"] as const) {
        w.said = {};
        const t = await startChat(d, agent, way);
        await ok(d, "chat.post", { threadId: t, body: "look at the offer", mentions: [{ kind: "agent", id: agent }], idempotencyKey: `${way}-look` });
        await waitFor(async () => { await d.hooks?.pump?.(); return JSON.stringify((await mine("chat.messages.list", { threadId: t })).data).includes("I read it.") ? true : null; }, 40_000, () => JSON.stringify(w.said).slice(0, 900));
        assert.match(JSON.stringify(w.said.read), /310k/, "the agent did read it");
        await ok(d, "threads.members.add", { threadId: t, personId: mia.id, idempotencyKey: `${way}-m` });
        await ok(d, "chat.post", { threadId: t, body: way === "connect" ? "set up fathom by connect" : "set up fathom", mentions: [{ kind: "agent", id: agent }], idempotencyKey: `${way}-post` });
        await waitFor(async () => { await d.hooks?.pump?.(); return w.said.ask ?? null; }, 40_000, () => JSON.stringify(w.said).slice(0, 900));
        for (let i = 0; i < 20; i++) { await d.hooks?.pump?.(); await new Promise((r) => setTimeout(r, 100)); }
        // refused with words the agent can act on, or made without the private words: never made with them
        if (w.said.ask?.ok !== true) assert.match(JSON.stringify(w.said.ask), /not open to everyone/, "refused for that reason and no other");
        for (const [name, who] of [["mia", hers], ["ana", adm]] as const)
          for (const [cap, i] of [["chat.messages.list", { threadId: t }], ["vault.requests.list", {}], ["tasks.list", { scope: "all", limit: 500 }], ["tasks.needs_you", {}]] as const) {
            const r = await who(cap, i);
            assert.equal(/310k|Otter/.test(JSON.stringify(r.data)), false, `${name} reads it in ${cap} after ${way}`);
          }
      }
    } finally { await stop(d); }
  });
