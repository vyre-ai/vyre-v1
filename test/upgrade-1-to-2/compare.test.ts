// The upgrade compare is what says "nothing of yours was lost", so it must fail when something is.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./compare.ts", import.meta.url));
type Rows = Record<string, Record<string, unknown>>;

function compare(before: Record<string, Rows>, after: Record<string, Rows>): { code: number | null; out: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-compare-"));
  const census = (name: string, tables: Record<string, Rows>): string => {
    const all = Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, { count: Object.keys(rows).length, pk: ["id"], rows }]));
    const file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify({ dbs: { "modules.db": all }, events: {}, files: {} }));
    return file;
  };
  const run = spawnSync(process.execPath, [script, census("before.json", before), census("after.json", after)], { encoding: "utf8" });
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: run.status, out: run.stdout };
}

const task = (parent_id: string) => ({ a: { id: "a", type: "task", parent_id } });
const access = (via: string, level: string) => ({ x: { id: "x", via, level, updated_at: via === "folder" ? 1 : 2 } });

test("the changes an upgrade is meant to make pass, and rebuilt search tables are not compared", () => {
  const r = compare(
    { access_resources: task("spc_1"), access_my_access: access("folder", "view"), qx_contact_fts_data: { 1: { id: 1, block: "old" } } },
    { access_resources: task("rec_1"), access_my_access: access("grant", "view"), qx_contact_fts_data: {} },
  );
  assert.equal(r.code, 0, r.out);
});

test("a row that is gone fails", () => {
  const r = compare({ chat_message: { m: { id: "m" } } }, { chat_message: {} });
  assert.equal(r.code, 1);
  assert.match(r.out, /LOST chat_message m/);
});

test("a row that lost its place, and a person whose level changed, fail", () => {
  const r = compare(
    { access_resources: task("spc_1"), access_my_access: access("folder", "view") },
    { access_resources: { a: { id: "a", type: "task", parent_id: null } }, access_my_access: access("grant", "manage") },
  );
  assert.equal(r.code, 1);
  assert.match(r.out, /access_resources\.parent_id/);
  assert.match(r.out, /access_my_access\.level/);
});

const tick = (id: string, extra: Record<string, unknown> = {}) => ({ id, space: "spc_1", cap: "governance.jobs.tick", input: "{\"kind\":\"trash\"}", state: "pending", ...extra });
const job = (lastRunAt: number, lastRemoved: number | null, state = "idle") => ({ id: "trash", lastRunAt, nextRunAt: lastRunAt + 1, lastRemoved, lastSkippedOnHold: 0, state });
const point = (res: number, t: number) => ({ id: `${res}|${t}`, machine_id: "space", res, t, n: 1 });

test("a daily clean-up that was overdue runs and books its next run, and minute readings merge into ten-minute ones", () => {
  const r = compare(
    { host_schedule: { a: tick("a") }, governance_job: { trash: job(1, null) }, machines_point: { p: point(1, 1_260_000) } },
    { host_schedule: { b: tick("b") }, governance_job: { trash: job(5, 0) }, machines_point: { q: point(10, 1_200_000) } },
  );
  assert.equal(r.code, 0, r.out);
});

test("a scheduled call that is gone with no next run fails, and so does a reading with nowhere it was merged into", () => {
  const r = compare(
    { host_schedule: { a: tick("a"), m: tick("m", { cap: "chat.post" }) }, machines_point: { p: point(1, 1_260_000) } },
    { host_schedule: { n: tick("n", { cap: "chat.post" }) }, machines_point: { q: point(10, 600_000) } },
  );
  assert.equal(r.code, 1);
  assert.match(r.out, /LOST host_schedule a/);
  assert.match(r.out, /LOST host_schedule m/);
  assert.match(r.out, /LOST machines_point p/);
});

test("the audit clean-up may use up its last try, and the server says it is there; the same for any other call or reason fails", () => {
  const none = "no archive store is wired";
  const last = { state: "dead", tries: 5, last_error: none };
  const seen = (state: string, heartbeat_at: number) => ({ e: { kind: "direct", url: "u", state, heartbeat_at } });
  const ok = compare({ host_schedule: { a: tick("a", { tries: 4, last_error: none }) }, network_endpoint: seen("healthy", 1) }, { host_schedule: { a: tick("a", last) }, network_endpoint: seen("healthy", 2) });
  assert.equal(ok.code, 0, ok.out);
  const bad = compare(
    { host_schedule: { a: tick("a", { tries: 4 }), m: tick("m", { cap: "chat.post", tries: 4 }) }, network_endpoint: seen("healthy", 2) },
    { host_schedule: { a: tick("a", { ...last, last_error: "disk full" }), m: tick("m", { ...last, cap: "chat.post" }) }, network_endpoint: seen("healthy", 1) },
  );
  assert.equal(bad.code, 1);
  assert.match(bad.out, /host_schedule\.state: 2 rows/);
  assert.match(bad.out, /network_endpoint\.heartbeat_at/);
});

test("a clean-up that removed something during the upgrade fails", () => {
  const r = compare({ governance_job: { trash: job(1, null) } }, { governance_job: { trash: job(5, 3) } });
  assert.equal(r.code, 1);
  assert.match(r.out, /governance_job\.lastRemoved/);
});

