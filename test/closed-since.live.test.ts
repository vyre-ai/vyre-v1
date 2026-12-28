// Mia's agent read something for her while she could open it. Then it is closed to her: from that moment the agent says nothing that rests on it, not even to her, also after the server
// was stopped and started. Opened to her again, it answers again. Something thrown away is not closed to anybody: the chat goes on.
import test from "node:test";
import assert from "node:assert/strict";
import { API_KEY, boot, connect, hostLog, makeAgent, scriptedModel, seededDir, stop, waitFor } from "./support/eco-live.ts";
import { mailArrives } from "./mail-arrives-kit.ts";
import { as, join } from "./support/people.ts";
import { NOT_ANY_MORE } from "../modules/engine/answer-audience.ts";

type Args = Record<string, unknown>;
type Any = ReturnType<typeof JSON.parse>;
type Msg = { author?: { kind?: string }; body?: string; threadSeq?: number };
/** What the agent reads, and how it is closed to Mia, opened again and thrown away. */
interface Thing { tool: string; args: Args; opens: [string, Args]; close?: () => Promise<unknown>; open?: () => Promise<unknown>; gone: Array<() => Promise<unknown>> }

test("what is closed to the person who asked is closed in the agent's answers too, and what was thrown away is not", async () => {
  const things: Record<string, Thing> = {};
  const read: Record<string, unknown> = {};
  /** What the agent then writes for Mia, in places only she reads, and what came back. */
  let note = "";
  const writes = (): Array<[string, Args]> => [["notes_create", { body: "Copied: 310k" }], ["notes_label", { noteId: note, add: ["Limit 310k"] }]];
  const wrote: Record<string, string> = {};
  const model = () => scriptedModel(async function* (input, run) {
    const [, what, n] = /(READ|AGAIN|WRITE) (\w+)/.exec(input.trigger?.body ?? "") ?? [];
    if (what === "READ") {
      const it = things[n!]!;
      yield* run("tool_search", { query: it.tool });
      read[n!] = yield* run(it.tool, it.args);
    }
    if (what === "WRITE")
      for (const [tool, args] of writes()) {
        yield* run("tool_search", { query: tool });
        wrote[tool] = JSON.stringify(yield* run(tool, args));
      }
    yield { type: "text", text: "It is 310k." };
  });
  const dir = seededDir();
  let d = await boot(dir, model());
  try {
    await connect(d);
    const agent = await makeAgent(d, "Ops");
    const mia = await join(d, as(d, d.token), "Member", "mia", "Mia");
    const did = async (who: string, cap: string, i: Args = {}): Promise<Any> => {
      const r = await as(d, who === "mia" ? mia.token : d.token)(cap, { idempotencyKey: `${cap}-${Math.random()}`, ...i });
      assert.equal(r.status, 200, `${who} ${cap} ${JSON.stringify(r.data)} ${r.status === 500 ? hostLog(d) : ""}`);
      return r.data;
    };
    // an AI account the whole company may use: Mia asks, so Olivia's own can not pay
    const keys = (await did("owner", "vault.folders.create", { name: "AI accounts", scope: "shared" })).folder.id as string;
    const team = (await did("owner", "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}D`, name: "Team AI", scope: "shared", folderId: keys })).provider;
    await did("owner", "agents.update", { agentId: agent, patch: { accountPolicy: "key", accountKey: team.handle } });
    const chats: Record<string, string> = {};
    /** Mia asks, and what the agent answers her. */
    const ask = async (n: string, words: string): Promise<string> => {
      const threadId = chats[n]!;
      const all = async (): Promise<Msg[]> => (await did("mia", "chat.messages.list", { threadId })).messages;
      const before = Math.max(0, ...(await all()).map((m) => m.threadSeq ?? 0));
      await did("mia", "chat.post", { threadId, body: `${words} ${n}`, mentions: [{ kind: "agent", id: agent }] });
      return waitFor(async () => {
        await d.hooks?.pump?.();
        return (await all()).find((m) => m.author?.kind === "agent" && (m.body ?? "") !== "" && (m.threadSeq ?? 0) > before)?.body ?? null;
      }, 30_000, () => `${n} ${words} ${JSON.stringify(read[n])} ${hostLog(d)}`.slice(0, 3000));
    };
    const share = (resource: Args, subject: Args): Promise<Any> => did("owner", "access.share", { resource, subject, level: "view" });
    const shared = async (resource: Args): Promise<Pick<Thing, "close" | "open">> => {
      const hers = { kind: "person", id: mia.id };
      await did("owner", "access.audience_set", { resource, audience: "added" });
      for (const s of [{ kind: "person", id: "usr_olivia" }, { kind: "agent", id: agent }, hers]) await share(resource, s);
      return { close: () => did("owner", "access.unshare", { resource, subject: hers }), open: () => share(resource, hers) };
    };

    await did("owner", "schema.apply", { ops: [{ op: "type.create", type: "rt_deal", def: { title: "Deal", plural: "Deals", icon: "invoice", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }] });
    const rec = (await did("owner", "records.create", { type: "rt_deal", fields: { name: "Limit is 310k" } })).record.id as string;
    const deal = { type: "rt_deal", recordId: rec };
    things["deal"] = { tool: "records_get", args: deal, opens: ["records.get", deal], ...(await shared({ type: "record", id: rec })), gone: [() => did("owner", "records.delete", deal)] };

    const p = await did("owner", "projects.create", { title: "Closet", type: "project" });
    const fo = (await did("owner", "files.folder.create", { name: "Closed", parentId: p.folderId ?? p.project?.folderId })).folder;
    const folder = (fo.id ?? fo.folderId) as string;
    const f = (await did("owner", "files.create", { folderId: folder, name: "Offer.md", content: { text: "Limit is 310k" } })).file;
    const file = (f.id ?? f.fileId) as string;
    things["file"] = { tool: "files_read", args: { fileId: file, as: "text" }, opens: ["files.read", { fileId: file, as: "text" }], ...(await shared({ type: "folder", id: folder })), gone: [() => did("owner", "files.delete", { fileId: file }), () => did("owner", "files.folder.delete", { folderId: folder })] };

    const box = (await did("owner", "mail.mailbox.create", { kind: "shared", address: "olivia@acme.test", title: "Olivia", privacy: "space" })).mailbox;
    const m = await mailArrives(d, () => did("owner", "mail.ingest", { source: "imap", mailboxId: box.id, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "sam@stranger.test", name: "Sam" }, to: [{ address: "olivia@acme.test" }], subject: "Limit is 310k", text: "Limit is 310k", receivedAt: Date.now() }));
    const mail = { messageId: m.messageId ?? m.message?.id };
    const privacy = (v: string) => () => did("owner", "mail.mailbox.set_privacy", { mailboxId: box.id, privacy: v });
    things["mail"] = { tool: "mail_message_get", args: mail, opens: ["mail.message.get", mail], close: privacy("private"), open: privacy("space"), gone: [() => did("owner", "mail.message.erase", mail)] };

    const start = async (): Promise<string> => (await did("mia", "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
    const old = await start();
    await did("mia", "chat.post", { threadId: old, body: "walkaway is 310k" });
    things["chat"] = {
      tool: "chat_search", args: { q: "walkaway" }, opens: ["chat.messages.list", { threadId: old }],
      gone: [() => did("mia", "threads.delete", { threadId: old }), () => did("mia", "threads.restore", { threadId: old }), () => did("mia", "threads.delete", { threadId: old }), () => did("owner", "chat.transcript.purge", { before: Date.now() + 1000, skipThreadIds: Object.values(chats) })],
    };
    for (const n of Object.keys(things)) chats[n] = await start();
    for (let i = 0; i < 10; i++) await d.hooks?.pump?.();

    const sees = async (n: string): Promise<boolean> => (await as(d, mia.token)(...things[n]!.opens)).status === 200;
    const said: string[] = [];
    const want: string[] = [];
    const step = async (n: string, when: string, words: string, open: boolean): Promise<void> => {
      want.push(`${n}, ${when}: ${open ? "It is 310k." : NOT_ANY_MORE}`);
      said.push(`${n}, ${when}: ${await ask(n, words).catch((e: Error) => e.message)}`);
    };
    note = (await did("mia", "notes.create", { body: "Call Sam" })).note.noteId;
    const hers = async (): Promise<string> => JSON.stringify([await did("mia", "notes.list"), await did("mia", "notes.get", { noteId: note })]);
    /** The agent writes to her own notes: saved while she may open what it read, and not a word of it after. */
    const writesFor = async (n: string, when: string, open: boolean): Promise<void> => {
      const before = await hers();
      for (const tool of Object.keys(wrote)) delete wrote[tool];
      await step(n, `${when}, writing`, "WRITE", open);
      assert.deepEqual(Object.keys(wrote).sort(), ["notes_create", "notes_label"], `${n} ${when}`);
      if (open) assert.match(await hers(), /310k/, `${n} ${when}: ${JSON.stringify(wrote)}`);
      else assert.equal(await hers(), before, `${n} ${when}: nothing reached her notes ${JSON.stringify(wrote)}`);
    };
    const closable = Object.keys(things).filter((n) => things[n]!.close);
    for (const n of Object.keys(things)) {
      assert.equal(await sees(n), true, `Mia opens the ${n}`);
      await step(n, "read", "READ", true);
      assert.match(JSON.stringify(read[n]), /310k/, `the agent read the ${n}: ${said.join(" | ")}`);
      await step(n, "still open", "AGAIN", true);
    }
    for (const n of closable) {
      await things[n]!.close!();
      assert.equal(await sees(n), false, `the ${n} is closed to Mia`);
      await step(n, "closed", "AGAIN", false);
      await writesFor(n, "closed", false);
    }
    await stop(d);
    d = await boot(dir, model());
    for (const n of closable) {
      await step(n, "closed, after a restart", "AGAIN", false);
      await writesFor(n, "closed, after a restart", false);
    }
    for (const n of closable) {
      await things[n]!.open!();
      await step(n, "open again", "AGAIN", true);
      await writesFor(n, "open again", true);
    }
    for (const n of Object.keys(things))
      for (const [i, go] of things[n]!.gone.entries()) {
        await go();
        for (let k = 0; k < 5; k++) await d.hooks?.pump?.();
        await step(n, `thrown away, step ${i + 1}`, "AGAIN", true);
      }
    assert.deepEqual(said, want);
  } finally {
    await stop(d);
  }
});
