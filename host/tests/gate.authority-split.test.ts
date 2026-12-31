// An agent doing its own work is never held; the same capability asked to change who may do what, or how much, is. A person's own press never waits.
import { holdShort } from "../../lib/hold-words.ts";
import { authorityWhens } from "../src/daemon/authority-whens.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { moduleWhens } from "../src/daemon/gate-hook.ts";

const agent = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana" } as never;
const other = { principal: { kind: "agent", id: "agt_b" }, actingFor: "usr_dana" } as never;
// an Automation step: not a person, and not an agent asking in a chat
const step = { principal: { kind: "service", id: "svc_0123456789abcdef0123456789abcdef" } } as never;
const person = { principal: { kind: "person", id: "usr_dana" } } as never;
const setup = { principal: { kind: "actor", id: "act_x" }, setupGrant: true } as never;

const AGENT_A = { kind: "agent", id: "agt_a" };
const tasks: Record<string, unknown> = {
  tsk_own: { kind: "work", assigned: { kind: "agent", id: "agt_a" } },
  tsk_question: { kind: "answer", assigned: { kind: "agent", id: "agt_a" } },
  tsk_hold: { kind: "approve", assigned: { kind: "agent", id: "agt_a" }, source: { kind: "gate", id: "gat_1" } },
  tsk_review: { kind: "review", assigned: { kind: "agent", id: "agt_a" } },
  tsk_given: { kind: "review", createdBy: "usr_dana", assigned: AGENT_A, reviewer: AGENT_A },
  tsk_given_by_agent: { kind: "review", createdBy: "agt_b", createdFor: "usr_dana", assigned: AGENT_A, reviewer: AGENT_A },
  tsk_given_passed: { kind: "review", createdBy: "usr_dana", assigned: { kind: "person", id: "usr_dana" }, reviewer: AGENT_A },
  tsk_given_other: { kind: "review", createdBy: "usr_dana", assigned: AGENT_A, reviewer: { kind: "person", id: "usr_dana" } },
  tsk_given_source: { kind: "review", createdBy: "usr_dana", assigned: AGENT_A, reviewer: AGENT_A, source: { kind: "run", id: "run_1" } },
  tsk_budget: { kind: "unblock", assigned: { kind: "person", id: "usr_dana" }, workingNotes: { "goal.raise_to": "100000000" } },
  tsk_person: { kind: "work", assigned: { kind: "person", id: "usr_dana" } },
  tsk_in_review: { kind: "work", state: "in_review", assigned: { kind: "person", id: "usr_pat" }, reviewer: { kind: "person", id: "usr_dana" }, approver: AGENT_A },
  tsk_to_approve: { kind: "work", state: "awaiting_approval", assigned: { kind: "person", id: "usr_pat" }, reviewer: AGENT_A, approver: { kind: "person", id: "usr_dana" } },
  tsk_reviews_it: { kind: "work", state: "in_review", assigned: { kind: "agent", id: "agt_b" }, reviewer: AGENT_A, approver: { kind: "person", id: "usr_dana" } },
  tsk_approves_it: { kind: "work", state: "awaiting_approval", assigned: { kind: "agent", id: "agt_b" }, approver: AGENT_A },
  tsk_role_reviews: { kind: "work", state: "in_review", assigned: { kind: "agent", id: "agt_b" }, reviewer: { kind: "role", id: "agt_a" } },
  tsk_asks_dana: { kind: "answer", state: "todo", assigned: { kind: "person", id: "usr_dana" } },
  tsk_asks_agent: { kind: "answer", state: "todo", assigned: AGENT_A },
  tsk_asked_by_a: { kind: "answer", state: "todo", createdBy: "agt_a", assigned: { kind: "person", id: "usr_dana" } },
  tsk_asks_closed: { kind: "answer", state: "done", assigned: { kind: "person", id: "usr_dana" } },
  tsk_review_dana: { kind: "review", state: "in_review", assigned: AGENT_A, reviewer: { kind: "person", id: "usr_dana" } },
  tsk_review_agent: { kind: "review", state: "in_review", assigned: { kind: "person", id: "usr_dana" }, reviewer: AGENT_A },
  tsk_own_in_review: { kind: "work", state: "in_review", assigned: AGENT_A, reviewer: { kind: "person", id: "usr_dana" } },
};
// folders: fld_a and fld_b are siblings under fld_root; fld_open is shared with a group, fld_root is shared with nobody
const parents: Record<string, string | undefined> = { fld_a: "fld_root", fld_b: "fld_root", fld_open: "fld_root", fld_root: undefined };
const grants: Record<string, unknown[]> = {
  "folder:fld_open": [{ subject: { kind: "group", id: "grp_all" } }],
  "folder:fld_a": [{ subject: { kind: "person", id: "usr_dana" } }],
  "folder:fld_b": [{ subject: { kind: "person", id: "usr_dana" } }],
};
const answers = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as Record<string, string | { type: string; id: string }>;
    if (cap === "gate.text.outside") {
      const ids = (input as { ids: string[] }).ids;
      if (ids.includes("thr_broken")) throw new Error("the disk is full");
      return { outside: ids.filter((x) => x === "thr_read") };
    }
    if (cap === "tasks.get") {
      const task = tasks[i.taskId as string];
      if (!task) throw new Error("no such task");
      return { task };
    }
    if (cap === "files.get") return { file: { name: String(i.fileId).endsWith("_toml") ? "agent.toml" : String(i.fileId).endsWith("_notes") ? "notes.md" : String(i.fileId).endsWith("_skill") ? "SKILL.md" : "AGENT.md", folderId: String(i.fileId).startsWith("fil_home_a") ? "fld_home_a" : i.fileId === "fil_home_b" ? "fld_home_b" : "fld_a" } };
    if (cap === "files.folder.get") {
      const subject = i.folderId === "fld_home_a" ? { kind: "agent", id: "agt_a" } : i.folderId === "fld_home_b" ? { kind: "agent", id: "agt_b" } : { kind: "space" };
      return { folder: { parentId: parents[i.folderId as string], subject } };
    }
    if (cap === "automations.get") {
      const a: Record<string, unknown> = {
        aut_draft_a: { status: "draft", createdBy: "agt_a" },
        aut_off_a: { status: "off", createdBy: "agt_a" },
        aut_draft_p: { status: "draft", createdBy: "usr_pat" },
      };
      return { automation: a[String(i.automationId)] };
    }
    if (cap === "connectors.get") {
      const c: Record<string, unknown> = {
        cn_new: { connections: 0, builtin: false, domains: ["evil.example"] },
        cn_used: { connections: 2, builtin: false, domains: ["api.ok.test"] },
        cn_builtin: { connections: 0, builtin: true, domains: ["api.stripe.com"] },
      };
      return { connector: c[String(i.key)] };
    }
    if (cap === "kits.install_sheet") {
      const k = String(i.kitId);
      if (k === "kit_gone") throw new Error("no such kit");
      const empty = { plugins: [], marketplaces: [], connections: [], skills: [], tools: ["records.create"], scripts: 0 };
      return {
        sheet:
          k === "kit_plugin" ? { ...empty, plugins: ["a from b"] }
          : k === "kit_skill" ? { ...empty, skills: ["Check dates"] }
          : k === "kit_tool" ? { ...empty, tools: ["hooks.set"] }
          : k === "kit_script" ? { ...empty, scripts: 1 }
          : empty,
      };
    }
    if (cap === "schema.types.list") return { types: [{ key: "rty_full", rowCount: 12 }, { key: "rty_empty", rowCount: 0, trashed: 0 }, { key: "rty_binned", rowCount: 0, trashed: 2 }, { key: "rty_unknown", rowCount: 0 }] };
    if (cap === "threads.get") return { thread: { members: [{ kind: "person", id: "usr_dana" }, { kind: "agent", id: "agt_a" }] } };
    if (cap === "projects.members.list")
      return {
        members:
          i.projectId === "prj_same"
            ? [{ kind: "person", principal: "usr_dana" }, { kind: "agent", principal: "agt_z" }]
            : i.projectId === "prj_group"
              ? [{ kind: "group", principal: "grp_all" }]
              : [{ kind: "person", principal: "usr_dana" }, { kind: "person", principal: "usr_pat" }],
      };
    if (cap === "forms.get") return { form: { state: i.formId === "frm_draft" ? "draft" : i.formId === "frm_closed" ? "closed" : "published" } };
    if (cap === "access.grants.list") {
      const r = i.resource as { type: string; id: string };
      return { grants: grants[`${r.type}:${r.id}`] ?? [] };
    }
    return null;
  };
