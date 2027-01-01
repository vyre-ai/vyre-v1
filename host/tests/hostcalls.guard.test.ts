// The removal wizard's host calls (<module>.owned_by, <module>.reassign_owned) are reachable only from the host's own hook call, which members.remove and members.remove_preview make as the admin doing the
// removal (P-L7_21). Another module's ctx.call, a gateway call and an MCP call are refused; the capability that carries them needs members.remove; and no registry route or tool names them.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GUARDED_CALL,
  GUARDED_CALL_PERMISSION,
  HOST_ONLY_CALL,
  MODULE_PATH_CALL,
  createHookRunner,
} from "../src/daemon/consumers.ts";
import type { ModuleHooks } from "../src/daemon/consumers.ts";
import type { CtxSeed, Invoke } from "../src/invoke.ts";

const TRACE = "0123456789abcdef0123456789abcdef";
const touched: string[] = [];
const hooks: ModuleHooks[] = [
  {
    module: "files",
    consumers: [],
    periodic: [],
    calls: [
      {
        name: "files.owned_by",
        module: "files",
        run: () => {
          touched.push("owned_by");
          return { files: { count: 0, sample: [], ids: [] } };
        },
      },
      {
        name: "files.reassign_owned",
        module: "files",
        run: () => {
          touched.push("reassign_owned");
          return 3;
        },
      },
      {
        name: "chat.attention",
        module: "files",
        run: () => {
          touched.push("attention");
          return 4;
        },
      },
    ],
  },
  {
    module: "vault",
    consumers: [],
    periodic: [],
    calls: [
      {
        name: "vault.signin_refreshed",
        module: "vault",
        run: () => {
          touched.push("signin_refreshed");
          return { saved: false, reason: "gone" };
        },
      },
    ],
  },
  {
    module: "members",
    consumers: [],
    periodic: [],
    calls: [
      {
        name: "members.lock_out",
        module: "members",
        run: () => {
          touched.push("lock_out");
          return { ok: true };
        },
      },
    ],
  },
  {
    module: "forum",
    consumers: [],
    periodic: [],
    calls: [
      {
        name: "forum.told",
        module: "forum",
        run: () => {
          touched.push("told");
          return { done: true };
        },
      },
    ],
  },
  {
    module: "terminal",
    consumers: [],
    periodic: [],
    calls: [
      {
        name: "terminal.workspace_revoke",
        module: "terminal",
        run: () => {
          touched.push("workspace_revoke");
          return { done: true };
        },
      },
    ],
  },
];

function rig() {
  touched.length = 0;
  const holder: { runner?: ReturnType<typeof createHookRunner> } = {};
  // a pipeline that runs the runner's handler with a ctx built from the seed, the way the real one does
  const invoke: Invoke = (async (cap: string, input: unknown, seed: CtxSeed) => {
    const h = holder.runner!.handlers[cap]!;
    const ctx = {
      origin: seed.origin ?? "user",
      depth: seed.depth ?? 0,
      trace: { traceId: TRACE },
      principal: seed.principal,
      ...(seed.callerCap !== undefined ? { callerCap: seed.callerCap } : {}),
    };
    return { status: "ok", output: await h(ctx as never, input as never), traceId: TRACE };
  }) as unknown as Invoke;
  holder.runner = createHookRunner({
    space: "spc_t",
    now: () => 1,
    db: { all: () => [], run: () => ({ changes: 0 }) },
    log: { read: async () => [], currentHead: async () => ({ seq: 0 }) },
    hooks,
    invoke,
    emitsOf: () => [],
    capOf: () => undefined,
    warn: () => undefined,
  } as never);
  return { runner: holder.runner, invoke };
}
const code = (e: unknown): string | undefined => (e as { error?: { code?: string } } | null)?.error?.code;

test("the capability behind each guarded call needs members.remove; an unguarded host call needs nothing", () => {
  const { runner } = rig();
  const perm = (n: string): string | null | undefined =>
    runner.caps.find((c) => c.name === `host.hook.call.${n}`)?.permission;
  assert.equal(GUARDED_CALL_PERMISSION, "members.remove");
  assert.equal(perm("files.owned_by"), "members.remove");
  assert.equal(perm("files.reassign_owned"), "members.remove");
  assert.equal(perm("chat.attention"), null);
});

