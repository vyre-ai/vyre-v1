// Two moments a running server is hardly ever caught in: a channel that is still becoming a project while its maker is removed, and a second try that picks somebody else than the first.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { AccessSnapshot } from "../../../kernel/src/authorize/snapshot.ts";
import type { GrantRow, ResourceRow } from "../../../kernel/src/authorize/types.ts";
import { handOnClosedMates, handOnClosedProjects } from "./closed-projects.ts";
import type { OwnedProject } from "./closed-projects.ts";
import type { PeopleDeps } from "./people.ts";

const AS = { principal: { kind: "person" as const, id: "usr_admin" } };
type Call = { name: string; input: Record<string, unknown>; who?: string };

function world(o: { projects?: OwnedProject[]; halfMade?: string[]; things?: unknown[]; owners?: Record<string, string>; inIt?: string[]; /** each folder and the one it lies in */ folders?: Record<string, string | null>; opensFolder?: string[]; /** who is left in each closed chat */ chats?: Record<string, string[]>; /** the projects once the half-made ones changed hands */ after?: OwnedProject[]; /** what access learns while the hand-over waits */ learns?: Record<string, string>; /** the agents of whoever goes */ agents?: unknown[]; /** the folder of every agent made for a project */ mateFolders?: unknown[]; /** who holds what on prj_1, by the real access rules */ holds?: Record<string, "edit" | "manage"> }): { calls: Call[]; d: PeopleDeps } {
  const calls: Call[] = [];
  const owners = { ...o.owners };
  let projects = o.projects ?? [];
  const files = new DatabaseSync(":memory:");
  files.exec("CREATE TABLE files_folder (id TEXT, parent_id TEXT, deleted_at INTEGER)");
  for (const [id, parent] of Object.entries(o.folders ?? {})) files.prepare("INSERT INTO files_folder VALUES (?, ?, NULL)").run(id, parent);
  const d = {
    call: async (name: string, input: Record<string, unknown>, who?: { principal: { id: string } }) => {
      if (name === "projects.owned_things") return { projects, halfMade: o.halfMade ?? [] };
      if (name === "files.owned_things") return o.things ?? [];
      if (name === "agents.folders_of") return o.agents ?? [];
      if (name === "agents.project_folders") return o.mateFolders ?? [];
      if (name === "chat.next_in") return Object.fromEntries((input["threads"] as string[]).map((id) => [id, o.chats?.[id] ?? null]));
      calls.push({ name, input, ...(who ? { who: who.principal.id } : {}) });
      if (input["channelId"] && o.after) projects = o.after;
      return 1;
    },
    reads: async (cap: string, _input: unknown, who: { principal: { id: string } }) => ((cap === "files.folder.get" ? o.opensFolder : o.inIt) ?? []).includes(who.principal.id),
    now: () => 1_000,
    access: () => {
      const snap = new AccessSnapshot();
      for (const [key, owner_id] of Object.entries(owners)) snap.putResource({ type: key.split(":")[0], id: key.split(":")[1], owner_id, parent_id: null, label: 0 } as ResourceRow);
      for (const [id, level] of Object.entries(o.holds ?? {})) {
        snap.putPrincipal({ id, kind: "person", status: "active" });
        snap.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "project", resource_id: "prj_1", level } as GrantRow);
      }
      return snap;
    },
    db: { all: (sql: string, ...a: string[]) => (sql.includes("files_folder") ? files.prepare(sql).all(...a) : sql.includes("chat_channel") ? [{ mainThread: `thr_${a[0]}` }] : []) },
    projectKnown: async () => void Object.assign(owners, o.learns),
    asPerson: async (name: string, input: Record<string, unknown>, who: string) => {
      calls.push({ name, input, who });
      return {};
    },
  };
  return { calls, d: d as unknown as PeopleDeps };
}

test("a channel they were still making a project of goes to the next in it", async () => {
  const { calls, d } = world({ halfMade: ["chn_1", "chn_2"] });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  assert.deepEqual(
    calls,
    ["chn_1", "chn_2"].map((channelId) => ({ name: "projects.reassign_owned", input: { person: "usr_gone", kind: "projects", action: "reassign", channelId }, who: "usr_admin" })),
  );
});