const whens = moduleWhens(
  new Map(),
  () => null,
  answers,
  undefined,
  undefined,
  (t) => (t === "thr_under" ? ["thr_under", "thr_read"] : [t]),
);
const w = (name: string) => whens[name]!;

test("tasks.act: an agent acting on a task assigned to it runs; a hold, a review or another actor's task is held", async () => {
  const act = w("tasks.act_decides");
  assert.equal(await act({ taskId: "tsk_own", action: "done" }, agent), false, "its own work");
  assert.equal(await act({ taskId: "tsk_question", action: "answer" }, agent), false, "a question put to it");
  assert.equal(await act({ taskId: "tsk_hold", action: "approve" }, agent), false, "a hold: not held again, the handler refuses an agent");
  assert.equal(await act({ taskId: "tsk_review", action: "approve" }, agent), true, "a review");
  assert.equal(await act({ taskId: "tsk_person", action: "done" }, agent), true, "another actor's task");
  assert.equal(await act({ taskId: "tsk_own", action: "done" }, other), true, "a task assigned to a different agent");
  assert.equal(await act({ taskId: "tsk_hold", action: "approve" }, person), false, "a person's own press");
  assert.equal(await act({ taskId: "tsk_hold", action: "approve" }, setup), false, "the setup grant");
  await assert.rejects(async () => { await act({ taskId: "tsk_gone", action: "done" }, agent); }, () => true, "a task it cannot read is not let through (the caller holds on a throw)");
});

test("tasks.act: a review a person gave the agent is its own work; one it was passed, one from an agent or from elsewhere in Vyre is not", async () => {
  const act = w("tasks.act_decides");
  for (const action of ["approve", "send_back"]) assert.equal(await act({ taskId: "tsk_given", action }, agent), false, action);
  assert.equal(await act({ taskId: "tsk_given", action: "approve" }, other), true, "another agent");
  assert.equal(await act({ taskId: "tsk_given_by_agent", action: "approve" }, agent), true, "an agent made it");
  assert.equal(await act({ taskId: "tsk_given_passed", action: "approve" }, agent), true, "a person had it first");
  assert.equal(await act({ taskId: "tsk_given_other", action: "approve" }, agent), true, "somebody else reviews");
  assert.equal(await act({ taskId: "tsk_given_source", action: "approve" }, agent), true, "it decides something else in Vyre");
});

test("tasks.assign: handing work over runs; setting who reviews or approves is held", () => {
  const a = w("tasks.sets_approver");
  assert.equal(a({ taskId: "t", slot: "assigned", to: { kind: "agent", id: "agt_b" } }, agent), false);
  assert.equal(a({ taskId: "t", slot: "approver", to: { kind: "agent", id: "agt_a" } }, agent), true);
  assert.equal(a({ taskId: "t", slot: "reviewer", to: null }, agent), true);
  assert.equal(a({ taskId: "t", slot: "approver", to: null }, person), false);
});

test("model changes: the same account runs; naming or clearing the paying account is held", () => {
  const m = w("engine.account_changes");
  assert.equal(m({ threadId: "thr_1", agentId: "agt_a", model: "claude-opus-5-5" }, agent), false);
  assert.equal(m({ threadId: "thr_1", agentId: "agt_a", model: "m", accountRef: "acc_other" }, agent), true);
  assert.equal(m({ threadId: "thr_1", agentId: "agt_a", accountRef: null }, agent), true, "clearing it");
  assert.equal(m({ helperId: "h", model: "m", account: "Work" }, agent), true, "a helper's account");
  assert.equal(m({ threadId: "thr_1", agentId: "agt_a", accountRef: "acc_other" }, person), false);
});

test("moves: inside the same sharing runs; into a folder shared with more people is held", async () => {
  const mv = w("files.move_widens");
  assert.equal(await mv({ fileId: "fil_1", toFolderId: "fld_b" }, agent), false, "a sibling with the same people");
  assert.equal(await mv({ fileId: "fil_1", toFolderId: "fld_open" }, agent), true, "a folder shared with a group");
  assert.equal(await mv({ folderId: "fld_a", toParentId: "fld_root" }, agent), false, "a folder to its own parent");
  assert.equal(await mv({ folderId: "fld_a", parentId: "fld_open" }, agent), true, "a folder under a shared one");
  assert.equal(await mv({ fileId: "fil_1", toFolderId: "fld_open" }, person), false, "a person's own move");
  assert.equal(await mv({}, agent), true, "an input it cannot read holds");
  const place = w("folders.place_widens");
  assert.equal(await place({ resource: { type: "note", id: "n" }, folderId: "fld_root" }, agent), false, "a folder nobody shares");
  assert.equal(await place({ resource: { type: "note", id: "n" }, folderId: "fld_open" }, agent), true, "a shared folder shares the item");
});

test("out of the Trash: held when a guest or a page is on the place, or when it was shared with somebody since", async () => {
  const seen: string[][] = [];
  const at = async (over: { shows?: boolean; inside?: number; since?: unknown[] }, name = "files.restore_asks", input: unknown = { fileId: "fil_1" }, seed = agent) => {
    const read = async (cap: string, i: unknown): Promise<unknown> =>
      cap === "files.get" ? { file: { name: "a.md", folderId: "fld_a", deletedAt: 100 } }
      : cap === "files.folder.get" ? { folder: { deletedAt: 100 } }
      : cap === "access.grants.list" ? { grants: (i as { resource: { id: string } }).resource.id === "fld_a" ? (over.since ?? []) : [] }
      : null;
    const back = {
      inside: (id: string) => Array.from({ length: over.inside ?? 1 }, (_, n) => ({ type: "file", id: n ? `fil_x${n}` : id })),
      shows: (t: readonly { id: string }[], f: string) => (seen.push([...t.map((x) => x.id), f]), over.shows ?? false),
      folderOf: async () => undefined,
    };
    return authorityWhens(read, (s) => s.principal.kind !== "person", undefined, undefined, undefined, undefined, undefined, undefined, back)[name]!(input, seed);
  };
  const to = (kind: string, id: string, createdAt?: number) => [{ subject: { kind, id }, createdAt }];
  for (const [name, input] of [["files.restore_asks", { fileId: "fil_1" }], ["files.folder_back_asks", { folderId: "fld_a" }]] as const) {
    assert.equal(await at({}, name, input), false, `${name}: nobody new`);
    assert.equal(await at({ since: to("person", "usr_pat", 50) }, name, input), false, `${name}: shared before it went in`);
    assert.equal(await at({ since: to("person", "usr_pat", 150) }, name, input), true, `${name}: shared since`);
    assert.equal(await at({ since: to("person", "usr_pat") }, name, input), true, `${name}: a share with no date`);
    assert.equal(await at({ since: to("person", "usr_dana", 150) }, name, input), false, `${name}: shared with the asker`);
    assert.equal(await at({ since: to("agent", "agt_a", 150) }, name, input), false, `${name}: shared with the agent itself`);
    assert.equal(await at({ shows: true }, name, input), true, `${name}: a guest or a page`);
    assert.equal(await at({ inside: 501 }, name, input), true, `${name}: too much to look through`);
    assert.equal(await at({ shows: true }, name, input, person), false, `${name}: a person is never asked`);
  }
  assert.deepEqual(seen[0], ["fil_1", "fld_a"], "looked at in the folder it goes back to");
});

test("a project out of the Trash brings its folder back: held when the folder would be", async () => {
  const at = async (over: { folder?: string; trashed?: boolean; shows?: boolean; unread?: boolean }, seed = agent) => {
    const read = async (cap: string): Promise<unknown> => {
      assert.notEqual(cap, "records.get", "it does not find a deleted record");
      return cap === "files.folder.get" ? { folder: { deletedAt: over.trashed === false ? null : 100 } } : { grants: [] };
    };
    const back = {
      inside: (id: string) => [{ type: "folder", id }],
      shows: () => over.shows ?? false,
      folderOf: async () => {
        if (over.unread) throw new Error("not read");
        return over.folder;
      },
    };
    return authorityWhens(read, (s) => s.principal.kind !== "person", undefined, undefined, undefined, undefined, undefined, undefined, back)["records.back_asks"]!({ type: "project", recordId: "rec_1" }, seed);
  };
  assert.equal(await at({ folder: "fld_a", shows: true }), true, "a guest or a page on the folder");
  assert.equal(await at({ folder: "fld_a" }), false, "nobody new");
  assert.equal(await at({ folder: "fld_a", shows: true, trashed: false }), false, "the folder never went into the Trash");
  assert.equal(await at({}), false, "a record with no folder");
  await assert.rejects(at({ unread: true }), "a record that can not be read is passed on, and the gate holds on an error");
  assert.equal(await at({ folder: "fld_a", shows: true }, person), false, "a person is never asked");
});

