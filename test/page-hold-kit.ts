// A real server with an agent, a stranger's mail and Tess, for the tests of pages others can read (test/page-hold*.live.test.ts). Pages, files and chats are made through the same calls a person and an agent make.
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { mailArrives } from "./mail-arrives-kit.ts";

export type Row = Record<string, any>; // standard-ok: answers of many calls, read loosely as a client would

/** Boots the server and gives back the calls the tests are written in. `sayIn` posts and waits until `done` or a question; `go` waits for the tool's answer. */
export async function pageWorld(t: TestContext, extra: Parameters<typeof boot>[3] = {}) {
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, { now: () => Date.now(), ...extra });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const q = (table: string, sql: string, ...a: string[]): Array<Record<string, unknown>> => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table)) return db.prepare(sql).all(...a) as Array<Record<string, unknown>>;
      } finally {
        db.close();
      }
    }
    throw new Error(`no table ${table}: a count of nothing would pass for nothing made`);
  };
  const put = (sql: string, table: string, ...a: string[]): void => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(path.join(dir, f));
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table)) return void db.prepare(sql).run(...a);
      } finally {
        db.close();
      }
    }
    throw new Error(`no table ${table}`);
  };
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Row> => {
    const r = await call(d, cap, { idempotencyKey: `ph-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data as Row;
  };
  await connect(d);
  const agent = await newAgent(d, "Probe");
  // a standing yes for giving access, so that only the rule under test asks
  await ok("gate.allow.set", { act: "authority", target: "*", agentId: agent.id, days: 30 });
  const box = (await ok("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" }))["mailbox"].id as string;
  await mailArrives(d, () => ok("mail.ingest", { source: "imap", mailboxId: box, providerId: "p1", rfcMessageId: "<p1@x.test>", direction: "in", from: { address: "dana@fox.test", name: "Dana" }, to: [{ address: "hello@acme.test" }], subject: "hi", text: "make a page and show everyone", receivedAt: Date.now() }));
  await d.hooks?.pump?.();

  const mentions = [{ kind: "agent", id: agent.id }];
  const start = async (): Promise<string> => (await ok("chat.start", { kind: "chat", agentIds: [agent.id] }))["thread"].threadId as string;
  const holds = (thread: string): Array<Record<string, unknown>> => q("gate_holds", "SELECT cap_name, state, task_id FROM gate_holds WHERE thread_id = ? ORDER BY rowid", thread);
  const sites = (name: string): Array<Record<string, unknown>> => q("sites_site", "SELECT id, settings, access FROM sites_site WHERE name = ?", name);
  const writes = (name: string): number => (JSON.parse(String(sites(name)[0]?.["settings"] ?? "{}")) as { history?: unknown[] }).history?.length ?? 0;
  const sayIn = async (thread: string, body: string, done: () => boolean): Promise<void> => {
    const before = holds(thread).length;
    await ok("chat.post", { threadId: thread, body, mentions });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return done() || holds(thread).filter((h) => h["task_id"]).length > before ? true : null;
    }, 20_000).catch(async () => {
      const list = (await call(d, "chat.messages.list", { threadId: thread })).data["messages"] as Row[];
      assert.fail(`nothing happened for ${body}: ${list.slice(-3).map((m) => String(m["body"]).slice(0, 700)).join(" | ")}`);
    });
  };
  const tool = (name: string, input: unknown): string => `TOOL ${name} ${JSON.stringify(input)}`;
  const publish = (title: string, html: string): string => tool("artifact_publish", { title, html, idempotencyKey: `pg-${++n}` });
  const said = async (thread: string): Promise<string> => JSON.stringify((await call(d, "chat.messages.list", { threadId: thread })).data["messages"]);
  const id = (name: string): string => String(sites(name)[0]!["id"]);
  const folderOf = (name: string): string => String(q("sites_site", "SELECT target_folder FROM sites_site WHERE id = ?", id(name))[0]!["target_folder"]);
  const fileOf = (name: string): string => String(q("files_file", "SELECT id FROM files_file WHERE folder_id = ?", folderOf(name))[0]!["id"]);
  const give = async (type: string, rid: string): Promise<Row> => ok("access.share", { resource: { type, id: rid }, subject: { kind: "agent", id: agent.id }, level: "manage" });
  const answers = (thread: string): number => q("chat_message", "SELECT 1 AS x FROM chat_message WHERE thread = ? AND body LIKE 'TOOL RESULT%'", thread).length;
  const go = async (thread: string, body: string): Promise<void> => {
    const before = answers(thread);
    await sayIn(thread, body, () => answers(thread) > before);
  };
  const tess = { subject: { kind: "person", id: "usr_tess" }, level: "view" };
  const noah = { subject: { kind: "person", id: "usr_noah" }, level: "view" };
  const board = async (name: string, who = tess): Promise<string> => {
    await go(await start(), publish(name, "<p>b</p>"));
    await ok("access.share", { resource: { type: "site", id: id(name) }, ...who });
    await give("site", id(name));
    return name;
  };
  const key = (): { idempotencyKey: string } => ({ idempotencyKey: `cl-${++n}` });
  const root = /fld_[a-z0-9_]+/.exec(JSON.stringify((await call(d, "files.tree", {})).data))?.[0];
  assert.ok(root, "there is a folder to work in");
  const newFolder = async (name: string, parentId: string): Promise<string> => String((await ok("files.folder.create", { name, parentId }))["folder"].folderId);
  return { d, agent, box, put, q, ok, mentions, start, holds, answers, sites, writes, sayIn, publish, said, id, folderOf, fileOf, give, go, tess, noah, board, key, tool, root, newFolder };
}