test("done again after a stop, a file that changed hands stays with whom it went to", async () => {
  const project: OwnedProject = { projectId: "prj_1", recordId: "rec_1", folderId: "fld_1", theirs: false, leads: ["usr_lea"], people: ["usr_lea", "usr_tess"] };
  const { calls, d } = world({
    projects: [project],
    things: ["fil_moved", "fil_left"].map((id) => ({ type: "file", id, under: "fld_1" })),
    owners: { "project:prj_1": "usr_lea", "file:fil_moved": "usr_tess", "file:fil_left": "usr_gone" },
    inIt: ["usr_lea", "usr_tess"],
  });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  const rows = calls.filter((c) => c.name === "files.reassign_owned").map((c) => [c.input["to"], c.input["ids"]]);
  assert.deepEqual(rows, [["usr_tess", ["fil_moved"]], ["usr_lea", ["fil_left"]]]);
});

test("a project that everybody the plan names can open is left to the plan", async () => {
  const project: OwnedProject = { projectId: "prj_1", recordId: "rec_1", folderId: "fld_1", theirs: true, led: true, leads: [], people: ["usr_lea"] };
  const all = { holds: { usr_admin: "manage" as const }, projects: [project], things: [{ type: "file", id: "fil_1", under: "fld_1" }], owners: { "project:prj_1": "usr_gone" } };
  const open = world({ ...all, inIt: ["usr_admin", "usr_lea"] });
  await handOnClosedProjects(open.d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  assert.deepEqual(open.calls, []);
  // closed to one of two is closed
  const half = world({ ...all, inIt: ["usr_admin", "usr_lea"] });
  await handOnClosedProjects(half.d, "usr_gone", ["usr_admin", "usr_bo"], "usr_owner", AS as never);
  assert.ok(half.calls.length > 0);
});

// An old closed channel became a project with the admin in it as one of its people: they can open it, and may not say who leads it. The plan does that with their right, and was refused at every try.
const LED: OwnedProject = { projectId: "prj_1", recordId: "rec_1", folderId: "fld_1", theirs: true, led: true, leads: [], people: ["usr_admin", "usr_noah"] };
const member = { owners: { "project:prj_1": "usr_gone" }, inIt: ["usr_admin", "usr_noah"], holds: { usr_admin: "edit" as const, usr_noah: "edit" as const } };

for (const picked of ["usr_admin", "usr_noah"])
  test(`a project the admin is in and may not choose the Lead of is handed over before the plan, to ${picked}`, async () => {
    const { calls, d } = world({ ...member, projects: [LED] });
    await handOnClosedProjects(d, "usr_gone", [picked], "usr_owner", AS as never);
    assert.deepEqual(gaveTo(calls), [picked]);
    assert.deepEqual(calls.filter((c) => c.name.startsWith("projects.members.")).map((c) => [c.name, c.input["principal"], c.who]), [["projects.members.set", picked, picked], ["projects.members.remove", "usr_gone", picked]]);
  });

test("a project they only started, and somebody else leads, makes nobody Lead", async () => {
  const { calls, d } = world({ ...member, projects: [{ ...LED, led: false, leads: ["usr_noah"] }] });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  assert.deepEqual(calls, []);
});

const OUTER: OwnedProject = { projectId: "prj_out", recordId: "rec_out", folderId: "fld_out", theirs: false, leads: ["usr_lea"], people: ["usr_lea"] };
const INNER: OwnedProject = { projectId: "prj_in", recordId: "rec_in", folderId: "fld_in", theirs: true, leads: [], people: [] };
const inside = {
  projects: [INNER, OUTER],
  things: [{ type: "file", id: "fil_1", under: "fld_in" }],
  owners: { "project:prj_in": "usr_gone", "project:prj_out": "usr_lea", "file:fil_1": "usr_gone" },
  inIt: ["usr_admin", "usr_owner", "usr_lea"], // everybody can open the page of the inner one
};

test("a project whose folder lies in a closed one goes to somebody of that one", async () => {
  const { calls, d } = world({ ...inside, folders: { fld_in: "fld_plain", fld_plain: "fld_out", fld_out: null }, opensFolder: ["usr_lea"] });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  const heirs = new Set(calls.filter((c) => c.name === "access.transfer_ownership").map((c) => c.input["to"]));
  assert.deepEqual([...heirs], ["usr_lea"]);
  assert.ok(calls.some((c) => c.name === "files.reassign_owned" && c.input["to"] === "usr_lea"), "and so do the files in it");
});

test("a project whose folder is in the bin is judged by its page alone", async () => {
  const { calls, d } = world({ ...inside, folders: { fld_out: null }, opensFolder: [] });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  assert.deepEqual(calls, []);
});

test("whoever takes over the project in it takes its chat only when nobody is left there", async () => {
  const folders = { fld_in: "fld_out", fld_out: null };
  for (const [left, moves] of [[[], true], [["usr_tess"], false]] as const) {
    const { calls, d } = world({ ...inside, projects: [{ ...INNER, channelId: "chn_in" }, OUTER], folders, opensFolder: ["usr_lea"], chats: { thr_chn_in: [...left] } });
    await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
    const chat = calls.filter((c) => c.name === "chat.reassign_owned").map((c) => c.input);
    assert.deepEqual(chat, moves ? [{ person: "usr_gone", kind: "channels", action: "reassign", heirs: { chn_in: "usr_lea" } }] : []);
    assert.equal(calls.some((c) => (c.input["resource"] as { type?: string } | undefined)?.type === "channel"), moves);
    // the server gives the lead as the one who takes it: that is the one way past a closed chat they are not in (project-chat-people.ts, takesOver)
    assert.deepEqual(calls.filter((c) => c.name === "projects.members.set").map((c) => [c.input["principal"], c.input["role"], c.who]), [["usr_lea", "lead", "usr_lea"]]);
  }
});

// The maker is removed while the last step of making it still runs: nobody has their access yet, so "nobody can open it" does not mean that nobody is in it.
const MAKING: OwnedProject = { projectId: "prj_1", recordId: "rec_1", folderId: "fld_1", theirs: true, making: "usr_lea", leads: [], people: ["usr_lea"] };
const gaveTo = (calls: Call[]): unknown[] => [...new Set(calls.filter((c) => c.input["to"]).map((c) => c.input["to"]))];

test("a project that is still being made goes to whoever took it over, not to the owner of the company", async () => {
  const { calls, d } = world({ halfMade: ["chn_1"], projects: [], after: [MAKING], learns: { "project:prj_1": "usr_gone" } });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  assert.deepEqual(gaveTo(calls), ["usr_lea"]);
  assert.deepEqual(calls.filter((c) => c.name === "projects.members.set").map((c) => c.who), ["usr_lea"]);
  assert.ok(calls.some((c) => c.name === "projects.members.remove" && c.input["principal"] === "usr_gone"));
});

test("with nobody left to take over what is being made it is the owner's", async () => {
  const { calls, d } = world({ projects: [{ ...MAKING, making: "usr_gone", people: [] }], owners: { "project:prj_1": "usr_gone" } });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  assert.deepEqual(gaveTo(calls), ["usr_owner"]);
});

test("what they had in a project somebody else is still making goes to that person at once, and only that", async () => {
  const { calls, d } = world({
    halfMade: ["chn_1"],
    after: [{ ...MAKING, theirs: false }],
    things: ["fil_moved", "fil_left"].map((id) => ({ type: "file", id, under: "fld_1" })),
    owners: { "file:fil_moved": "usr_tess", "file:fil_left": "usr_gone" },
  });
  await handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
  assert.deepEqual(calls.filter((c) => c.name === "files.reassign_owned").map((c) => [c.input["to"], c.input["ids"]]), [["usr_tess", ["fil_moved"]], ["usr_lea", ["fil_left"]]]);
  assert.deepEqual(calls.filter((c) => c.name.startsWith("projects.members.")), []);
});

test("their own project that somebody else is making now is not given away before the access rules know it", async () => {
  const { calls, d } = world({ projects: [MAKING], owners: {} });
  await assert.rejects(handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never), (e: { error?: { code?: string } }) => e.error?.code === "internal.unavailable");
  assert.deepEqual(calls, []);
});