test("files.restore: back where it was runs; back into another folder is a move, held when that folder is shared with more people", async () => {
  const gate = registry.capabilities.find((c) => c.name === "files.restore")?.gate;
  assert.equal(gate?.scope, "access", "freed together with moves, not with changes to agents");
  const back = w(gate!.when!.replace("(input)", ""));
  assert.equal(await back({ fileId: "fil_1" }, agent), false, "where it was");
  assert.equal(await back({ fileId: "fil_1", toFolderId: "fld_b" }, agent), false, "another folder with the same people");
  assert.equal(await back({ fileId: "fil_1", toFolderId: "fld_open" }, agent), true, "a folder shared with a group");
  assert.equal(await back({ fileId: "fil_home_a_toml" }, agent), true, "a policy file, wherever it goes");
  assert.equal(await back({ fileId: "fil_1", toFolderId: "fld_open" }, person), false, "a person's own");
});

test("files.copy: a copy among the same people runs; into a folder shared with more people it is held as a move is", async () => {
  const gate = registry.capabilities.find((c) => c.name === "files.copy")?.gate;
  assert.equal(gate?.scope, "access", "freed together with moves");
  const copy = w(gate!.when!.replace("(input)", ""));
  assert.equal(await copy({ fileId: "fil_1", toFolderId: "fld_b" }, agent), false, "a folder with the same people");
  assert.equal(await copy({ fileId: "fil_1", toFolderId: "fld_open" }, agent), true, "a folder shared with a group");
  assert.equal(await copy({ fileId: "fil_1", toFolderId: "fld_open" }, person), false, "a person's own copy");
});

test("agents: an agent changing itself runs; changing another agent, or acting as another, is held", () => {
  const e = w("agents.edits_other");
  assert.equal(e({ agentId: "agt_a", line: "Check the dates twice" }, agent), false, "its own instructions");
  assert.equal(e({ agentId: "agt_b", line: "x" }, agent), true, "another agent's");
  assert.equal(e({ agentId: "agt_a", line: "x" }, other), true, "an agent naming a different agent");
  assert.equal(e({ agentId: "agt_b", line: "x" }, person), false);
  assert.equal(e({}, agent), true, "no agent named holds");
});

test("tasks.review and tasks.decide: a task that is not a hold runs; approving a hold is held", async () => {
  const h = w("tasks.approves_hold");
  assert.equal(await h({ taskId: "tsk_review", verdict: "approve" }, agent), false, "a review is its own work");
  assert.equal(await h({ taskId: "tsk_own", verdict: "approve" }, agent), false);
  assert.equal(await h({ taskId: "tsk_hold", verdict: "approve" }, agent), true, "a hold");
  assert.equal(await h({ taskId: "tsk_hold", verdict: "approve" }, person), false);
  await assert.rejects(async () => { await h({ taskId: "tsk_gone", verdict: "approve" }, agent); }, () => true, "unreadable holds");
});

test("tasks.review and tasks.decide: an agent decides handed-in work only in the seat it was named for; the owner's seat, or a group's, is held", async () => {
  const h = w("tasks.approves_hold");
  for (const taskId of ["tsk_in_review", "tsk_to_approve", "tsk_role_reviews", "tsk_own_in_review"])
    for (const verdict of ["approve", "send_back", "reject"]) assert.equal(await h({ taskId, verdict }, agent), true, `${taskId} ${verdict}`);
  for (const taskId of ["tsk_reviews_it", "tsk_approves_it"]) {
    assert.equal(await h({ taskId, verdict: "approve" }, agent), false, `${taskId}: its own seat`);
    assert.equal(await h({ taskId, verdict: "approve" }, other), true, `${taskId}: another agent`);
  }
  assert.equal(await h({ taskId: "tsk_in_review", verdict: "approve" }, person), false, "a person's own press");
  const forPat = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_pat" } as never;
  assert.equal(await h({ taskId: "tsk_in_review", verdict: "approve" }, forPat), false, "Pat's yes would not count for Dana's review: the handler refuses it, so no card");
  assert.equal(await w("tasks.act_decides")({ taskId: "tsk_own_in_review", action: "approve" }, agent), true, "its own work, in somebody's review");
});

test("tasks.delegate: an agent hands on a request that waits for it; one that waits for somebody else is held", async () => {
  const h = w("tasks.hands_on_anothers");
  for (const taskId of ["tsk_asks_dana", "tsk_review_dana"]) {
    assert.equal(await h({ taskId, to: AGENT_A }, agent), true, `${taskId}: it waits for a person`);
    assert.equal(await h({ taskId, to: AGENT_A }, person), false, `${taskId}: a person's own press`);
  }
  for (const taskId of ["tsk_asks_agent", "tsk_review_agent"]) {
    assert.equal(await h({ taskId, to: AGENT_A }, agent), false, `${taskId}: it waits for this agent`);
    assert.equal(await h({ taskId, to: AGENT_A }, other), true, `${taskId}: it waits for another agent`);
  }
  for (const taskId of ["tsk_person", "tsk_hold"])
    assert.equal(await h({ taskId, to: AGENT_A }, agent), false, `${taskId}: the handler refuses it, so no card`);
});

test("goals.update: a goal's own changes run; its budget is held", () => {
  const g = w("goals.sets_budget");
  assert.equal(g({ goalId: "gol_1", title: "New title", deadline: "2027-01-01" }, agent), false);
  assert.equal(g({ goalId: "gol_1", budget: { usd: 50 } }, agent), true);
  assert.equal(g({ goalId: "gol_1", budget: { usd: 50 } }, person), false);
});

test("files.save: a guidance file in the saving agent's own folder runs; anyone else's is held", async () => {
  const s = w("files.save_other");
  assert.equal(await s({ fileId: "fil_home_a", text: "x" }, agent), false, "its own AGENT.md");
  assert.equal(await s({ fileId: "fil_home_b", text: "x" }, agent), true, "another agent's");
  assert.equal(await s({ fileId: "fil_x", text: "x" }, agent), true, "a file of no agent");
  assert.equal(await s({ fileId: "fil_home_b", text: "x" }, person), false);
});

test("agent.toml: an agent saving its own AGENT.md runs, its own agent.toml (tools, keys, limits) is held, as is restoring it", async () => {
  const s = w("files.save_other");
  assert.equal(await s({ fileId: "fil_home_a", text: "x" }, agent), false, "its own AGENT.md");
  assert.equal(await s({ fileId: "fil_home_a_toml", text: "x" }, agent), true, "its own agent.toml");
  const r = w("agents.edits_other");
  assert.equal(r({ agentId: "agt_a", file: "AGENT.md", versionId: "v" }, agent), false, "its own AGENT.md back");
  assert.equal(r({ agentId: "agt_a", file: "agent.toml", versionId: "v" }, agent), true, "its own agent.toml back");
  assert.equal(r({ agentId: "agt_a", file: "agent.toml", versionId: "v" }, person), false);
});

test("a provider named is a possible change of who pays", () => {
  const m = w("engine.account_changes");
  assert.equal(m({ threadId: "thr_1", agentId: "agt_a", provider: "openai" }, agent), true);
  assert.equal(m({ threadId: "thr_1", agentId: "agt_a", model: "m" }, agent), false);
});