test("the host's own hook call, as the admin, runs them; another module's ctx.call, a gateway call and an MCP call are refused and touch nothing", async () => {
  const { runner, invoke } = rig();
  const admin = { kind: "person" as const, id: "usr_admin" };
  assert.equal(await runner.call("files.reassign_owned", { person: "usr_pat" }, { principal: admin }), 3);
  assert.deepEqual(touched, ["reassign_owned"]);

  touched.length = 0;
  const cap = "host.hook.call.files.reassign_owned";
  for (const [why, seed] of [
    ["another module's ctx.call (nested, depth 1) under the host's own hook origin", { origin: "hook", depth: 1 }],
    ["another module's ctx.call under a user's call", { origin: "user", depth: 1 }],
    ["a gateway call (origin user, top level)", { origin: "user", depth: 0 }],
    ["an MCP call", { origin: "mcp", depth: 0 }],
    ["an agent's call", { origin: "agent", depth: 0 }],
  ] as const) {
    await assert.rejects(
      invoke(cap as never, { input: { person: "usr_pat", kind: "files", action: "reassign", to: "usr_admin" } }, {
        space: "spc_t",
        principal: admin,
        ...seed,
      } as CtxSeed),
      (e) => code(e) === "permission.no_grant",
      why,
    );
    await assert.rejects(
      invoke("host.hook.call.files.owned_by" as never, { input: { person: "usr_pat" } }, {
        space: "spc_t",
        principal: admin,
        ...seed,
      } as CtxSeed),
      (e) => code(e) === "permission.no_grant",
      `${why} (owned_by)`,
    );
  }
  assert.deepEqual(touched, [], "none of them ran");
  assert.equal(
    await runner.call("chat.attention", {}, { principal: admin }),
    4,
    "an unguarded host call keeps working",
  );
});

test("no registry route or tool names a host call: nothing reaches them through the gateway or MCP", () => {
  const reg = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as {
    capabilities: Array<{ name: string }>;
    routes?: Array<{ cap: string }>;
  };
  assert.equal(
    reg.capabilities.some((c) => c.name.startsWith("host.hook.")),
    false,
  );
  assert.equal(
    (reg.routes ?? []).some((r) => r.cap.startsWith("host.hook.")),
    false,
  );
  assert.equal(
    GUARDED_CALL.test("chat.owned_by") &&
      GUARDED_CALL.test("mail.reassign_owned") &&
      !GUARDED_CALL.test("tasks.attention"),
    true,
  );
});

test("the save of a refreshed CLI sign-in is the host's own call: run as the host it runs; as a person, an agent, a nested call, the gateway or MCP it is refused", async () => {
  const { runner, invoke } = rig();
  assert.equal(HOST_ONLY_CALL.test("vault.signin_refreshed") && HOST_ONLY_CALL.test("vault.signin_left") && !HOST_ONLY_CALL.test("vault.owned_by"), true);
  assert.equal(HOST_ONLY_CALL.test("chat.next_in") && HOST_ONLY_CALL.test("chat.shut_to"), true, "who is in a private chat is told to the host only");
  assert.equal(HOST_ONLY_CALL.test("chat.answer_home") && HOST_ONLY_CALL.test("chat.answer_post"), true, "nobody else puts words in the mouth of an agent");
  assert.deepEqual(await runner.call("vault.signin_refreshed", { ticket: "t", itemId: "vit_1", asker: "usr_pat" }), {
    saved: false,
    reason: "gone",
  });
  assert.deepEqual(touched, ["signin_refreshed"]);
  touched.length = 0;
  await assert.rejects(
    runner.call("vault.signin_refreshed", {}, { principal: { kind: "person", id: "usr_admin" } }),
    (e) => code(e) === "permission.no_grant",
    "a person through the host's own call",
  );
  const cap = "host.hook.call.vault.signin_refreshed";
  const host = { kind: "service" as const, id: "svc_host" };
  for (const [why, seed] of [
    ["another module's ctx.call as the host", { principal: host, origin: "hook", depth: 1 }],
    ["an agent's call", { principal: { kind: "agent", id: "agt_1" }, origin: "agent", depth: 0 }],
    ["an MCP session", { principal: { kind: "agent", id: "agt_1" }, origin: "mcp", depth: 0 }],
    ["a gateway call as the host's id", { principal: host, origin: "user", depth: 0 }],
    ["a person under the hook origin", { principal: { kind: "person", id: "usr_pat" }, origin: "hook", depth: 0 }],
  ] as const) {
    await assert.rejects(
      invoke(cap as never, { input: {} }, { space: "spc_t", ...seed } as unknown as CtxSeed),
      (e) => code(e) === "permission.no_grant",
      why,
    );
  }
  assert.deepEqual(touched, [], "none of them ran");
});