// A private Assistant's folders go to its person alone. u1 is that person, u2 is somebody who could open them on 1.0
const res = (id: string, owner_id: string, parent_id: string | null) => ({ id, type: "folder", owner_id, parent_id });
const way = (id: string, person: string) => ({ id, person, resourceId: "f", via: "folder", level: "manage" });
const agents = { g: { id: "g", kind: "assistant", ownerId: "u1", folderId: "t" }, h: { id: "h", kind: "assistant", ownerId: "u3", folderId: "t3" } };
const folders = { t: res("t", "svc_host", "shared"), f: res("f", "svc_host", "t") };
const cut = { t: res("t", "u1", null), f: res("f", "u1", "t") };

test("others losing a private Assistant's folder passes; its own person losing it, or a folder that was not cut off, fails", () => {
  const before = { agents_agent: agents, access_resources: folders, access_my_access: { a: way("a", "u1"), b: way("b", "u2") } };
  const good = compare(before, { agents_agent: agents, access_resources: cut, access_my_access: { a: way("a", "u1") } });
  assert.equal(good.code, 0, good.out);
  const own = compare(before, { agents_agent: agents, access_resources: cut, access_my_access: { b: way("b", "u2") } });
  assert.match(own.out, /LOST access_my_access a/);
  const still = compare(before, { agents_agent: agents, access_resources: { t: res("t", "u1", "shared"), f: res("f", "u1", "t") }, access_my_access: { a: way("a", "u1") } });
  assert.match(still.out, /LOST access_my_access b/);
  assert.match(still.out, /access_resources\.owner_id/);
});

test("others losing a private Assistant passes, and so does a task moving under its chat; the person losing it or a task moving under something that is no chat fails", () => {
  const way = (id: string, person: string) => ({ id, person, resourceId: "g", resourceType: "agent", via: "folder", level: "manage" });
  const task = (parent_id: string) => ({ id: "k", type: "task", owner_id: "u1", parent_id });
  const base = { agents_agent: { g: { id: "g", kind: "assistant", ownerId: "u1" } }, chat_thread: { thr_1: { id: "thr_1" } } };
  const before = { ...base, access_my_access: { a: way("a", "u1"), b: way("b", "u2") }, access_resources: { k: task("spc_1") } };
  const good = compare(before, { ...base, access_my_access: { a: way("a", "u1") }, access_resources: { k: task("thr_1") } });
  assert.equal(good.code, 0, good.out);
  const bad = compare(before, { ...base, access_my_access: { b: way("b", "u2") }, access_resources: { k: task("thr_9") } });
  assert.match(bad.out, /LOST access_my_access a/);
  assert.match(bad.out, /access_resources\.parent_id/);
});

test("an Assistant's folder that 1.0 held in the company owner's name goes to its person; the same folder without the server's mark, or going to somebody with no Assistant, fails", () => {
  const top = (owner_id: string, parent_id: string | null, mark: string) => ({ t: { ...res("t", owner_id, parent_id), row_json: JSON.stringify({ [mark]: true }) } });
  const ways = { a: { ...way("a", "u1"), resourceId: "t" }, b: { ...way("b", "boss"), resourceId: "t" } };
  const before = (mark: string) => ({ agents_agent: agents, access_resources: top("boss", "shared", mark), access_my_access: ways });
  const after = (person: string) => ({ agents_agent: agents, access_resources: top(person, null, "agentShut"), access_my_access: { a: ways.a } });
  const good = compare(before("spaceOwned"), after("u1"));
  assert.equal(good.code, 0, good.out);
  for (const bad of [compare(before("other"), after("u1")), compare(before("spaceOwned"), after("u9"))]) {
    assert.match(bad.out, /LOST access_my_access b/);
    assert.match(bad.out, /access_resources\.owner_id/);
  }
});

test("an Assistant's folder going to somebody else who has an Assistant too, or a company folder going to one person, fails", () => {
  for (const [id, to] of [["t", "u3"], ["company", "u1"]] as const) {
    const at = (owner_id: string, parent_id: string | null) => ({ [id]: { ...res(id, owner_id, parent_id), row_json: JSON.stringify({ spaceOwned: true }) } });
    const ways = { a: { ...way("a", "u1"), resourceId: id }, b: { ...way("b", "boss"), resourceId: id } };
    const r = compare({ agents_agent: agents, access_resources: at("boss", "shared"), access_my_access: ways }, { agents_agent: agents, access_resources: at(to, null), access_my_access: {} });
    assert.match(r.out, /LOST access_my_access a/);
    assert.match(r.out, /LOST access_my_access b/);
    assert.match(r.out, /access_resources\.owner_id/);
  }
});

test("the reason may change from owner to grant only while the person still owns it", () => {
  const mine = (via: string) => ({ a: { ...way("a", "u1"), via } });
  const own = (person: string) => ({ f: res("f", person, null) });
  const good = compare({ access_my_access: mine("owner"), access_resources: own("u1") }, { access_my_access: mine("grant"), access_resources: own("u1") });
  assert.equal(good.code, 0, good.out);
  const bad = compare({ access_my_access: mine("owner"), access_resources: own("u1") }, { access_my_access: mine("grant"), access_resources: own("u2") });
  assert.match(bad.out, /access_my_access\.via/);
});

test("the same content may be counted more often, never less; a note that a machine is busy may go", () => {
  const blob = (refs: number) => ({ b: { id: "b", refs } });
  const good = compare({ files_blob: blob(2), machines_busy: { space: { id: "space" } } }, { files_blob: blob(3), machines_busy: {} });
  assert.equal(good.code, 0, good.out);
  assert.match(compare({ files_blob: blob(2) }, { files_blob: blob(1) }).out, /files_blob\.refs/);
});