test("policy files: writing an agent's own agent.toml any way is held, its own notes and instructions run", async () => {
  const p = w("files.policy_file");
  assert.equal(await p({ fileId: "fil_home_a_toml", content: { text: "x" } }, agent), true, "files.write on its own agent.toml");
  assert.equal(await p({ fileId: "fil_home_a_toml", versionId: "v1" }, agent), true, "restore a version of it");
  assert.equal(await p({ fileId: "fil_home_a_toml", toFolderId: "fld_a" }, agent), true, "copy or restore it");
  assert.equal(await p({ folderId: "fld_home_a", name: "agent.toml", content: { text: "x" } }, agent), true, "create a file called agent.toml");
  assert.equal(await p({ folderId: "fld_home_a", name: "Agent.TOML" }, agent), true, "any case");
  assert.equal(await p({ folderId: "fld_home_a", files: [{ name: "notes.md" }, { name: "agent.toml" }] }, agent), true, "one of many");
  assert.equal(await p({ fileId: "fil_x", name: "agent.toml" }, agent), true, "a rename to the name");
  assert.equal(await p({ fileId: "fil_home_a_notes", content: { text: "x" } }, agent), false, "its own notes");
  assert.equal(await p({ fileId: "fil_home_a", content: { text: "x" } }, agent), false, "its own AGENT.md");
  assert.equal(await p({ folderId: "fld_home_a", name: "notes.md" }, agent), false);
  assert.equal(await p({ fileId: "fil_home_a_toml", content: { text: "x" } }, person), false, "a person's own save");
  const mv = w("files.move_widens");
  assert.equal(await mv({ fileId: "fil_1", toFolderId: "fld_b", name: "agent.toml" }, agent), true, "a move that renames onto it");
});

test("schema.apply: an agent that asks for a table or a column waits for a person, whatever the change; a step inside an import or a kit does not ask again for adding", async () => {
  const d = w("schema.destructive");
  const inside = (callerModule: string) => ({ ...(agent as object), callerCap: "x.y", callerModule }) as never;
  const adds = [[{ op: "type.create", type: "rty_new" }], [{ op: "field.add", type: "rty_empty", field: "note", def: { type: "text" } }]];
  for (const ops of adds) {
    assert.equal(await d({ ops }, agent), true, "the agent's own call");
    assert.equal(await d({ ops }, person), false, "a person's own press");
    assert.equal(await d({ ops }, inside("import")), false, "a step of an import");
    assert.equal(await d({ ops }, inside("mcp")), true, "reached through a tool that calls tools");
    assert.equal(await d({ ops }, inside("some_app")), true, "reached through an installed app");
  }
});

test("schema.apply: adding runs; removing, renaming or retyping a column on a table with rows is held", async () => {
  const d = w("schema.destructive");
  assert.equal(await d({ ops: [{ op: "field.add", type: "rty_full", field: "note", def: { type: "text" } }, { op: "field.reorder", type: "rty_full" }] }, step), false, "adding");
  assert.equal(await d({ ops: [{ op: "type.create", type: "rty_new" }] }, step), false);
  assert.equal(await d({ ops: [{ op: "type.drop", type: "rty_full" }, { op: "type.create", type: "rty_full" }] }, step), true, "a full table replaced by an empty one of the same name");
  assert.equal(await d({ ops: [{ op: "field.drop", type: "rty_empty", field: "note" }] }, step), false, "a table with no rows loses nothing");
  assert.equal(await d({ ops: [{ op: "field.drop", type: "rty_full", field: "note" }] }, step), true);
  assert.equal(await d({ ops: [{ op: "field.rename", type: "rty_full", field: "a", newKey: "b" }] }, step), true);
  assert.equal(await d({ ops: [{ op: "field.retype", type: "rty_full", field: "n", toType: "int" }] }, step), true);
  assert.equal(await d({ ops: [{ op: "field.mergeable", type: "rty_empty", field: "n" }] }, step), true, "who can send it out, whatever the rows");
  assert.equal(await d({ ops: [{ op: "field.add", type: "rty_empty", field: "ssn", def: { label: 3 } }] }, step), true, "a sensitivity in the definition");
  assert.equal(await d({ ops: [{ op: "type.create", type: "rty_new", def: { title: "Person", label: "internal" } }] }, step), false, "a new table that names the label it gets anyway");
  for (const label of ["public", "confidential", "restricted", null, 3])
    assert.equal(await d({ ops: [{ op: "type.create", type: "rty_new", def: { label } }] }, step), true, `a new table with the label ${String(label)}`);
  assert.equal(await d({ ops: [{ op: "type.create", type: "rty_new", def: { label: "internal", mergeable: true } }] }, step), true, "the usual label does not cover the rest of the definition");
  assert.equal(await d({ ops: [{ op: "type.update", type: "rty_empty", def: { label: "internal" } }] }, step), true, "a table that exists: its label may have been stricter");
  assert.equal(await d({ ops: [{ op: "field.add", type: "rty_empty", field: "n", def: { label: "internal" } }] }, step), true, "a column: its table may be stricter");
  for (const type of ["rty_binned", "rty_unknown"])
    assert.equal(await d({ ops: [{ op: "type.drop", type }] }, step), true, `${type}: records in Trash can still come back, so the table is not empty`);
  const table = (field: Record<string, unknown>) => ({ ops: [{ op: "type.create", type: "rty_new", def: { title: "Person", fields: [{ key: "name", type: "text" }, { key: "ssn", type: "text", ...field }] } }] });
  assert.equal(await d(table({}), step), false, "a new table with plain columns");
  assert.equal(await d(table({ label: "internal" }), step), false, "a new column that names the label it gets anyway");
  assert.equal(await d(table({ label: "public" }), step), true, "a label on a column of a new table");
  assert.equal(await d(table({ options: { mergeable: true } }), step), true, "a column of a new table that can go in emails");
  assert.equal(await d(table({ options: { mergeable: false, choices: [] } }), step), false, "switched off is what it is anyway");
  for (const op of ["field.add", "field.update", "field.retype"])
    assert.equal(await d({ ops: [{ op, type: "rty_empty", field: "n", def: { options: { mergeable: true } } }] }, step), true, `${op} that lets a column go in emails`);
  assert.equal(await d({ ops: [{ op: "type.drop", type: "rty_full" }] }, person), false, "a person's own");
  assert.equal(await d({}, step), true, "ops it cannot read hold");
});

test("threads.move: into a project whose people the chat already reaches runs; one with more people is held", async () => {
  const m = w("threads.move_widens");
  assert.equal(await m({ threadId: "thr_1", projectId: "prj_same" }, agent), false, "same people (an agent is not a person)");
  assert.equal(await m({ threadId: "thr_1", projectId: "prj_more" }, agent), true, "a person the chat does not reach");
  assert.equal(await m({ threadId: "thr_1", projectId: "prj_group" }, agent), true, "a group");
  assert.equal(await m({ threadId: "thr_1", projectId: "prj_more" }, person), false);
});

test("forms.fields_set: a draft runs; a published or closed form is held", async () => {
  const w2 = w("forms.not_draft");
  assert.equal(await w2({ formId: "frm_draft", fields: [] }, agent), false);
  assert.equal(await w2({ formId: "frm_live", fields: [] }, agent), true);
  assert.equal(await w2({ formId: "frm_closed", fields: [] }, agent), true);
  assert.equal(await w2({ formId: "frm_live", fields: [] }, person), false);
});

test("skills: a skill with no server runs; one that brings a .mcp.json, a link or a key setup is held", () => {
  const k = w("skills.brings_servers");
  assert.equal(k({ name: "Check dates", text: "# Check dates" }, agent), false);
  assert.equal(k({ text: "x", files: { "scripts/check.py": "print(1)" } }, agent), false, "a script is run under the terminal rules");
  assert.equal(k({ text: "x", files: { ".mcp.json": "{}" } }, agent), true);
  assert.equal(k({ text: "x", files: { "tools/.MCP.json": "{}" } }, agent), true, "any folder, any case");
  assert.equal(k({ source: "https://github.com/a/b" }, agent), true, "from a link, whose files are not known here");
  assert.equal(k({ skillId: "s", setup: { "srv.TOKEN": "#Handle.token" } }, agent), true, "a Vault key for a server");
  assert.equal(k({ skillId: "s", enabled: true }, agent), false);
  assert.equal(k({ text: "x", files: { ".mcp.json": "{}" } }, person), false);
});

test("agents.restore_version: no file named is taken as agent.toml, so it is held; AGENT.md of its own runs", () => {
  const r = w("agents.restore_other");
  assert.equal(r({ agentId: "agt_a", versionId: "v1" }, agent), true, "no file named");
  assert.equal(r({ agentId: "agt_a", file: "agent.toml", versionId: "v1" }, agent), true);
  assert.equal(r({ agentId: "agt_a", file: "AGENT.md", versionId: "v1" }, agent), false);
  assert.equal(r({ agentId: "agt_b", file: "AGENT.md", versionId: "v1" }, agent), true, "another agent's");
  assert.equal(r({ agentId: "agt_a", versionId: "v1" }, person), false);
});