test("who a Forum post tells (forum.told) is answered to the start of agents and to the notices alone; a person, an agent and any other call are refused", async () => {
  const { invoke } = rig();
  const cap = "host.hook.call.forum.told";
  const input = { input: { postId: "pst_1" } };
  for (const from of ["host.hook.consumer.engine.forum_posted", "host.hook.consumer.notifications.fanout"]) {
    touched.length = 0;
    const r = await invoke(cap as never, input, { space: "spc_t", principal: { kind: "service", id: "svc_host" }, origin: "hook", depth: 1, callerCap: from } as unknown as CtxSeed);
    assert.deepEqual([(r as { output?: unknown }).output, touched], [{ done: true }, ["told"]], from);
  }
  touched.length = 0;
  for (const seed of [
    { principal: { kind: "person", id: "usr_admin" }, origin: "user", depth: 0 },
    { principal: { kind: "person", id: "usr_admin" }, origin: "user", depth: 1, callerCap: "forum.read" },
    { principal: { kind: "agent", id: "agt_1" }, origin: "mcp", depth: 1, callerCap: "host.hook.consumer.chat.anything" },
  ])
    await assert.rejects(invoke(cap as never, input, { space: "spc_t", ...seed } as unknown as CtxSeed), (e) => code(e) === "permission.no_grant");
  assert.deepEqual(touched, []);
});

test("cutting an agent's workspace from a project (terminal.workspace_revoke) runs only as a nested call from projects.members.remove or projects.teammates.remove; any other caller is refused", async () => {
  const { invoke } = rig();
  const admin = { kind: "person" as const, id: "usr_admin" };
  const cap = "host.hook.call.terminal.workspace_revoke";
  const input = { input: { agentId: "agt_1", projectId: "prj_1" } };
  assert.ok(MODULE_PATH_CALL["terminal.workspace_revoke"]);
  for (const from of ["projects.members.remove", "projects.teammates.remove"]) {
    touched.length = 0;
    const r = await invoke(cap as never, input, {
      space: "spc_t",
      principal: admin,
      origin: "user",
      depth: 1,
      callerCap: from,
    } as CtxSeed);
    assert.deepEqual([(r as { output?: unknown }).output, touched], [{ done: true }, ["workspace_revoke"]], from);
  }
  touched.length = 0;
  for (const [why, seed] of [
    ["another module's ctx.call", { origin: "user", depth: 1, callerCap: "chat.post" }],
    ["another projects capability", { origin: "user", depth: 1, callerCap: "projects.members.set" }],
    ["a nested call that names no caller", { origin: "user", depth: 1 }],
    ["the host's own hook call", { origin: "hook", depth: 0 }],
    ["a gateway call", { origin: "user", depth: 0, callerCap: "projects.members.remove" }],
    ["an MCP call", { origin: "mcp", depth: 0 }],
  ] as const) {
    await assert.rejects(
      invoke(cap as never, input, { space: "spc_t", principal: admin, ...seed } as unknown as CtxSeed),
      (e) => code(e) === "permission.no_grant",
      why,
    );
  }
  assert.deepEqual(touched, [], "none of them ran");
});

test("locking a person out is a host call only a suspension or a removal may make", async () => {
  const { invoke } = rig();
  const cap = "host.hook.call.members.lock_out";
  const ask = (seed: object) =>
    invoke(cap as never, { input: { personId: "usr_bob" } }, { space: "spc_t", principal: { kind: "person", id: "usr_admin" }, ...seed } as unknown as CtxSeed);
  touched.length = 0;
  for (const from of ["members.suspend", "members.remove"]) await ask({ origin: "user", depth: 1, callerCap: from });
  assert.deepEqual(touched, ["lock_out", "lock_out"]);
  for (const seed of [
    { origin: "user", depth: 1, callerCap: "members.reactivate" },
    { origin: "user", depth: 1, callerCap: "chat.post" },
    { origin: "user", depth: 1 },
    { origin: "user", depth: 0, callerCap: "members.remove" },
    { origin: "mcp", depth: 0 },
  ])
    await assert.rejects(ask(seed), (e) => code(e) === "permission.no_grant", JSON.stringify(seed));
  assert.equal(touched.length, 2);
});

test("a guest's call may ask who reads a Forum post, as the door asks for everybody; a call not on that list needs a view on the Space", () => {
  const runner = createHookRunner({
    space: "spc_t",
    now: () => 1,
    db: { all: () => [], run: () => ({ changes: 0 }) },
    log: { read: async () => [], currentHead: async () => ({ seq: 0 }) },
    hooks: [{ module: "forum", consumers: [], periodic: [], calls: ["forum.readers", "forum.other"].map((name) => ({ name, module: "forum", run: () => null })) }],
    invoke: (async () => ({ status: "ok" })) as unknown as Invoke,
    emitsOf: () => [],
    capOf: () => undefined,
    warn: () => undefined,
  } as never);
  const level = (name: string): string | undefined => runner.caps.find((c) => c.name === `host.hook.call.${name}`)?.level;
  assert.equal(level("forum.readers"), "member");
  assert.equal(level("forum.other"), "view");
});

