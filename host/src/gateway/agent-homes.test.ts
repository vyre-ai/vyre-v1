import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { agentHomeChanges, homesOfOthers, pendingHomeChanges } from "./agent-homes.ts";
import type { HomeAgent, HomeEvent, HomeGrant, HomeResource, HomeWorld } from "./agent-homes.ts";

const agent = (over: Partial<HomeAgent> = {}): HomeAgent => ({
  id: "agt_a",
  ownerId: "usr_ruby",
  folderId: "fld_home",
  kind: "assistant",
  runtime: "vyre",
  projectId: null,
  threadId: null,
  deleted: false,
  followedByChat: false,
  ...over,
});
const res = (id: string, over: Partial<HomeResource> = {}): HomeResource => ({
  id,
  type: "folder",
  parent_id: "fld_agents",
  owner_id: "usr_ruby",
  label: 0,
  holds: 0,
  ...over,
});
function world(resources: HomeResource[], grants: Record<string, HomeGrant[]> = {}, under: string[] = []): HomeWorld {
  return {
    resource: (id) => resources.find((r) => r.id === id),
    grantsOn: (id) => grants[id] ?? [],
    filedIn: () => "fld_agents",
    under: () => under,
  };
}
const own: HomeGrant[] = [
  { id: "g_agent", key: "actor:agt_a", level: "edit" },
  { id: "g_ruby", key: "actor:usr_ruby", level: "manage" },
];
const moved = (events: HomeEvent[], id: string): Record<string, unknown> | undefined =>
  events.find((e) => e.type === "resource.created" && e.id === id)?.payload;
const revoked = (events: HomeEvent[]): string[] => events.filter((e) => e.type === "grant.revoked").map((e) => e.id);

test("a folder that was already there is closed, and what a colleague made or was given inside it goes back to its person", () => {
  const w = world(
    [res("fld_home"), res("fil_planted", { type: "file", parent_id: "fld_home", owner_id: "usr_sam" })],
    { fld_home: [...own, { id: "g_sam", key: "person:usr_sam", level: "edit" }], fil_planted: [{ id: "g_all", key: "group:grp_everyone", level: "use" }] },
    ["fil_planted"],
  );
  const events = agentHomeChanges(w, [agent()]);
  assert.deepEqual(moved(events, "fld_home"), { ...res("fld_home"), parent_id: null, outside: true, agent_home: "agt_a", agent_shut: true });
  assert.equal(moved(events, "fil_planted")?.["owner_id"], "usr_ruby");
  assert.deepEqual(revoked(events).sort(), ["g_all", "g_sam"]);
});

test("a folder that is closed already writes nothing, and keeps what its person shares later", () => {
  const w = world([res("fld_home", { parent_id: null, outside: true, agentHome: "agt_a", agentShut: true })], {
    fld_home: [...own, { id: "g_sam", key: "person:usr_sam", level: "edit" }],
  });
  assert.deepEqual(agentHomeChanges(w, [agent()]), []);
});

test("an only-me agent is closed until somebody else is given it, and then its folder goes back where Files has it", () => {
  const only = agent({ kind: "agent" });
  const closed = world([res("fld_home")], { fld_home: own });
  assert.equal(moved(agentHomeChanges(closed, [only]), "fld_home")?.["parent_id"], null);
  const shared = world([res("fld_home", { parent_id: null, outside: true }), res("fld_agents")], {
    agt_a: [{ id: "g_team", key: "group:grp_everyone", level: "use" }],
  });
  assert.equal(moved(agentHomeChanges(shared, [only]), "fld_home")?.["parent_id"], "fld_agents");
  assert.deepEqual(agentHomeChanges(world([res("fld_home")], { agt_a: [{ id: "g", key: "group:grp_everyone", level: "use" }] }), [only]), []);
});

test("a project helper's folder hangs under its project", () => {
  const w = world([res("fld_home"), res("prj_1", { type: "project", parent_id: "spc_1" })]);
  const events = agentHomeChanges(w, [agent({ kind: "teammate", projectId: "prj_1" })]);
  assert.equal(moved(events, "fld_home")?.["parent_id"], "prj_1");
});

test("a folder its closed chat shut is not the Space owner's or an admin's either", () => {
  const w = world([res("fld_home", { parent_id: null, home: "fld_agents" })], {
    fld_home: [...own, { id: "g_owners", key: "role:rol_owner", level: "manage" }, { id: "g_admins", key: "role:rol_admin", level: "manage" }],
  });
  const events = agentHomeChanges(w, [agent({ kind: "teammate", threadId: "thr_1", followedByChat: true })]);
  assert.deepEqual(revoked(events), ["g_owners", "g_admins"]);
  assert.equal(events.length, 2);
});

