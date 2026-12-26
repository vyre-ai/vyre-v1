// Auto does what stays in the Space and can be put back, and Vyre's own follow-up steps, without a question. Every limit on that list has a test here that fails without it.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook } from "../src/daemon/gate-hook.ts";
import type { CtxSeed } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({
    v: 1,
    name,
    effects: "write",
    gate:
      name.endsWith(".delete") || name === "channels.archive"
        ? { act: "delete" }
        : { act: "authority", scope: "agents" },
  }) as unknown as CapabilityDef;
const agent: CtxSeed = {
  space: "spc_1",
  principal: { kind: "agent", id: "agt_a" },
  actingFor: "usr_p",
  thread: "thr_1",
  chatMode: "auto",
};
const from = (callerModule: string, callerCap: string): CtxSeed => ({ ...agent, depth: 1, callerModule, callerCap });

interface World {
  adminRule?: boolean;
  outside?: boolean;
  file?: string;
  noReads?: boolean;
  rows?: number;
  trashed?: number | null;
  madeBy?: string;
  audience?: string;
}
const hook = (w: World = {}) =>
  createGateHook({
    call: async (c: string, i: { outside?: unknown; bin?: unknown }) =>
      c === "gate.effective_rule"
        ? { hold: true, ...(w.adminRule ? { adminRule: true } : {}) }
        : { granted: i.bin !== undefined || (i.outside !== undefined && !w.outside) },
    ...(w.noReads
      ? {}
      : {
          asPerson: async (c: string, _i: unknown, person: string) => {
            assert.equal(person, "usr_p", "read as the person the agent works for");
            if (c === "files.get") {
              if (w.file === undefined) throw new Error("not found");
              return { file: { name: w.file } };
            }
            if (c === "schema.map")
              return {
                nodes: [
                  { type: "org", title: "Org", rowCount: 7 },
                  {
                    type: "person",
                    title: "Person",
                    rowCount: w.rows ?? 0,
                    ...(w.trashed === null ? {} : { trashed: w.trashed ?? 0 }),
                    madeBy: w.madeBy ?? "agt_a",
                  },
                ],
                edges: [],
              };
            // Fathom is on Vyre own list, so its connect card is free
            if (c === "connectors.for_service") return { found: true, connector: { builtin: true } };
            if (c === "access.shares_of") return { audience: w.audience ?? "space" };
            if (c === "vault.folders.list")
              return {
                folders: [
                  { id: "vfd_mine", scope: "mine", owner: "usr_p" },
                  { id: "vfd_other", scope: "mine", owner: "usr_q" },
                  { id: "vfd_shared", scope: "shared", owner: "usr_p" },
                ],
              };
            return { agentId: "agt_assistant" };
          },
        }),
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
const asks = async (name: string, input: unknown, seed: CtxSeed = agent, w: World = {}): Promise<boolean> =>
  (await hook(w).applies(cap(name), input, seed)) !== null;

const key = {
  folderId: "vfd_mine",
  name: "Fathom",
  kind: "api_key",
  fields: [{ key: "api_key", value: "fake", secret: true }],
  idempotencyKey: "k",
};
const DIRECT: [string, Record<string, unknown>][] = [
  ["vault.connect", { service: "Fathom", reason: "to read the calls", idempotencyKey: "k" }],
  ["vault.folders.create", { name: "Clients", scope: "mine" }],
  ["channels.update", { channelId: "chn_1", topic: "Launch" }],
  ["vault.item.put", key],
  ["channels.archive", { channelId: "chn_1" }],
  ["records.delete", { type: "lead", recordId: "rec_1" }],
  ["automations.delete", { automationId: "aut_1" }],
  ["files.delete", { fileId: "fil_1" }],
];
const wake = {
  owner: { kind: "agent_routine", id: "rtn_1" },
  cap: "agents.routine.fire",
  input: { routineId: "rtn_1" },
  when: { cron: "0 9 * * *", tz: "UTC" },
  kind: "routine",
  person: "usr_p",
  agentId: "agt_a",
  ifMissed: "run_once",
  maxAttempts: 3,
  idempotencyKey: "routine-wake:rtn_1",
};
const chat = {
  name: "Site",
  visibility: "invite",
  recordId: "rec_1",
  folderId: "fld_1",
  memberIds: ["usr_p"],
  agentIds: ["agt_a", "agt_assistant"],
  leadAgentId: "agt_assistant",
};
const follows = { resource: { type: "folder", id: "fld_1" }, follows: "rec_1" };
const helper = { name: "Ada", role: "reads the docs", computer: false, threadId: "thr_1", idempotencyKey: "k" };
const born = { name: "Ada", role: "reads the docs", computer: false, projectId: "prj_1", idempotencyKey: "k" };
const mate = { projectId: "prj_1", name: "Ada", role: "member", brief: "reads the docs", idempotencyKey: "k" };
const closes = { resource: { type: "record_type", id: "person" }, audience: "added", idempotencyKey: "k" };
const FOLLOW: [string, Record<string, unknown>, CtxSeed][] = [
  ["scheduler.schedule", wake, from("agents", "agents.routine.save")],
  ["access.audience_set", follows, from("projects", "projects.create")],
  ["channels.create", chat, from("projects", "projects.create")],
  ["agents.create", helper, from("engine", "engine.crew.start")],
  ["projects.teammates.create", mate, from("engine", "engine.crew.start")],
  ["agents.create", born, from("projects", "projects.teammates.create")],
  ["access.audience_set", closes, from("connectors", "sync_specs.apply")],
  [
    "gate.grants.set",
    { automationId: "aut_1", defHash: "h", press: "save", steps: [] },
    from("automations", "automations.update"),
  ],
];
const ALL: [string, Record<string, unknown>, CtxSeed][] = [
  ...DIRECT.map(([n, i]): [string, Record<string, unknown>, CtxSeed] => [n, i, agent]),
  ...FOLLOW,
];
const world: World = { file: "notes.md" };

test("Auto and Never ask do everything on the list without a question", async () => {
  for (const [n, i, s] of ALL) {
    assert.equal(await asks(n, i, s, world), false, n);
    assert.equal(await asks(n, i, { ...s, chatMode: "never" }, world), false, `${n} in Never ask`);
  }
});

test("everything on the list still asks: in Ask first and Plan, with no mode, for a step, with nobody behind the agent, outside a chat, and for a caller that is not an agent", async () => {
  for (const [n, i, s] of ALL) {
    const others: [string, CtxSeed][] = [
      ["ask", { ...s, chatMode: "ask" }],
      ["plan", { ...s, chatMode: "plan" }],
      ["no mode", { ...s, chatMode: undefined }],
      ["step", { ...s, step: { automationId: "aut_1", defHash: "h", nodeId: "n" } as never }],
      ["nobody", { ...s, actingFor: undefined }],
      ["not a person", { ...s, actingFor: "agt_b" }],
      ["no chat", { ...s, thread: undefined }],
      ["outside actor", { ...s, principal: { kind: "actor", id: "agt_a" } }],
    ];
    // an import that was asked about as a whole has its own test below
    for (const [why, seed] of others) if (i !== closes || why !== "ask") assert.equal(await asks(n, i, seed, world), true, `${n}: ${why}`);
  }
});

test("a rule somebody wrote, or outside words in the chat, and everything on the list asks", async () => {
  for (const [n, i, s] of ALL) {
    assert.equal(await asks(n, i, s, { ...world, adminRule: true }), true, `${n}: a rule`);
    // the one step that only hides a new table has its own test below
    if (i !== closes) assert.equal(await asks(n, i, s, { ...world, outside: true }), true, `${n}: outside words`);
  }
});

test("what has no way back, and what is not on the list, asks", async () => {
  for (const n of [
    "schema.apply",
    "projects.teammates.create",
    "access.audience_set",
    "forms.delete",
    "sites.delete",
    "calendar.delete_event",
    "vault.folders.delete",
    "settings.set",
    "automations.set_enabled",
    "vault.share",
    "agents.create",
    "scheduler.schedule",
    "gate.grants.set",
    "channels.create",
  ])
    for (const chatMode of ["auto", "never"] as const)
      assert.equal(await asks(n, {}, { ...agent, chatMode }, world), true, `${n} in ${chatMode}`);
});

test("a delete or a card that another capability makes on the way is not the agent's own, and asks", async () => {
  for (const [n, i] of DIRECT) assert.equal(await asks(n, i, from("someapp", "someapp.clean"), world), true, n);
});

test("a follow-up step counts only from the very capability of the very module that makes it", async () => {
  for (const [n, i, s] of FOLLOW) {
    assert.equal(await asks(n, i, { ...s, callerModule: "someapp" }, world), true, `${n}: another module`);
    assert.equal(await asks(n, i, { ...s, callerModule: undefined }, world), true, `${n}: no module`);
    if (n !== "gate.grants.set")
      assert.equal(await asks(n, i, { ...s, callerCap: "x.y" }, world), true, `${n}: another capability`);
  }
});

test("a follow-up step with anything else in it asks", async () => {
  const [w, a, c, h, m, b] = FOLLOW.map((x) => x[2]) as [CtxSeed, CtxSeed, CtxSeed, CtxSeed, CtxSeed, CtxSeed];
  const bad: [string, unknown, CtxSeed][] = [
    ["scheduler.schedule", { ...wake, cap: "mail.send" }, w],
    ["scheduler.schedule", { ...wake, kind: "job" }, w],
    ["scheduler.schedule", { ...wake, owner: { kind: "automation", id: "rtn_1" } }, w],
    ["scheduler.schedule", { ...wake, input: { routineId: "rtn_other" } }, w],
    ["scheduler.schedule", { ...wake, input: { routineId: "rtn_1", more: 1 } }, w],
    ["scheduler.schedule", { ...wake, agentId: "agt_b" }, w],
    ["scheduler.schedule", { ...wake, person: "usr_q" }, w],
    ["scheduler.schedule", { ...wake, principal: "usr_p" }, w],
    ["channels.create", { ...chat, visibility: "public" }, c],
    ["channels.create", { ...chat, memberIds: ["usr_p", "usr_q"] }, c],
    ["channels.create", { ...chat, agentIds: ["agt_a", "agt_other"] }, c],
    ["channels.create", { ...chat, leadAgentId: "agt_other" }, c],
    ["channels.create", { ...chat, guests: ["x@y.z"] }, c],
    ["agents.create", { ...helper, computer: true }, h],
    ["agents.create", { ...helper, computer: undefined }, h],
    ["agents.create", { ...helper, threadId: undefined }, h],
    ["agents.create", { ...helper, threadId: "thr_2" }, h],
    ["agents.create", { ...born }, h],
    ["agents.create", { ...born, projectId: undefined }, b],
    ["agents.create", { ...born, model: "x" }, b],
    ["access.audience_set", { ...follows, audience: "space" }, a],
    ["access.audience_set", { ...follows, resource: { type: "folder", id: "fld_1", deep: true } }, a],
    ["access.audience_set", { ...follows, resource: { type: "vault_folder", id: "fld_1" } }, a],
    ["access.audience_set", { ...follows, resource: { type: "folder", id: "vfd_1" } }, a],
    ["access.audience_set", { ...follows, follows: "chn_1" }, a],
    ["access.audience_set", { resource: follows.resource }, a],
    ["agents.create", { ...helper, tools: { allowed: ["*"], denied: [] } }, h],
    ["projects.teammates.create", { ...mate, role: "lead" }, m],
    ["projects.teammates.create", { ...mate, limits: {} }, m],
  ];
  for (const [n, i, s] of bad) assert.equal(await asks(n, i, s, world), true, `${n} ${JSON.stringify(i)}`);
});

test("an import closes its new tables by itself, and asks when that opens one, when people use it already, or when it cannot be looked up", async () => {
  const by = from("connectors", "sync_specs.apply");
  const set = (more: Record<string, unknown>, w: World = {}): Promise<boolean> =>
    asks("access.audience_set", { ...closes, ...more }, by, w);
  assert.equal(await set({ audience: "me" }), false, "only the person");
  assert.equal(await set({ audience: "space" }), true, "open to everyone");
  assert.equal(await set({ audience: undefined }), true, "no audience named");
  assert.equal(await set({ exporters: ["usr_q"] }), true, "anything else in it");
  assert.equal(await set({ resource: { type: "folder", id: "person" } }), true, "not a table");
  assert.equal(await set({ resource: { ...closes.resource, deep: true } }), true, "more about the table");
  assert.equal(await set({}, { rows: 1 }), true, "it holds records");
  assert.equal(await set({}, { trashed: 1 }), true, "its records are in Trash and can come back");
  assert.equal(await set({}, { trashed: null }), true, "nobody could count its Trash");
  assert.equal(await set({}, { madeBy: "usr_p" }), true, "an empty table somebody else made");
  assert.equal(await set({ resource: { type: "record_type", id: "gone" } }), true, "a table nobody can find");
  assert.equal(await set({}, { audience: "me" }), true, "closed further already, so this opens it");
  assert.equal(await set({}, { noReads: true }), true, "nothing to read it with");
});

test("a yes to the whole import covers closing the tables it makes, and nothing else", async () => {
  const by = from("connectors", "sync_specs.apply");
  const set = (seed: Partial<CtxSeed>, more: Record<string, unknown> = {}, w: World = {}): Promise<boolean> =>
    asks("access.audience_set", { ...closes, ...more }, { ...by, chatMode: undefined, ...seed }, w);
  const yes = { approvedBy: by.actingFor };
  assert.equal(await set({ chatMode: "ask" }), false, "Ask first");
  assert.equal(await set(yes), false, "after the person's yes");
  assert.equal(await set({}), true, "nobody was asked");
  assert.equal(await set({ approvedBy: "usr_other" }), true, "somebody else's yes");
  assert.equal(await set({ approvedBy: undefined, actingFor: undefined }), true, "nobody behind the agent");
  assert.equal(await set({ ...yes, step: { automationId: "aut_1", defHash: "h", nodeId: "n" } as never }), true, "a step");
  assert.equal(await set({ ...yes, thread: undefined }), true, "outside a chat");
  assert.equal(await set({ ...yes, principal: { kind: "actor", id: by.principal.id } }), true, "not an agent");
  assert.equal(await set(yes, {}, { rows: 1 }), true, "it holds records");
  assert.equal(await set(yes, { audience: "space" }), true, "opens");
  assert.equal(await set(yes, {}, { adminRule: true }), true, "a rule");
  assert.equal(await set({ ...yes, callerCap: "sync_specs.preview" }), true, "from another step");
  const other = { ...from("agents", "agents.routine.save"), chatMode: "ask" as const, ...yes };
  assert.equal(await asks("scheduler.schedule", wake, other, {}), true, "another follow-up");
});

test("a yes to a helper or a project covers the steps that make it, also after outside words, and nothing else", async () => {
  const steps = FOLLOW.filter(([, i]) => [helper, mate, born, chat, follows].includes(i as never));
  assert.equal(steps.length, 5);
  for (const [n, i, s] of steps) {
    const ask = (seed: Partial<CtxSeed>, more: Record<string, unknown> = {}, w: World = {}): Promise<boolean> =>
      asks(n, { ...i, ...more }, { ...s, chatMode: undefined, approvedBy: s.actingFor, ...seed }, w);
    assert.equal(await ask({}), false, `${n}: after the person's yes`);
    assert.equal(await ask({ chatMode: "ask" }), false, `${n}: in Ask first`);
    assert.equal(await ask({ chatMode: "auto" }, {}, { outside: true }), false, `${n}: in Auto after outside words`);
    assert.equal(await ask({ approvedBy: undefined, chatMode: "ask" }), true, `${n}: nobody said yes`);
    assert.equal(await ask({ approvedBy: "usr_other" }), true, `${n}: somebody else's yes`);
    assert.equal(await ask({ approvedBy: undefined, actingFor: undefined }), true, `${n}: nobody behind the agent`);
    assert.equal(await ask({ depth: 0 }), true, `${n}: the agent's own call`);
    assert.equal(await ask({ callerCap: "chat.post" }), true, `${n}: from another step`);
    assert.equal(await ask({}, { limits: {} }), true, `${n}: more than the step itself`);
    assert.equal(await ask({}, {}, { adminRule: true }), true, `${n}: a rule`);
  }
});

test("a yes to a project lets nobody into its chat but the person and their own agents", async () => {
  const s = { ...from("projects", "projects.create"), chatMode: "ask" as const, approvedBy: "usr_p" };
  assert.equal(await asks("channels.create", chat, s), false);
  for (const more of [
    { visibility: "public" },
    { memberIds: ["usr_p", "usr_q"] },
    { agentIds: ["agt_a", "agt_other"] },
    { leadAgentId: "agt_other" },
  ])
    assert.equal(await asks("channels.create", { ...chat, ...more }, s), true, JSON.stringify(more));
  assert.equal(await asks("channels.create", chat, s, { noReads: true }), true, "the Assistant cannot be looked up");
  const opens = { resource: follows.resource, audience: "space" };
  assert.equal(await asks("access.audience_set", opens, s), true, "opens a folder");
});

test("outside words in the chat stop everything on the list but an import closing its new, empty table: that only hides something, and asking would leave it undone", async () => {
  const by = from("connectors", "sync_specs.apply");
  assert.equal(await asks("access.audience_set", closes, by, { outside: true }), false, "closes a new table");
  assert.equal(await asks("access.audience_set", closes, by, { outside: true, rows: 1 }), true, "it holds records");
  assert.equal(
    await asks("access.audience_set", { ...closes, audience: "space" }, by, { outside: true }),
    true,
    "opens",
  );
  assert.equal(await asks("access.audience_set", closes, by, { outside: true, adminRule: true }), true, "a rule");
  const project = from("projects", "projects.create");
  assert.equal(await asks("access.audience_set", follows, project, { outside: true }), true, "another follow-up");
});

test("a channel's visibility, and a field the list does not know, ask", async () => {
  assert.equal(await asks("channels.update", { channelId: "chn_1", name: "x", visibility: "public" }), true);
  assert.equal(await asks("vault.connect", { service: "Fathom", key: "sk_1" }), true);
  assert.equal(await asks("vault.folders.create", { name: "x", scope: "mine", whoCanExport: [] }), true);
});

test("a key asks when it is not for the person's own Mine, when it brings settings, and when the folder cannot be looked up", async () => {
  for (const folderId of ["vfd_shared", "vfd_other", "vfd_none", undefined])
    assert.equal(await asks("vault.item.put", { ...key, folderId }), true, String(folderId));
  for (const more of [{ allowedHosts: ["x.test"] }, { injectIntoDeployments: true }, { generate: { length: 20 } }])
    assert.equal(await asks("vault.item.put", { ...key, ...more }), true, JSON.stringify(more));
  assert.equal(await asks("vault.item.put", key, agent, { noReads: true }), true);
});

test("deleting a file asks when it carries an agent's limits or a skill, or when it cannot be read", async () => {
  const f = { fileId: "fil_1" };
  for (const file of ["agent.toml", "Agent.TOML", ".mcp.json", "SKILL.md", "", undefined])
    assert.equal(await asks("files.delete", f, agent, file === undefined ? {} : { file }), true, String(file));
  assert.equal(await asks("files.delete", f, agent, { noReads: true }), true, "nothing to read it with");
  assert.equal(
    await asks("channels.create", chat, FOLLOW[2]![2], { noReads: true }),
    true,
    "the Assistant cannot be looked up",
  );
});

test("a freed step settles nothing for the steps it makes", async () => {
  const h = hook(world);
  const input = { type: "lead", recordId: "rec_1" };
  assert.equal(await h.applies(cap("records.delete"), input, agent), null);
  assert.equal(h.whenApplied!(input), false);
});
