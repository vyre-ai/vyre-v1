import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ASSIGN_MARK, SETTLE_MARK, assignProjects, collectProjectLinks, runUpgradeSteps, settleReplies } from "./upgrade-1-to-2.ts";
import type { UpgradeDeps } from "./upgrade-1-to-2.ts";

const world = (): { db: UpgradeDeps["db"]; raw: DatabaseSync } => {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`
    CREATE TABLE projects_project ("projectId" TEXT PRIMARY KEY, "recordId" TEXT, "channelId" TEXT, "threadId" TEXT);
    CREATE TABLE projects_plan ("projectId" TEXT, "taskId" TEXT, "threadId" TEXT);
    CREATE TABLE projects_filed ("projectId" TEXT, "threadId" TEXT);
    CREATE TABLE goals_goal (id TEXT, project_id TEXT, thread_id TEXT);
    CREATE TABLE goals_thread (thread_id TEXT, goal_id TEXT, kind TEXT);
    CREATE TABLE engine_crew_job (thread_id TEXT, project_id TEXT);
  `);
  const standIn = {
    all: (sql: string, ...a: unknown[]) => raw.prepare(sql).all(...(a as never[])),
    run: (sql: string, ...a: unknown[]) => void raw.prepare(sql).run(...(a as never[])),
    exec: (sql: string) => raw.exec(sql),
  };
  return { raw, db: standIn as unknown as UpgradeDeps["db"] };
};
const deps = (db: UpgradeDeps["db"], invoke: UpgradeDeps["invoke"]): UpgradeDeps & { logs: string[] } => {
  const logs: string[] = [];
  let t = 1_760_000_000_000;
  return { db, invoke, now: () => (t += 1000), log: (m) => void logs.push(m), logs };
};

test("every way a chat reached a project is read from the module that holds it, in the order the first match wins", () => {
  const { raw, db } = world();
  raw.exec(`
    INSERT INTO projects_project VALUES ('prj_a', 'rec_a', 'chn_a', 'thr_main');
    INSERT INTO projects_plan VALUES ('prj_a', 'tsk_1', 'thr_plan');
    INSERT INTO projects_filed VALUES ('prj_a', 'thr_filed');
    INSERT INTO goals_goal VALUES ('gol_1', 'prj_a', 'thr_goal');
    INSERT INTO goals_thread VALUES ('thr_gt', 'gol_1', 'chat');
    INSERT INTO engine_crew_job VALUES ('thr_crew', 'prj_a');
    INSERT INTO projects_filed VALUES ('prj_gone', 'thr_orphan');
  `);
  const links = collectProjectLinks(db);
  assert.deepEqual(links.filter((l) => l.pointer === 1), [{ pointer: 1, projectId: "prj_a", channelId: "chn_a" }]);
  assert.deepEqual(links.filter((l) => l.pointer === 2), [{ pointer: 2, projectId: "prj_a", recordId: "rec_a" }]);
  assert.equal(links.filter((l) => l.pointer === 3).length, 1);
  assert.deepEqual(links.filter((l) => l.pointer === 5), [{ pointer: 5, projectId: "prj_a", threadId: "thr_filed" }]);
  assert.deepEqual(links.filter((l) => l.pointer === 6).map((l) => l.threadId).sort(), ["thr_goal", "thr_gt"]);
  assert.deepEqual(links.filter((l) => l.pointer === 7), [{ pointer: 7, projectId: "prj_a", threadId: "thr_crew" }]);
  assert.ok(!links.some((l) => l.threadId === "thr_orphan"), "a filed chat of a project that no longer exists is not linked");
});

test("a Space that never used projects has nothing to link and does not fail", () => {
  const raw = new DatabaseSync(":memory:");
  const db = { all: (sql: string) => raw.prepare(sql).all() as never } as unknown as UpgradeDeps["db"];
  assert.deepEqual(collectProjectLinks(db), []);
});

