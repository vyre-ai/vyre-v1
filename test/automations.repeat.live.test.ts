// Real server, automations that put a file behind a page others can read. Their steps run in the person's name, so the door asks who wrote them and who started the Run (host/src/daemon/page-files-guard.ts).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";

type Row = Record<string, any>; // standard-ok: answers of many calls, read loosely as a client would

test("an agent that repeats a person's run does not change a shared page; the person who repeats it does", { timeout: 200_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const q = (table: string, sql: string, ...a: string[]): Row[] => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table)) return db.prepare(sql).all(...a) as Row[];
      } finally {
        db.close();
      }
    }
    return [];
  };
  let n = 0;
  const key = (): { idempotencyKey: string } => ({ idempotencyKey: `pa-${++n}` });
  const ok = async (cap: string, input: Row): Promise<Row> => {
    const r = await call(d, cap, /retry|replay|files.delete|files.restore/.test(cap) ? input : { ...key(), ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data as Row;
  };
  await connect(d);
  const agent = await newAgent(d, "Probe");
  const said = async (thread: string): Promise<string> => JSON.stringify((await call(d, "chat.messages.list", { threadId: thread })).data["messages"]);
  /** the agent, in a chat of its own, uses one tool */
  const byAgent = async (tool: string, input: Row, done: () => boolean): Promise<void> => {
    const thread = (await ok("chat.start", { kind: "chat", agentIds: [agent.id] }))["thread"].threadId as string;
    await ok("chat.post", { threadId: thread, body: `TOOL ${tool} ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agent.id }] });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return done() ? true : null;
    }, 20_000).catch(async () => assert.fail(`${tool}: ${(await said(thread)).slice(-900)}`));
  };

  const root = /fld_[a-z0-9_]+/.exec(JSON.stringify((await call(d, "files.tree", {})).data))?.[0];
  const folder = async (name: string, shared: boolean): Promise<string> => {
    const id = String((await ok("files.folder.create", { name, parentId: root }))["folder"].folderId);
    await ok("sites.artifact_publish", { title: name, folderId: id });
    const site = String(q("sites_site", "SELECT id FROM sites_site WHERE name = ?", name)[0]!["id"]);
    if (shared) await ok("access.share", { resource: { type: "site", id: site }, subject: { kind: "person", id: "usr_tess" }, level: "view" });
    return id;
  };
  const home = String((await ok("files.folder.create", { name: "Home", parentId: root }))["folder"].folderId);
  await ok("files.create", { folderId: home, name: "offer.html", content: { text: "<p>offer</p>" }, mime: "text/html" });
  const offer = String(q("files_file", "SELECT id FROM files_file WHERE folder_id = ?", home)[0]!["id"]);
  const page = await folder("Trip", true);

  const found = (name: string): string => String(q("automations_defs", "SELECT id FROM automations_defs WHERE name = ?", name)[0]?.["id"] ?? "");
  const write = async (who: "person" | "agent", name: string, nodes: Row[]): Promise<string> => {
    const input = { name, definition: { triggers: [{ key: "manual" }], nodes } };
    if (who === "agent") await byAgent("automations_create", input, () => found(name) !== "");
    else await ok("automations.create", input);
    return found(name);
  };
  const runs = (id: string): string[] => q("automations_runs", "SELECT run_id FROM automations_runs WHERE automation_id = ?", id).map((r) => String(r["run_id"]));

  /** a person wrote it and ran it once; what it copies is new by the time somebody repeats that run */
  const status = async (run: string): Promise<Row> =>
    (await waitFor(async () => {
      await d.hooks?.pump?.();
      const got = (await call(d, "runs.get", { runId: run })).data as Row;
      return ["succeeded", "failed", "stopped"].includes(String(got["run"]?.status)) ? got : null;
    }, 30_000)) as Row;
  const onPage = (): number => q("files_file", "SELECT name FROM files_file WHERE folder_id = ? AND deleted_at IS NULL", page).length;
  const repeats: Record<string, (id: string, first: string) => Promise<unknown>> = {
    "agent, run again": (id, first) => byAgent("automations_replay", { automationId: id, runId: first, version: "same", confirm: true }, () => runs(id).length > 1),
    "person, run again": (id, first) => ok("automations.replay", { automationId: id, runId: first, version: "same", confirm: true }),
    "person, retry from the runs list": (id, first) => ok("runs.retry", { runId: first }),
  };
  const got: Record<string, string> = {};
  for (const [how, repeat] of Object.entries(repeats)) {
    const retry = how.includes("retry"); // only a Run that failed can be retried: what it copies is in the Trash the first time
    await ok("files.create", { folderId: home, name: `${how}.html`, content: { text: "<p>mine</p>" }, mime: "text/html" });
    const src = String(q("files_file", "SELECT id FROM files_file WHERE name = ?", `${how}.html`)[0]!["id"]);
    const id = await write("person", how, [{ id: "put", key: "files.copy", input: { fileId: src, toFolderId: page, name: "copy-{{ run.id }}.html" } }]);
    if (retry) await ok("files.delete", { fileId: src });
    await ok("automations.run", { automationId: id });
    const first = runs(id)[0]!;
    assert.equal((await status(first))["run"].status, retry ? "failed" : "succeeded", how);
    if (retry) await ok("files.restore", { fileId: src });
    const before = onPage();
    await repeat(id, first);
    const again = await waitFor(async () => {
      await d.hooks?.pump?.();
      return runs(id).find((r) => r !== first) ?? null;
    }, 20_000);
    const end = await status(String(again));
    got[how] = `${end["run"].status}, ${onPage() - before} new`;
    if (how.startsWith("agent")) assert.match(JSON.stringify(end), /not everyone who could read this may open/, how); // what it copies is closed to a reader of the page
  }
  assert.deepEqual(got, {
    "agent, run again": "failed, 0 new",
    "person, run again": "succeeded, 1 new",
    "person, retry from the runs list": "succeeded, 1 new",
  });
});
