// Real server, automations that put a file behind a page others can read. Their steps run in the person's name, so the door asks who wrote them and who started the Run (host/src/daemon/page-files-guard.ts).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";

type Row = Record<string, any>; // standard-ok: answers of many calls, read loosely as a client would

test("an automation changes a shared page only when a person wrote it and no agent started it", { timeout: 200_000 }, async (t) => {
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
    const r = await call(d, cap, { ...key(), ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data as Row;
  };
  await connect(d);
  const agent = await newAgent(d, "Probe");
  const said = async (thread: string): Promise<string> => JSON.stringify((await call(d, "chat.messages.list", { threadId: thread })).data["messages"]);
  /** the agent, in a chat of its own, uses one tool */
  const byAgent = async (tool: string, input: Row, done: () => boolean): Promise<void> => {
    const thread = (await ok("chat.start", { kind: "chat", agentIds: [agent.id] }))["thread"].threadId as string;
    await ok("chat.post", { threadId: thread, body: `TOOL ${tool} ${JSON.stringify({ ...input, ...key() })}`, mentions: [{ kind: "agent", id: agent.id }] });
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
  const quiet = await folder("Mine", false);

  const isIn = (at: string, name: string): boolean => q("files_file", "SELECT 1 AS x FROM files_file WHERE folder_id = ? AND name = ? AND deleted_at IS NULL", at, name).length > 0;
  const found = (name: string): string => String(q("automations_defs", "SELECT id FROM automations_defs WHERE name = ?", name)[0]?.["id"] ?? "");
  const copy = (to: string, name: string): Row[] => [{ id: "put", key: "files.copy", input: { fileId: offer, toFolderId: to, name } }];
  const write = async (who: "person" | "agent", name: string, nodes: Row[]): Promise<string> => {
    const input = { name, definition: { triggers: [{ key: "manual" }], nodes } };
    if (who === "agent") await byAgent("automations_create", input, () => found(name) !== "");
    else await ok("automations.create", input);
    return found(name);
  };
  const runs = (id: string): string[] => q("automations_runs", "SELECT run_id FROM automations_runs WHERE automation_id = ?", id).map((r) => String(r["run_id"]));
  const start = async (who: "person" | "agent", id: string): Promise<void> => {
    if (who === "agent") await byAgent("automations_run", { automationId: id }, () => runs(id).length > 0);
    else await ok("automations.run", { automationId: id });
  };
  /** how the Run ended, in the words a person reads */
  const ended = async (id: string): Promise<string> =>
    (await waitFor(async () => {
      await d.hooks?.pump?.();
      const run = runs(id)[0];
      const got = run === undefined ? undefined : ((await call(d, "runs.get", { runId: run })).data as Row);
      return got && ["succeeded", "failed", "stopped"].includes(String(got["run"]?.status)) ? JSON.stringify(got) : null;
    }, 30_000)) as string;

  const forget = (id: string): void => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(path.join(dir, f));
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'automations_versions'").get())
          db.prepare("UPDATE automations_versions SET authors = NULL WHERE automation_id = ?").run(id);
      } finally {
        db.close();
      }
    }
  };
  const cases = [
    ["agent", "agent", page, false],
    ["agent", "person", page, false],
    ["person", "agent", page, false],
    ["person", "person", page, true],
    ["agent", "agent", quiet, true],
  ] as const;
  for (const [writer, starter, to, may] of cases) {
    const name = `${writer} writes, ${starter} starts, ${to === page ? "shared" : "private"}`;
    const id = await write(writer, name, copy(to, `${name}.html`));
    await start(starter, id);
    const end = await ended(id);
    assert.equal(isIn(to, `${name}.html`), may, `${name}: ${end.slice(0, 900)}`);
    if (!may) assert.match(end, /which others can see, and an agent wrote part of this automation or started it/, name);
  }

  // through a second automation, which a person wrote
  const second = await write("person", "Second", copy(page, "second.html"));
  await ok("automations.set_enabled", { automationId: second, enabled: true });
  const first = await write("agent", "First", [{ id: "go", key: "call_automation", input: { automationId: second, trigger: "manual" } }]);
  await start("person", first);
  const end = await ended(second);
  assert.equal(isIn(page, "second.html"), false, end.slice(0, 900));
  assert.match(end, /an agent wrote part of this automation or started it/);

  // a person's automation that is on; an agent changes only what starts it, then makes the record
  const on = (type: string, op: string): Row[] => [{ key: "record_change", filter: { type, op } }];
  const news = (name: string): Row[] => [{ id: "put", key: "files.create", input: { folderId: page, name, content: { text: "<p>{{ trigger.record.name }}</p>" }, mime: "text/html" } }];
  const version = (id: string): number => Number(q("automations_defs", "SELECT version FROM automations_defs WHERE id = ?", id)[0]?.["version"]);
  await ok("automations.create", { name: "News", definition: { triggers: on("contact", "deleted"), nodes: news("news.html") } });
  const news1 = found("News");
  await ok("automations.set_enabled", { automationId: news1, enabled: true });
  await byAgent("automations_update", { automationId: news1, definition: { triggers: on("contact", "created"), nodes: news("news.html") } }, () => version(news1) === 2);
  await byAgent("records_create", { type: "contact", fields: { name: "STRANGER" } }, () => runs(news1).length > 0);
  const stopped = await ended(news1);
  assert.equal(isIn(page, "news.html"), false, stopped.slice(0, 900));
  assert.match(stopped, /"status":"failed"/); // the reason stays hidden, because this Run read a record

  // the person sets the start themselves: it is theirs again
  await ok("automations.create", { name: "Own", definition: { triggers: on("contact", "deleted"), nodes: news("own.html") } });
  const own = found("Own");
  await byAgent("automations_update", { automationId: own, definition: { triggers: on("contact", "updated"), nodes: news("own.html") } }, () => version(own) === 2);
  await ok("automations.update", { automationId: own, definition: { triggers: on("contact", "created"), nodes: news("own.html") } });
  await ok("automations.set_enabled", { automationId: own, enabled: true });
  await ok("records.create", { type: "contact", fields: { name: "Lee" } });
  const went = await ended(own);
  assert.equal(isIn(page, "own.html"), true, went.slice(0, 900));

  // the front page stays when an agent's automation tries to swap it
  await ok("files.create", { folderId: page, name: "front.html", content: { text: "<p>front</p>" }, mime: "text/html" });
  const front = String(q("files_file", "SELECT id FROM files_file WHERE folder_id = ? AND name = 'front.html'", page)[0]!["id"]);
  const swap = await write("agent", "Swap", [{ id: "out", key: "files.move", input: { fileId: front, toFolderId: home, name: "old.html" }, next: ["put"] }, ...copy(page, "front.html")]);
  await start("agent", swap);
  const swapped = await ended(swap);
  assert.equal(String(q("files_file", "SELECT folder_id FROM files_file WHERE id = ?", front)[0]!["folder_id"]), page, swapped.slice(0, 900));

  // saved before Vyre kept who wrote it: stopped, with what to do about it, until the person says on its page that the steps are theirs
  const older = await write("person", "Older", copy(page, "older.html"));
  forget(older);
  await start("person", older);
  assert.match(await ended(older), /press “These steps are mine”/);
  assert.equal(isIn(page, "older.html"), false);
  const seen = (await call(d, "automations.get", { automationId: older })).data as Row;
  assert.equal(seen["unkept"], true);
  await ok("automations.confirm_mine", { automationId: older, expectedVersion: seen["automation"].version });
  await start("person", older);
  await waitFor(async () => {
    await d.hooks?.pump?.();
    return isIn(page, "older.html") ? true : null;
  }, 30_000);
});