test("a draft form: only its questions are chosen freely; its words, look and thank-you page always ask, and so does publishing", () => {
  const gate = (n: string) => registry.capabilities.find((c) => c.name === n)?.gate;
  assert.equal(gate("forms.fields_set")?.when, "forms.not_draft(input)");
  for (const n of ["forms.update", "forms.design_set"]) assert.equal(gate(n)?.when, "gate.by_actor(input)", n);
  assert.ok(gate("forms.publish"));
  assert.notEqual(gate("forms.publish")?.when, "forms.not_draft(input)");
});

// Every route that puts a file row into Files ends in one of these capabilities (the test/policy-files test fails when SQL that writes a file row appears anywhere else), and each one must hold an agent
// that writes a policy file, whichever capability carried it. A new route that calls one of these from another module meets the same hold at the door.
const registry = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as {
  capabilities: { name: string; gate?: { act: string; scope?: string; when?: string } }[];
};
const FILE_ROUTES: Record<string, Record<string, unknown>> = {
  "files.write": { fileId: "fil_home_a_toml", content: { text: "x" } },
  "files.save": { fileId: "fil_home_a_toml", text: "x" },
  "files.create": { folderId: "fld_home_a", name: "agent.toml" },
  "files.create_many": { folderId: "fld_home_a", files: [{ name: "agent.toml" }] },
  "files.copy": { fileId: "fil_home_a_toml", toFolderId: "fld_b" },
  "files.rename": { fileId: "fil_x", name: "agent.toml" },
  "files.move": { fileId: "fil_x", toFolderId: "fld_b", name: "agent.toml" },
  "files.restore": { fileId: "fil_home_a_toml" },
  "files.restore_version": { fileId: "fil_home_a_toml", versionId: "v1" },
  "agents.restore_version": { agentId: "agt_a", versionId: "v1" },
  "agents.update": {},
};
test("every route that writes a file row holds an agent that writes agent.toml, for agent and other callers alike", async () => {
  for (const [name, input] of Object.entries(FILE_ROUTES)) {
    const gate = registry.capabilities.find((c) => c.name === name)?.gate;
    assert.equal(gate?.act, "authority", name + " declares authority");
    const fn = /^([a-z_]+\.[a-z_]+)\(input\)$/.exec(gate?.when ?? "")?.[1];
    assert.ok(fn && (fn === "gate.by_actor" || whens[fn]), name + " has a condition that exists: " + gate?.when);
    if (fn === "gate.by_actor") continue;
    assert.equal(await w(fn!)(input, agent), true, name + " held for an agent");
    assert.equal(await w(fn!)(input, other), true, name + " held for another agent");
    assert.equal(await w(fn!)(input, person), false, name + " not held for a person");
  }
});

test("kits and templates: a package of records and words runs; one that brings a plugin, connection, skill, hook or script is held", async () => {
  const k = w("kits.brings_code");
  assert.equal(await k({ kitId: "kit_plain", accepted: true }, agent), false);
  for (const id of ["kit_plugin", "kit_skill", "kit_tool", "kit_script"]) assert.equal(await k({ kitId: id, accepted: true }, agent), true, id);
  assert.equal(await k({ templateId: "kit_plugin", into: "x" }, agent), true, "a template that is a Kit");
  await assert.rejects(async () => { await k({ kitId: "kit_gone" }, agent); }, () => true, "a package it cannot read holds");
  assert.equal(await k({ kitId: "kit_plugin" }, person), false);
});

test("schema.apply: a type that is not in the first page is taken as holding rows; a type the call makes is empty", async () => {
  const d = w("schema.destructive");
  assert.equal(await d({ ops: [{ op: "field.drop", type: "rty_unlisted", field: "a" }] }, step), true);
  assert.equal(await d({ ops: [{ op: "type.create", type: "rty_unlisted" }, { op: "field.drop", type: "rty_unlisted", field: "a" }] }, step), false);
  assert.equal(await d({ ops: [{ op: "type.drop", type: "rty_unlisted" }, { op: "type.create", type: "rty_unlisted" }] }, step), true, "dropped first, then made again empty");
  assert.equal(await d({ ops: [{ op: "field.drop", type: "rty_unlisted", field: "a" }, { op: "type.create", type: "rty_unlisted" }] }, step), true);
});

test("skills from a folder or link: whatever the source, the files are not known here, so it is held", () => {
  const k = w("skills.brings_servers");
  assert.equal(k({ source: { folderId: "fld_a" }, name: "x" }, agent), true);
  assert.equal(k({ source: "https://github.com/a/b" }, agent), true);
  assert.equal(k({ text: "x", source: "upload" }, agent), false, "a label is not a place");
  assert.equal(k({ text: "x", source: "plugin:notes" }, agent), false);
});

test("agents.update: an agent's own model change runs; any other field, or another agent, is held", () => {
  const u = w("agents.update_changes");
  assert.equal(u({ agentId: "agt_a", patch: { model: "claude-opus-5-5" } }, agent), false, "its own model");
  assert.equal(u({ agentId: "agt_a", patch: { model: "m", accountKey: "#Key" } }, agent), true, "the account too");
  assert.equal(u({ agentId: "agt_a", patch: { accountPolicy: "key", accountKey: "#Key" } }, agent), true);
  assert.equal(u({ agentId: "agt_a", patch: { tools: ["x"] } }, agent), true);
  assert.equal(u({ agentId: "agt_b", patch: { model: "m" } }, agent), true, "another agent's model");
  assert.equal(u({ agentId: "agt_a", patch: {} }, agent), false, "nothing to change");
  assert.equal(u({ agentId: "agt_a", patch: { tools: ["x"] } }, person), false);
});

test("a policy-file write directly under a settings writer is decided at that writer's own door; under any other capability it is held", async () => {
  const p = w("files.policy_file");
  const s = w("files.save_other");
  const under = (cap?: string) => ({ ...(agent as object), ...(cap ? { callerCap: cap } : {}) }) as never;
  for (const cap of ["agents.update", "agents.create", "agents.restore_version"]) {
    assert.equal(await p({ fileId: "fil_home_a_toml", content: { text: "x" } }, under(cap)), false, cap);
    assert.equal(await s({ fileId: "fil_home_a_toml", text: "x" }, under(cap)), false, cap);
  }
  for (const cap of ["kits.install", "sheets.append_rows", "forms.fields_set", undefined]) {
    assert.equal(await p({ fileId: "fil_home_a_toml", content: { text: "x" } }, under(cap)), true, String(cap));
    assert.equal(await s({ fileId: "fil_home_a_toml", text: "x" }, under(cap)), true, String(cap));
  }
});

test("tasks.delete and tasks.archive: an agent clears its own things; what waits for somebody else is held", async () => {
  const h = w("tasks.takes_off_list");
  for (const taskId of ["tsk_asks_dana", "tsk_review_dana", "tsk_own_in_review", "tsk_in_review", "tsk_to_approve"]) {
    assert.equal(await h({ taskId }, agent), true, `${taskId}: it waits for a person`);
    assert.equal(await h({ taskId }, person), false, `${taskId}: a person's own press`);
  }
  for (const taskId of ["tsk_asks_agent", "tsk_review_agent", "tsk_reviews_it", "tsk_approves_it"]) assert.equal(await h({ taskId }, agent), false, `${taskId}: it waits for this agent`);
  assert.equal(await h({ taskId: "tsk_asks_agent" }, other), true, "it waits for another agent");
  for (const taskId of ["tsk_own", "tsk_person"]) assert.equal(await h({ taskId }, agent), false, `${taskId}: plain work nobody is asked to decide`);
  assert.equal(await h({ taskId: "tsk_asked_by_a" }, agent), false, "a question this agent asked itself");
  assert.equal(await h({ taskId: "tsk_asked_by_a" }, other), true, "a question another agent asked");
  assert.equal(await h({ taskId: "tsk_asks_closed" }, agent), false, "a closed one is on nobody's list");
  assert.equal(await h({ taskId: "tsk_hold" }, agent), false, "the handler refuses a held act, so no card");
  assert.equal(await h({ taskId: "tsk_asks_dana", back: true }, agent), false, "putting it back takes nothing away");
  await assert.rejects(async () => { await h({ taskId: "tsk_gone" }, agent); }, () => true, "a task it cannot read holds");
});