test("assigning projects asks as a dry run first, then for real, and marks itself done so the next start skips it", async () => {
  const { raw, db } = world();
  raw.exec(`INSERT INTO projects_project VALUES ('prj_a', 'rec_a', 'chn_a', NULL)`);
  const calls: Array<{ cap: string; dryRun: unknown }> = [];
  const d = deps(db, async (cap, input) => {
    calls.push({ cap, dryRun: input["dryRun"] });
    return { linked: input["dryRun"] ? 0 : 3, unchanged: 0, conflicts: [], empty: 0, dryRun: input["dryRun"] };
  });
  await runUpgradeSteps({ ...d, invoke: async (cap, input) => (cap === "threads.settle_replies" ? { chains: 0, folded: 0, promoted: 0, later: 0 } : d.invoke(cap, input)) });
  assert.deepEqual(calls.map((c) => c.dryRun), [true, false]);
  const again = await assignProjects(d);
  assert.equal(again.skipped, true);
  assert.equal(calls.length, 2);
  assert.equal(raw.prepare(`SELECT COUNT(*) AS n FROM host_passes WHERE "key" = ?`).get(ASSIGN_MARK)?.["n"], 1);
});

test("reply chains are settled in one sweep by cursor; a chain that must wait leaves the mark unwritten so the next start tries again", async () => {
  const { db } = world();
  db.exec(`CREATE TABLE host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER)`);
  const pages = [{ chains: 200, folded: 150, promoted: 40, later: 10, messagesMoved: 300, next: "thr_page2" }, { chains: 30, folded: 30, promoted: 0, later: 0, messagesMoved: 45 }];
  const seen: unknown[] = [];
  const d = deps(db, async (_cap, input) => {
    if (input["dryRun"]) return { chains: 230, folded: 180, promoted: 40, later: 10 };
    seen.push(input["cursor"]);
    return pages[seen.length - 1];
  });
  const r = await settleReplies(d);
  assert.deepEqual(seen, [undefined, "thr_page2"]);
  assert.equal(r.complete, false);
  assert.deepEqual(r.result, { chains: 230, folded: 180, promoted: 40, later: 10, messagesMoved: 345 });
  assert.deepEqual(r.dryRun, { chains: 230, wouldFold: 180, wouldPromote: 40, wouldWait: 10 });
  assert.equal(db.all(`SELECT 1 AS x FROM host_passes WHERE "key" = ?`, SETTLE_MARK).length, 0);
});

test("a sweep stopped half way starts again from the first chain not yet settled, and only then writes its mark", async () => {
  const { db } = world();
  db.exec(`CREATE TABLE host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER)`);
  let unsettled = 450;
  let crash = true;
  const sweeps: Array<string | undefined> = [];
  const d = deps(db, async (_cap, input) => {
    if (input["dryRun"]) return { chains: unsettled, folded: unsettled, promoted: 0, later: 0 };
    const cursor = input["cursor"] as string | undefined;
    sweeps.push(cursor);
    const take = Math.min(200, unsettled);
    if (cursor === "thr_page2" && crash) {
      crash = false;
      throw new Error("the server stopped");
    }
    unsettled -= take;
    return { chains: take, folded: take, promoted: 0, later: 0, messagesMoved: take, ...(unsettled > 0 ? { next: "thr_page2" } : {}) };
  });
  await assert.rejects(settleReplies(d), /the server stopped/);
  assert.equal(db.all(`SELECT 1 AS x FROM host_passes WHERE "key" = ?`, SETTLE_MARK).length, 0);
  assert.equal(unsettled, 250, "the first batch was written before the stop");
  const again = await settleReplies(d);
  assert.equal(again.complete, true);
  assert.equal(unsettled, 0);
  assert.deepEqual(sweeps.slice(2), [undefined, "thr_page2"], "the second try starts from the beginning of what is left, not from the old cursor");
  assert.equal(db.all(`SELECT 1 AS x FROM host_passes WHERE "key" = ?`, SETTLE_MARK).length, 1);
});

test("a step that throws stops the pass and is logged; the steps before it keep their marks", async () => {
  const { raw, db } = world();
  const d = deps(db, async (cap) => {
    if (cap === "threads.settle_replies") throw new Error("the chat module is not ready");
    return { linked: 0, unchanged: 0, conflicts: [], empty: 0 };
  });
  const reports = await runUpgradeSteps(d);
  assert.equal(reports.length, 1);
  assert.ok(d.logs.some((l) => /tried again at the next start/.test(l)));
  assert.equal(raw.prepare(`SELECT COUNT(*) AS n FROM host_passes WHERE "key" = ?`).get(ASSIGN_MARK)?.["n"], 1);
  assert.equal(raw.prepare(`SELECT COUNT(*) AS n FROM host_passes WHERE "key" = ?`).get(SETTLE_MARK)?.["n"], 0);
});