test("an agent given to named people keeps no copies on its folder, and only its person gives access there", () => {
  const only = agent({ kind: "agent" });
  const given = { id: "g_sam", key: "person:usr_sam", level: "use" };
  const first = agentHomeChanges(world([res("fld_home")], { agt_a: [given], fld_home: own }), [only]);
  assert.deepEqual(moved(first, "fld_home"), {
    ...res("fld_home"),
    parent_id: null,
    outside: true,
    agent_home: "agt_a",
    agent_shut: false,
  });
  assert.equal(first.length, 1);
  const shut = res("fld_home", { parent_id: null, outside: true, agentHome: "agt_a" });
  const inside = res("fil_1", { type: "file", parent_id: "fld_home", owner_id: "usr_sam" });
  const fld = [...own, { id: "gnt_agf_old", key: "person:usr_sam", level: "view" }];
  const passed = [
    { id: "g_on", key: "person:usr_adam", level: "view", by: "usr_sam" },
    { id: "g_hers", key: "person:usr_adam", level: "view", by: "usr_ruby" },
  ];
  const later = agentHomeChanges(world([shut, inside], { agt_a: [given], fld_home: fld, fil_1: passed }, ["fil_1"]), [only]);
  assert.deepEqual(revoked(later), ["gnt_agf_old", "g_on"]);
  assert.equal(moved(later, "fil_1")?.["owner_id"], "usr_ruby");
});

test("the admins an Only people added choice put on a private agent or its folder are taken off", () => {
  const roles = (on: string): HomeGrant[] => [{ id: `g_${on}`, key: "role:rol_admin", level: "manage", source: "audience" }];
  const w = world([res("fld_home", { parent_id: null, outside: true, agentHome: "agt_a" })], {
    agt_a: roles("agent"),
    fld_home: [...own, ...roles("folder")],
  });
  const events = agentHomeChanges(w, [agent({ kind: "agent" })]);
  assert.deepEqual(revoked(events), ["g_agent", "g_folder"]);
  assert.equal(moved(events, "fld_home")?.["agent_shut"], true);
});

test("an agent access has not heard of yet is left alone: who it is shared with is not known, so its folder is not closed or handed over", () => {
  const row = { id: "agt_a", ownerId: "usr_ruby", folderId: "fld_home", kind: "agent", runtime: "vyre", projectId: null, threadId: null, deletedAt: null };
  const db = {
    all: (sql: string): unknown[] =>
      sql.includes("sqlite_master") ? (sql.includes("chat_thread_agent") ? [] : [1, 2, 3]) : sql.includes("FROM agents_agent") ? [row] : [],
  };
  const home = res("fld_home", { owner_id: "usr_olivia" });
  const snap = (known: HomeResource[]) => ({ resource: (id: string) => known.find((r) => r.id === id), grantsOn: () => [] });
  assert.deepEqual(pendingHomeChanges(db, snap([home])), []);
  // once it is there, an agent nobody else was given is its person's
  const born = res("agt_a", { type: "agent", parent_id: "spc_1" });
  assert.equal(moved(pendingHomeChanges(db, snap([home, born])), "fld_home")?.["owner_id"], "usr_ruby");
});

test("a folder an earlier build wrote down as the Space owner's goes back to the agent's person, where it is", () => {
  const w = world([
    res("fld_mate", { parent_id: "prj_1", owner_id: "usr_olivia" }),
    res("fld_gone", { parent_id: "prj_1", owner_id: "usr_olivia" }),
    res("fld_chat", { parent_id: null, home: "fld_agents", owner_id: "usr_olivia" }),
    res("fld_right", { parent_id: "prj_1" }),
  ]);
  const mate = (id: string, over: Partial<HomeAgent> = {}): HomeAgent => agent({ id: `agt_${id}`, folderId: `fld_${id}`, kind: "teammate", projectId: "prj_1", ...over });
  const events = homesOfOthers(w, [mate("mate"), mate("gone", { deleted: true }), mate("chat", { projectId: null, threadId: "thr_1", followedByChat: true }), mate("right"), mate("nowhere")]);
  assert.deepEqual(events.map((e) => [e.id, e.payload["owner_id"], e.payload["parent_id"]]), [
    ["fld_mate", "usr_ruby", "prj_1"],
    ["fld_gone", "usr_ruby", "prj_1"],
    ["fld_chat", "usr_ruby", "fld_agents"],
  ]);
});