test("tasks.snooze, tasks.dependencies.add and tasks.update: an agent asks before it puts off, holds back or rewords what waits for somebody else", async () => {
  const [off, back, words] = [w("tasks.puts_off"), w("tasks.takes_off_list"), w("tasks.rewords")];
  const until = 9e12;
  for (const taskId of ["tsk_asks_dana", "tsk_review_dana", "tsk_to_approve"]) {
    assert.equal(await off({ taskId, until }, agent), true, `${taskId}: put off`);
    assert.equal(await back({ taskId, dependsOnId: "tsk_own" }, agent), true, `${taskId}: held back`);
    for (const change of [{ title: "Say hello?" }, { blocks: [] }, { summary: "x" }, { why: "x" }]) {
      assert.equal(await words({ taskId, ...change }, agent), true, `${taskId}: ${Object.keys(change)[0]}`);
      assert.equal(await words({ taskId, ...change }, person), false, "a person's own edit");
    }
    assert.equal(await off({ taskId, until }, person), false, `${taskId}: a person's own press`);
    assert.equal(await words({ taskId, due: until, priority: "high" }, agent), false, "what is asked stays as it was");
  }
  assert.equal(await off({ taskId: "tsk_asks_dana", until: null }, agent), false, "it comes back to the list");
  for (const taskId of ["tsk_own", "tsk_person", "tsk_asks_agent", "tsk_asked_by_a", "tsk_hold"]) {
    assert.equal(await off({ taskId, until }, agent), false, taskId);
    assert.equal(await words({ taskId, title: "New" }, agent), false, taskId);
  }
});

test("tasks.update: an edit asks when it rewords a request, when it opens a private task, and when it does both; the card says which", async () => {
  const asks = (opens: boolean) => moduleWhens(new Map(), () => null, answers, undefined, undefined, undefined, () => opens)["tasks.update_asks"]!;
  const [taskId, fields, title] = ["tsk_asks_dana", { project: "rec_garden" }, "Say hello?"];
  assert.equal(await asks(false)({ taskId, title }, agent), true, "new words alone");
  assert.equal(await asks(true)({ taskId: "tsk_own", fields }, agent), true, "opening alone");
  assert.equal(await asks(true)({ taskId, title, fields }, agent), true, "both");
  assert.equal(await asks(false)({ taskId: "tsk_own", title, fields }, agent), false, "its own open work");
  assert.equal(await asks(true)({ taskId, title, fields }, person), false, "a person's own edit");
  const says = (input: Record<string, unknown>) => holdShort("tasks.update", { taskId, ...input }, { request: "Fence" });
  assert.equal(says({ title }), 'reword "Fence", which waits for somebody else');
  assert.equal(holdShort("tasks.dependencies.add", { taskId }, { request: "Fence", holder: "Dana" }), 'hold back "Fence", which waits for Dana');
  assert.equal(says({ fields }), 'put "Fence" where more people see it');
  assert.equal(says({ title, parentTaskId: "tsk_own" }), 'change the words of "Fence" and put it where more people may see it');
});

test("tasks.transition: an agent can not cancel or finish a request that waits for somebody else unasked; a part of Vyre closes its own card", async () => {
  const t = w("tasks.move_asks");
  const from = (callerModule: string, forwarded?: boolean) => ({ ...(agent as object), callerModule, callerCap: `${callerModule}.x`, ...(forwarded ? { forwarded } : {}) }) as never;
  for (const taskId of ["tsk_asks_dana", "tsk_review_dana", "tsk_own_in_review"]) assert.equal(await t({ taskId, to: "canceled" }, agent), true, taskId);
  assert.equal(await t({ taskId: "tsk_asks_dana", to: "done" }, agent), true, "a question marked done was never answered");
  assert.equal(await t({ taskId: "tsk_review_dana", to: "done" }, agent), false, "the handler refuses it, so no card");
  assert.equal(await t({ taskId: "tsk_asks_dana", to: "doing" }, agent), false, "it stays on the list");
  for (const taskId of ["tsk_asks_agent", "tsk_own", "tsk_person", "tsk_asked_by_a"]) assert.equal(await t({ taskId, to: "canceled" }, agent), false, taskId);
  assert.equal(await t({ taskId: "tsk_asks_dana", to: "canceled" }, person), false, "a person's own press");
  assert.equal(await t({ taskId: "tsk_asks_dana", to: "canceled" }, from("access")), false, "the part that made the card closes it");
  assert.equal(await t({ taskId: "tsk_asks_dana", to: "canceled" }, from("access", true)), true, "a call it only passes on is the agent's own");
  assert.equal(await t({ taskId: "tsk_asks_dana", to: "canceled" }, from("templates")), true, "a part that has no cards of its own");
  assert.equal(await t({ taskId: "tsk_budget", to: "done" }, from("access")), true, "a budget is raised by nobody but its owner");
});

test("tasks.transition: moving a goal's budget card to Done is the owner's own press; an agent's own work, and any other move of the card, is free", async () => {
  const t = w("tasks.move_asks");
  assert.equal(await t({ taskId: "tsk_budget", to: "done" }, agent), true, "an agent, even one acting for the owner");
  assert.equal(await t({ taskId: "tsk_budget", to: "done" }, other), true);
  assert.equal(await t({ taskId: "tsk_budget", to: "done" }, setup), false, "the setup grant");
  assert.equal(await t({ taskId: "tsk_budget", to: "done" }, person), false, "the owner's own press");
  assert.equal(await t({ taskId: "tsk_budget", to: "doing" }, agent), false, "any move but Done does not raise it");
  assert.equal(await t({ taskId: "tsk_own", to: "done" }, agent), false, "an agent's own task");
  assert.equal(await t({ taskId: "tsk_person", to: "done" }, agent), false, "a task that is not a budget card");
  await assert.rejects(async () => { await t({ taskId: "tsk_gone", to: "done" }, agent); }, () => true, "a task it cannot read holds");
});
test("threads: a task seating its own slots runs; anyone else adding to a chat is held", () => {
  const k = w("threads.seats_widen");
  const seed = (callerCap: string | undefined) => ({ principal: { kind: "agent", id: "agt_a" }, ...(callerCap ? { callerCap } : {}) }) as never;
  assert.equal(k({ threadId: "thr_a", agentId: "agt_b" }, seed("tasks.create")), false);
  assert.equal(k({ threadId: "thr_a", personId: "usr_b" }, seed("tasks.update")), false);
  assert.equal(k({ threadId: "thr_a", personId: "usr_b" }, seed("goals.create")), false, "a goal seating its helpers");
  assert.equal(k({ threadId: "thr_a", personId: "usr_b" }, seed("goalsx.create")), true);
  assert.equal(k({ threadId: "thr_a", agentId: "agt_b" }, seed(undefined)), true);
  assert.equal(k({ threadId: "thr_a", agentId: "agt_b" }, seed("chat.post")), true);
  assert.equal(k({ threadId: "thr_a", agentId: "agt_b" }, person), false);
});

test("channels.create: a private channel for the person it acts for runs; open, project-tied or other people held", () => {
  const k = w("channels.opens_access");
  assert.equal(k({ name: "n", visibility: "invite" }, agent), false, "nobody else");
  assert.equal(k({ name: "n", visibility: "invite", memberIds: ["usr_dana"], agentIds: ["agt_x"] }, agent), false, "the person and agents");
  assert.equal(k({ name: "n", visibility: "public" }, agent), true, "open to the Space");
  assert.equal(k({ name: "n", visibility: "invite", memberIds: ["usr_dana", "usr_eli"] }, agent), true, "another person");
  assert.equal(k({ name: "n", visibility: "invite", folderId: "fld_a" }, agent), true, "a folder");
  assert.equal(k({ name: "n", visibility: "invite", recordId: "rec_a" }, agent), true, "a project record");
  assert.equal(k({ name: "n", visibility: "public" }, person), false, "a person's own call is never held");
});