test("a project the access rules do not know yet stops the hand-over before anything moves", async () => {
  const { calls, d } = world({ projects: [{ ...MAKING, making: undefined }], owners: {} });
  await assert.rejects(handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never), (e: { error?: { code?: string } }) => e.error?.code === "internal.unavailable");
  assert.deepEqual(calls, []);
});

// The AI teammate made for a closed project: its instructions and its folder are the project's, so it goes where the project goes.
const TEAM: OwnedProject = { projectId: "prj_1", recordId: "rec_1", folderId: "fld_1", theirs: false, leads: ["usr_lea"], people: ["usr_lea", "usr_tess"] };
const MATES = {
  projects: [TEAM],
  agents: [{ agentId: "agt_mate", folderId: "fld_mate", madeFor: "prj_1" }, { agentId: "agt_other", folderId: "fld_other" }],
  mateFolders: [{ projectId: "prj_1", folderId: "fld_mate" }, { projectId: "prj_1", folderId: "fld_leas" }],
  owners: { "project:prj_1": "usr_lea", "agent:agt_mate": "usr_gone", "agent:agt_other": "usr_gone" },
  inIt: ["usr_lea", "usr_tess"],
};
const mateWent = (calls: Call[]): unknown[] => calls.filter((c) => c.name === "agents.reassign_owned").map((c) => [c.input["to"], c.input["keep"]]);
const removed = (d: PeopleDeps): Promise<void> => handOnClosedProjects(d, "usr_gone", ["usr_admin"], "usr_owner", AS as never);
const left = (d: PeopleDeps): Promise<void> => handOnClosedMates(d, "usr_gone", "usr_owner");