test("what a fresh start would take is told only to its printout, which only the Space's owner may read", () => {
  for (const module of ["files", "memory", "chat", "terminal"])
    assert.deepEqual(MODULE_PATH_CALL[`${module}.fresh_start`], ["agents.fresh_start.preview"], module);
  for (const call of ["files.fresh_start_plan", "files.fresh_start_move", "access.fresh_start_move"])
    assert.deepEqual(MODULE_PATH_CALL[call], ["agents.fresh_start.move_files", "agents.fresh_start.run"], call);
  for (const call of ["backup.fresh_start", "files.fresh_start_close"])
    assert.deepEqual(MODULE_PATH_CALL[call], ["agents.fresh_start.run"], call);
  for (const call of ["chat.fresh_start_clear", "memory.fresh_start_clear"])
    assert.deepEqual(MODULE_PATH_CALL[call], ["agents.fresh_start.run", "host.hook.periodic.agents.erase_job"], call);
  assert.deepEqual(MODULE_PATH_CALL["chat.fresh_start_left"], ["agents.fresh_start.preview"], "a look may count, never clear");
  assert.deepEqual(MODULE_PATH_CALL["search.fresh_start_clear"], ["host.hook.periodic.agents.erase_job"]);
});

test("which agents are gone is told only to the calls that change who is on a project or seat them in its new chat, and which projects nobody leads only to the host", () => {
  assert.deepEqual(MODULE_PATH_CALL["agents.gone"], ["projects.members.set", "projects.members.remove", "projects.teammates.remove", "host.hook.call.projects.leaderless", "host.hook.consumer.projects.new_chat", "host.hook.consumer.projects.agent_back", "host.hook.call.projects.new_chats", "host.hook.periodic.projects.finish_begun"]);
  assert.match("projects.leaderless", HOST_ONLY_CALL);
});

test("whether an erased chat was open is told only to the two jobs that make a project's new chat", () => {
  assert.deepEqual(MODULE_PATH_CALL["chat.was_open"], ["host.hook.consumer.projects.new_chat", "host.hook.call.projects.new_chats"]);
});

test("only the fresh start may ask for the new chats of projects, and tell tasks which chats went", () => {
  for (const call of ["projects.new_chats", "tasks.chats_gone"])
    assert.deepEqual(MODULE_PATH_CALL[call], ["host.hook.periodic.agents.erase_job"], call);
});

test("what lies in a folder, also what the caller may not open, is told only to the job that puts project folders right", () => {
  for (const call of ["files.lies_in", "sites.uses_folders", "mounts.uses_folders", "git.uses_folders"])
    assert.deepEqual(MODULE_PATH_CALL[call], ["host.hook.periodic.projects.folder_backfill"], call);
});

test("how many turns each agent has open is told only to the job that puts the Working sign right", () => {
  assert.deepEqual(MODULE_PATH_CALL["engine.open_turns"], ["host.hook.periodic.agents.working_count"]);
});

test("a hold question only the erase of a person asks needs view on the Space, one another delete asks does not", () => {
  const erase = ["governance.erase.find", "governance.erase.apply"];
  const questions = Object.keys(MODULE_PATH_CALL).filter((n) => n.endsWith("held"));
  const onlyErase = questions.filter((n) => MODULE_PATH_CALL[n]!.every((c) => erase.includes(c)));
  assert.ok(onlyErase.length > 0);
  const others = ["files.held", "inbox.held"];
  const runner = createHookRunner({
    space: "spc_t",
    now: () => 1,
    invoke: (async () => ({ status: "ok" })) as unknown as Invoke,
    emitsOf: () => [],
    capOf: () => undefined,
    warn: () => {},
    hooks: [{ module: "m", consumers: [], periodic: [], calls: [...onlyErase, ...others].map((name) => ({ name, module: "m", run: () => null })) }],
    db: { all: () => [], run: () => ({ changes: 0 }) },
  } as never);
  const level = (n: string): string | undefined => runner.caps.find((c) => c.name === `host.hook.call.${n}`)?.level;
  for (const n of onlyErase) assert.equal(level(n), "view", n);
  for (const n of others) assert.equal(level(n), "member", n);
});