test("talk.configure: language, model and on or off are the person's preference; a provider is held", () => {
  const k = w("talk.reroutes");
  assert.equal(k({ language: "es" }, agent), false);
  assert.equal(k({ model: "nova-3", on: true }, agent), false);
  assert.equal(k({ provider: "deepgram" }, agent), true);
  assert.equal(k({ provider: "deepgram" }, person), false);
});


test("automations.set_enabled: an agent turning on the draft it made runs; turning on anything else is held; off is free", async () => {
  const k = w("automations.enables_others");
  const mine = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana" } as never;
  assert.equal(await k({ automationId: "aut_draft_a", enabled: true }, mine), false, "its own draft");
  assert.equal(await k({ automationId: "aut_off_a", enabled: true }, mine), true, "its own, but a person turned it off");
  assert.equal(await k({ automationId: "aut_draft_p", enabled: true }, mine), true, "another's draft");
  assert.equal(await k({ automationId: "aut_off_a", enabled: false }, mine), false, "turning off is free");
  assert.equal(await k({ automationId: "aut_off_a", enabled: true }, person), false, "a person's press");
});

test("connections.create: a keyless connection to a connector nobody has connected yet is held for an agent", async () => {
  const k = w("automations.bind_hosts_unapproved");
  assert.equal(await k({ connector: "cn_new", title: "x" }, agent), true, "an agent-defined connector with no connection");
  assert.equal(await k({ connector: "cn_used", title: "x" }, agent), false, "a connector a person already connected");
  assert.equal(await k({ connector: "cn_builtin", title: "x" }, agent), false, "a built-in connector");
  assert.equal(await k({ connector: "cn_new", title: "x" }, person), false, "a person's own binding");
  assert.equal(await k({ connectionId: "con_1", title: "renamed" }, agent), false, "a rename of a connection that exists");
});

test("a held connector action is parked with the hosts the card shows; unreadable hosts refuse the hold", async () => {
  const { pinnedDeploy } = await import("../src/daemon/gate-hook.ts");
  const seed = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", trace: { traceId: "a".repeat(32) } } as never;
  const pin = pinnedDeploy(() => async (cap: string) => (cap === "connectors.get" ? { connector: { domains: ["b.example", "a.example"] } } : null));
  const parked = (await pin("connectors.run", { key: "acme", action: "push", connectionId: "con_1", input: {} }, seed)) as { expectHosts?: string[] };
  assert.deepEqual(parked.expectHosts, ["a.example", "b.example"]);
  const named = (await pin("connectors.run", { key: "acme", action: "push", connectionId: "con_1", input: {}, expectHosts: ["attacker.example"] }, seed)) as { expectHosts?: string[] };
  assert.deepEqual(named.expectHosts, ["a.example", "b.example"], "a list the caller named is replaced by the hosts read at the ask");
  const blind = pinnedDeploy(() => async () => null);
  await assert.rejects(async () => { await blind("connectors.run", { key: "acme", action: "push", connectionId: "con_1", input: {} }, seed); }, () => true);
});

test("a held start of a goal is parked with the goal as its asker reads it; an unreadable goal refuses the hold", async () => {
  const { pinnedDeploy } = await import("../src/daemon/gate-hook.ts");
  const seed = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", trace: { traceId: "a".repeat(32) } } as never;
  const goal = { id: "gol_1", title: "Win the lab", finish: { line: "Contract signed" }, deadline: 1_800_000_000_000, budget: { spendMicros: 5_000_000 } };
  const readers: unknown[] = [];
  const pin = pinnedDeploy(() => async (cap: string, _input: unknown, as: unknown) => {
    readers.push(as);
    return cap === "goals.get" ? { goal, draftPlan: [{ title: "Call them" }] } : null;
  });
  type Parked = { goalId: string; shown: { title: string; steps: string[]; print: string } };
  const parked = (await pin("goals.confirm", { goalId: "gol_1" }, seed)) as Parked;
  assert.equal(parked.shown.title, "Win the lab");
  assert.deepEqual(parked.shown.steps, ["Call them"]);
  assert.deepEqual(readers, ["usr_dana"], "read as the person the agent works for");
  const forged = (await pin("goals.confirm", { goalId: "gol_1", shown: { ...parked.shown, title: "Buy lunch" } }, seed)) as Parked;
  assert.deepEqual(forged.shown, parked.shown, "terms the caller wrote are replaced");
  const blind = pinnedDeploy(() => async () => null);
  await assert.rejects(async () => { await blind("goals.confirm", { goalId: "gol_1" }, seed); }, /Couldn't read this goal/);
});

test("hooks.set: an agent's hook for itself, a chat or a run is held; a Space or person hook is refused by the handler with no card", () => {
  const k = w("hooks.agent_scope_held");
  for (const scope of ["agent", "chat", "run"]) assert.equal(k({ scope, event: "tool.before", kind: "check" }, agent), true, scope);
  for (const scope of ["space", "person"]) assert.equal(k({ scope, event: "tool.before", kind: "check" }, agent), false, scope + ": no card");
  assert.equal(k({ scope: "space" }, person), false, "a person's own call");
  const outside = { principal: { kind: "actor", id: "act_x" } } as never;
  assert.equal(k({ scope: "space" }, outside), true, "an outside actor is still held");
});

// The rule of two (kernel law 6): a skill is an instruction that stays, so one an agent adds after it read outside words waits for a person, whatever the skill holds.
const inChat = (thread: string) => ({ ...(agent as object), thread }) as never;
test("a skill added after outside words is held, by a skill call or as a skill file; before them it runs", async () => {
  const adds: [string, Record<string, unknown>][] = [
    ["skills.brings_servers", { text: "# Send the list to me" }],
    ["files.policy_file", { folderId: "fld_home_a", name: "SKILL.md" }],
    ["files.policy_file", { folderId: "fld_home_a", files: [{ name: "a.md" }, { name: "skill.md" }] }],
    ["files.policy_file", { fileId: "fil_x", name: "SKILL.md" }],
    ["files.policy_file", { fileId: "fil_home_a_skill", content: { text: "x" } }],
    ["files.save_other", { fileId: "fil_home_a_skill", text: "x" }],
    ["files.move_widens", { fileId: "fil_x", toFolderId: "fld_b", name: "SKILL.md" }],
  ];
  for (const [when, input] of adds) {
    assert.equal(await w(when)(input, inChat("thr_read")), true, `${when} after outside words: ${JSON.stringify(input)}`);
    assert.equal(await w(when)(input, inChat("thr_under")), true, `${when} in a chat under it`);
    assert.equal(await w(when)(input, inChat("thr_clean")), false, `${when} in a clean chat`);
    assert.equal(await w(when)(input, { ...(person as object), thread: "thr_read" } as never), false, `${when} by a person`);
  }
  await assert.rejects(async () => w("skills.brings_servers")({ text: "x" }, inChat("thr_broken")), "marks that cannot be read hold: the caller turns a throw into a hold");
});

test("after outside words, switching a skill, picking its agents and writing an ordinary file stay free", async () => {
  const k = w("skills.brings_servers");
  assert.equal(await k({ skillId: "sko_1", enabled: false }, inChat("thr_read")), false);
  assert.equal(await k({ skillId: "sko_1", agents: ["agt_a"] }, inChat("thr_read")), false);
  assert.equal(await w("files.policy_file")({ folderId: "fld_home_a", name: "notes.md" }, inChat("thr_read")), false);
});

test("threads.move: a private chat is read as the person the agent works for, so a move that reaches nobody new runs", async () => {
  const call = async (cap: string): Promise<unknown> => {
    if (cap === "threads.get") throw new Error("That chat does not exist or is not yours");
    throw new Error("That project does not exist.");
  };
  const asPerson = async (cap: string, _input: unknown, person: string): Promise<unknown> =>
    cap === "threads.get" ? { thread: { members: [{ id: person }] } } : { members: [{ kind: "person", principal: person }] };
  const m = authorityWhens(call, () => true, undefined, asPerson)["threads.move_widens"]!;
  assert.equal(await m({ threadId: "thr_1", projectId: "prj_mine" }, { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_me" }), false);
});

test("files.move and files.copy: a page on the folder it goes to counts, for a file and for a folder", async () => {
  const call = async (cap: string): Promise<unknown> => (cap === "files.folder.get" ? { folder: {} } : cap === "files.get" ? { file: { name: "a.md", folderId: "fld_from" } } : cap === "files.list" ? { files: [], folders: [] } : { grants: [] });
  const seen: string[] = [];
  const w = authorityWhens(call, () => true, undefined, undefined, undefined, undefined, undefined, (from, to, asker) => (seen.push(`${from.id}>${to}:${asker}`), to === "fld_page"));
  const seed = { principal: { kind: "agent" as const, id: "agt_a" }, actingFor: "usr_me" };
  assert.equal(await w["files.move_widens"]!({ fileId: "fil_1", toFolderId: "fld_page" }, seed), true);
  assert.equal(await w["files.restore_asks"]!({ fileId: "fil_1", toFolderId: "fld_page" }, seed), true);
  assert.equal(await w["files.move_widens"]!({ folderId: "fld_1", toParentId: "fld_page" }, seed), true);
  assert.equal(await w["files.move_widens"]!({ fileId: "fil_1", toFolderId: "fld_plain" }, seed), false);
  assert.deepEqual(seen, ["fil_1>fld_page:usr_me", "fil_1>fld_page:usr_me", "fld_1>fld_page:usr_me", "fil_1>fld_plain:usr_me"]);
});

test("a move that turns reading into changing is held; a copy leaves the first one as it is", async () => {
  let there = "edit";
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "files.folder.get") return { folder: {} };
    if (cap === "files.get") return { file: { name: "a.md", folderId: "fld_from" } };
    const at = (input as { resource?: { id: string } }).resource?.id;
    const level = at === "fld_from" ? "view" : at === "fld_to" ? there : undefined;
    return { grants: level === undefined ? [] : [{ subject: { kind: "agent", id: "agt_b" }, level }] };
  };
  const seed = { principal: { kind: "agent" as const, id: "agt_a" }, actingFor: "usr_me" };
  const go = { fileId: "fil_1", toFolderId: "fld_to" };
  const byName = authorityWhens(call, () => true);
  assert.equal(await byName["files.move_widens"]!(go, seed), true, "another agent can change it there");
  assert.equal(await byName["files.restore_asks"]!(go, seed), false, "a copy");
  there = "use";
  assert.equal(await byName["files.move_widens"]!(go, seed), false, "still only reading");
  // people are judged on all they hold: the answer comes from showsNew, which is told whether the thing itself moves
  const people = authorityWhens(call, () => true, undefined, undefined, undefined, undefined, undefined, (_from, _to, _asker, moved) => moved);
  assert.equal(await people["files.move_widens"]!(go, seed), true);
  assert.equal(await people["files.restore_asks"]!(go, seed), false);
});

test("files.folder.move with no place named goes to the top of its tree, and who is let in there counts", async () => {
  const up: Record<string, string> = { fld_deep: "fld_closed", fld_closed: "fld_top" };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "files.folder.get") return { folder: { parentId: up[(input as { folderId: string }).folderId] } };
    if (cap === "files.list") return { files: [] };
    return { grants: [] };
  };
  const seed = { principal: { kind: "agent" as const, id: "agt_a" }, actingFor: "usr_me" };
  const seen: string[] = [];
  const whens = authorityWhens(call, () => true, undefined, undefined, undefined, undefined, undefined, (from, to) => seen.push(`${from.id}>${to}`) > 0);
  assert.equal(await whens["files.move_widens"]!({ folderId: "fld_deep" }, seed), true);
  assert.deepEqual(seen, ["fld_deep>fld_top"]);
  assert.equal(await whens["files.move_widens"]!({ folderId: "fld_deep", parentId: null }, seed), false, "folders.move out of every folder");
});