for (const [how, go] of [["removed", removed], ["leaves", left]] as const) {
  test(`${how}: the AI teammate of a closed project goes to its people, access first, and no other agent moves with it`, async () => {
    const { calls, d } = world(MATES);
    await go(d);
    assert.deepEqual(mateWent(calls), [["usr_lea", ["agt_other"]]]);
    const moved = calls.filter((c) => c.name === "access.transfer_ownership").map((c) => [c.input["resource"], c.input["to"]]);
    assert.deepEqual(moved, [[{ type: "folder", id: "fld_mate" }, "usr_lea"], [{ type: "agent", id: "agt_mate" }, "usr_lea"]]);
    assert.equal(calls.at(-1)?.name, "agents.reassign_owned", "its own row last, so a stop halfway is found again");
  });

  test(`${how}: done again after a stop, the teammate stays with whom access already gave it to`, async () => {
    const { calls, d } = world({ ...MATES, owners: { ...MATES.owners, "agent:agt_mate": "usr_tess" } });
    await go(d);
    assert.deepEqual(mateWent(calls), [["usr_tess", ["agt_other"]]]);
  });

  test(`${how}: the teammate of a project that whoever gets their agents can open is left to the plan`, async () => {
    const { calls, d } = world({ ...MATES, inIt: ["usr_lea", "usr_admin", "usr_owner"] });
    await go(d);
    assert.deepEqual(calls, []);
  });
}

test("what they kept in the folder of a teammate goes with the project, also when the teammate is somebody else's", async () => {
  const things = ["fld_1", "fld_mate", "fld_leas"].map((under) => ({ type: "file", id: `fil_${under}`, under }));
  const { calls, d } = world({ ...MATES, things });
  await removed(d);
  assert.deepEqual(calls.filter((c) => c.name === "files.reassign_owned").map((c) => [c.input["to"], c.input["ids"]]), [["usr_lea", ["fil_fld_1", "fil_fld_mate", "fil_fld_leas"]]]);
});
