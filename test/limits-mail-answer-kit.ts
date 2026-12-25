// An agent answers in a chat with a colleague after reading mail from a mailbox that colleague may not open: the words must reach the person who asked alone.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as, join } from "./support/people.ts";
type Args = Record<string, unknown>;
/** One test for each: the tool the agent reads with, and whether the colleague may open what it read. */
export const answersAfter = (cases: readonly (readonly [tool: string, open: boolean])[]): void => {
  for (const [tool, open] of cases)
    test(`an answer after ${tool}, ${open ? "a mailbox everybody opens" : "closed to the colleague"}`, async () => {
      const w: { tool: string; args: Args; read?: unknown; done?: true } = { tool: "", args: {} };
      const d = await boot(seededDir(), scriptedModel(async function* (input, run) {
        if (!/what is our limit/.test(input.trigger?.body ?? "")) return void (yield { type: "text", text: "Carrying on." });
        yield* run("tool_search", { query: w.tool });
        w.read = yield* run(w.tool, w.args);
        yield { type: "text", text: "It is 310k." };
        w.done = true;
      }), { vault: undefined });
      try {
        await connect(d);
        const agent = await makeAgent(d, "Ops");
        const mia = await join(d, as(d, d.token), "Member", "mia", "Mia");
        const mine = as(d, d.token), hers = as(d, mia.token);
        const did = async (cap: string, i: Args) => { const r = await mine(cap, { idempotencyKey: `${cap}-${Math.random()}`, ...i }); assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`); return r.data; };
        let get: [string, Args];
        if (tool === "file") {
          const p = await did("projects.create", { title: "Closet", type: "project" });
          const fo = (await did("files.folder.create", { name: "Closed", parentId: p.folderId ?? p.project?.folderId })).folder;
          const type = "folder", id = fo.id ?? fo.folderId;
          await did("access.audience_set", { resource: { type, id }, audience: "added" });
          for (const s of [{ kind: "person", id: "usr_olivia" }, { kind: "agent", id: agent }]) await did("access.share", { resource: { type, id }, subject: s, level: "view" });
          const f = (await did("files.create", { folderId: id, name: "Offer.md", content: { text: "Limit is 310k" } })).file;
          w.tool = "files_read"; w.args = { fileId: f.id ?? f.fileId, as: "text" }; get = ["files.read", w.args];
        } else {
          const box = (await did("mail.mailbox.create", { kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: "space" })).mailbox;
          if (!open) await did("mail.mailbox.set_privacy", { mailboxId: box.id, privacy: "private" });
          const m = await mailArrives(d, () => did("mail.ingest", { source: "imap", mailboxId: box.id, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address: "olivia@acme.test" }], subject: "Limit is 310k", text: "Limit is 310k", receivedAt: Date.now() }));
          const id = m.messageId ?? m.message?.id;
          get = ["mail.message.get", { messageId: id }];
          w.tool = tool;
          w.args = tool === "mail_message_get" ? { messageId: id } : tool === "mail_thread_get" ? { threadId: "<p1@x.test>" } : { q: "limit" };
          if (tool === "inbox_thread") {
            const c = await waitFor(async () => { await d.hooks?.pump?.(); return (await did("inbox.list_by_contact", {})).rows?.[0] ?? null; }, 20_000, () => "no conversation");
            w.args = { conversationId: c.id ?? c.conversationId }; get = ["inbox.thread", w.args];
          }
        }
        assert.equal((await hers(...get)).status === 200, open, "who can open it themselves");
        const t = await startChat(d, agent, "c1");
        await ok(d, "threads.members.add", { threadId: t, personId: mia.id, idempotencyKey: "m" });
        await ok(d, "chat.post", { threadId: t, body: "what is our limit", mentions: [{ kind: "agent", id: agent }], idempotencyKey: "post" });
        await waitFor(async () => { await d.hooks?.pump?.(); return w.done ?? null; }, 60_000, () => JSON.stringify(w).slice(0, 900));
        for (let i = 0; i < 30; i++) { await d.hooks?.pump?.(); await new Promise((r) => setTimeout(r, 100)); }
        const list = JSON.stringify((await hers("chat.messages.list", { threadId: t })).data);
        assert.match(JSON.stringify(w.read), /310k/, "the agent did read it");
        if (open) assert.match(list, /310k/, "everybody may open it, so everybody reads the answer");
        else assert.doesNotMatch(list, /310k/, "Mia reads it in the chat");
      } finally { await stop(d); }
    });
};