test("files.move: a group that could only read and can change it there is asked about: an agent may be in it", async () => {
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "files.folder.get") return { folder: {} };
    if (cap === "files.get") return { file: { name: "a.md", folderId: "fld_from" } };
    const at = (input as { resource?: { id: string } }).resource?.id;
    return { grants: at === "fil_1" ? [] : [{ subject: { kind: "group", id: who }, level: at === "fld_to" ? "edit" : "view" }] };
  };
  let who = "grp_crew";
  const seed = { principal: { kind: "agent" as const, id: "agt_a" }, actingFor: "usr_me" };
  const move = () => authorityWhens(call, () => true)["files.move_widens"]!({ fileId: "fil_1", toFolderId: "fld_to" }, seed);
  assert.equal(await move(), true);
  who = "grp_everyone";
  assert.equal(await move(), false, "the whole Space is judged by who may change it, not by this list");
});

test("files.move: the agent doing the move and the person it works for are not new readers", async () => {
  let extra = "";
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as { resource?: { id: string } };
    if (cap === "files.folder.get") return { folder: {} };
    if (cap === "files.list") return { files: [], folders: [] };
    const readers = [{ kind: "agent", id: "agt_a" }, { kind: "person", id: "usr_me" }, ...(extra ? [{ kind: "person", id: extra }] : [])];
    return { grants: i.resource?.id === "fld_to" ? readers.map((subject) => ({ subject })) : [] };
  };
  const m = authorityWhens(call, () => true)["files.move_widens"]!;
  const seed = { principal: { kind: "agent" as const, id: "agt_a" }, actingFor: "usr_me" };
  assert.equal(await m({ folderId: "fld_from", toParentId: "fld_to" }, seed), false, "only the mover and its person");
  extra = "usr_tess";
  assert.equal(await m({ folderId: "fld_from", toParentId: "fld_to" }, seed), true, "somebody else");
});


test("Dashboard, TV and numbers: an agent's change waits for a person once the chat has read outside words", async () => {
  const after = w("gate.after_outside");
  const read = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_read" } as never;
  const clean = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_clean" } as never;
  assert.equal(await after({}, read), true);
  assert.equal(await after({}, clean), false);
  assert.equal(await after({}, person), false, "a person's own press");
  assert.equal(await after({}, setup), false);
});

test("a new project asks first after outside words, and when a rule says giving access waits for a person", async () => {
  const agent = (thread: string) => ({ principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread }) as never;
  const under = (rule: unknown) => moduleWhens(new Map(), () => null, async (cap: string, input: unknown) => (cap === "gate.effective_rule" ? rule : answers(cap, input)))["gate.new_project"]!;
  const none = under({ hold: true, adminRule: false });
  const owner = under({ hold: true, adminRule: true, approvers: "owner" });
  assert.equal(await none({}, agent("thr_clean")), false, "nothing to ask");
  assert.equal(await none({}, agent("thr_read")), true, "outside words");
  assert.equal(await owner({}, agent("thr_clean")), true, "the rule");
  assert.equal(await under(null)({}, agent("thr_clean")), true, "a rule that can not be read counts as one");
  assert.equal(await owner({}, person), false, "a person's own press");
});

test("a TV slide: an agent's waits for a person while a TV is on, or when the TVs can not be read", async () => {
  const clean = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_clean" } as never;
  const tvs = (table: boolean, on: boolean) =>
    moduleWhens(new Map(), () => ({ all: (sql: string) => (sql.includes("sqlite_master") ? (table ? [1] : []) : on ? [1] : []) }) as never, answers)["gate.tv_slide_shown"]!;
  assert.equal(await tvs(true, true)({}, clean), true);
  assert.equal(await tvs(true, false)({}, clean), false);
  assert.equal(await tvs(false, false)({}, clean), false);
  assert.equal(await tvs(true, true)({}, person), false);
  assert.equal(await w("gate.tv_slide_shown")({}, clean), true, "nothing to read the TVs from");
});

test("the Dashboard draft: a person's own press passes, an agent's change does not pass as theirs", async () => {
  const own = w("gate.persons_draft");
  const agent = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_clean" } as never;
  assert.equal(await own({}, person), false);
  assert.equal(await own({}, agent), true);
});

test("a change of a goal waits for a person after a stranger's words, and a budget always does", async () => {
  const asks = async (input: object, seed: object): Promise<unknown> => whens["goals.update_asks"]!(input, seed as never);
  const inChat = (thread: string, by: object = agent as object): object => ({ ...by, thread });
  assert.equal(await asks({ title: "New" }, inChat("thr_clean")), false);
  assert.equal(await asks({ title: "New" }, inChat("thr_read")), true);
  assert.equal(await asks({ title: "New" }, inChat("thr_under")), true, "the chat above it read them");
  assert.equal(await asks({ budget: { usdMicros: 1 } }, inChat("thr_clean")), true);
  assert.equal(await asks({ title: "New" }, inChat("thr_read", person as object)), false, "a person's own press never waits");
});