test("a closed chat's agent keeps the folder it was made with shut until the chat has marked it, and it opens when the chat does", () => {
  const born = res("fld_home", { parent_id: null, outside: true });
  const inChat = (chatClosed: boolean): HomeAgent => agent({ kind: "teammate", threadId: "thr_1", followedByChat: true, chatClosed });
  const grants = { fld_home: [...own, { id: "g_lea", key: "person:usr_lea", level: "edit", by: "svc_host", source: "chat:thr_1" }, { id: "g_admins", key: "role:rol_admin", level: "manage" }] };
  const events = agentHomeChanges(world([born, res("fld_agents")], grants), [inChat(true)]);
  assert.deepEqual(moved(events, "fld_home"), { ...res("fld_home"), parent_id: null, outside: true, agent_home: "agt_a", agent_shut: true });
  assert.deepEqual(revoked(events), ["g_admins"], "the chat's people keep it, the Space's roles do not");
  const shut = res("fld_home", { parent_id: null, outside: true, agentHome: "agt_a", agentShut: true });
  assert.deepEqual(agentHomeChanges(world([shut, res("fld_agents")], { fld_home: own }), [inChat(true)]), [], "and again writes nothing");
  assert.equal(moved(agentHomeChanges(world([shut, res("fld_agents")], { fld_home: own }), [inChat(false)]), "fld_home")?.["parent_id"], "fld_agents");
});

test("a helper made for somebody else opens under its project as that person's, with what was made in its folder", () => {
  const w = world(
    [res("fld_home", { parent_id: null, outside: true, owner_id: "usr_maker" }), res("prj_1", { type: "project", parent_id: "spc_1" }), res("fil_md", { type: "file", parent_id: "fld_home", owner_id: "usr_maker" })],
    { fld_home: own },
    ["fil_md"],
  );
  const events = agentHomeChanges(w, [agent({ kind: "teammate", projectId: "prj_1" })]);
  assert.deepEqual([moved(events, "fld_home")?.["parent_id"], moved(events, "fld_home")?.["owner_id"], moved(events, "fil_md")?.["owner_id"]], ["prj_1", "usr_ruby", "usr_ruby"]);
});

test("a change of access reads each agent's own folder once, and never the whole company's files", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE agents_agent ("id" TEXT PRIMARY KEY, "ownerId" TEXT, "folderId" TEXT, "kind" TEXT, "runtime" TEXT, "projectId" TEXT, "threadId" TEXT, "deletedAt" INTEGER);
    CREATE TABLE files_folder (id TEXT PRIMARY KEY, parent_id TEXT);
    CREATE INDEX files_folder__parent ON files_folder (parent_id);
    CREATE TABLE files_file (id TEXT PRIMARY KEY, folder_id TEXT);
    CREATE INDEX files_file__parent ON files_file (folder_id);
    INSERT INTO files_folder VALUES ('fld_agents', NULL), ('fld_company', NULL);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) INSERT INTO files_file SELECT 'fil_c' || i, 'fld_company' FROM n;`);
  const known = new Map<string, HomeResource>();
  for (let i = 0; i < 20; i++) {
    db.exec(`INSERT INTO agents_agent VALUES ('agt_${i}', 'usr_${i}', 'fld_${i}', 'assistant', 'vyre', NULL, NULL, NULL);
      INSERT INTO files_folder VALUES ('fld_${i}', 'fld_agents'), ('fld_in${i}', 'fld_${i}');
      INSERT INTO files_file VALUES ('fil_${i}', 'fld_in${i}');`);
    known.set(`agt_${i}`, res(`agt_${i}`, { type: "agent", parent_id: "spc_1" }));
    known.set(`fld_${i}`, res(`fld_${i}`, { parent_id: null, owner_id: `usr_${i}`, outside: true, agent_home: `agt_${i}`, agent_shut: true } as Partial<HomeResource>));
    known.set(`fil_${i}`, res(`fil_${i}`, { type: "file", parent_id: `fld_in${i}`, owner_id: "usr_sam" }));
  }
  const plans: string[] = [];
  const reads = {
    all: (sql: string, ...params: string[]): unknown[] => {
      if (sql.includes("files_file x")) plans.push((db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map((r) => r.detail).join("; "));
      return db.prepare(sql).all(...params);
    },
  };
  const events = pendingHomeChanges(reads, { resource: (id) => known.get(id), grantsOn: () => [] });
  // the file two folders down is still found, in every agent's folder
  assert.equal(events.length, 20);
  assert.equal(moved(events, "fil_7")?.["owner_id"], "usr_7");
  assert.equal(plans.length, 20, "each agent's folder is looked through once");
  for (const p of plans) assert.match(p, /SEARCH x USING (COVERING )?INDEX files_file__parent/, p);
  db.close();
});
