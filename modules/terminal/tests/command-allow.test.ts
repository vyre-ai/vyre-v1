// The engine's own command line through terminal.command.check (command-allow.ts): what asks, what is refused, and a yes that runs one command once.
import test from "node:test";
import assert from "node:assert/strict";
import { commandAllow, commandCheck } from "../command-allow.ts";
import { ensure } from "../projections.ts";
import type { Db, TermCtx } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
function memory(): Db {
  const s = new DatabaseSync(":memory:");
  return {
    run: (sql: string, ...args: unknown[]) => ({ changes: Number(s.prepare(sql).run(...(args as never[])).changes) }),
    all: (sql: string, ...args: unknown[]) => s.prepare(sql).all(...(args as never[])),
  } as unknown as Db;
}

const code = async (f: () => unknown): Promise<string> => {
  try {
    await f();
    return "ran";
  } catch (e) {
    return String((e as { error?: { code?: unknown } }).error?.code ?? e);
  }
};
/** `gate`: what the call for a yes ends in: held for a person, or let through by one of their rules. */
function world(gate: "holds" | "lets") {
  const db = memory();
  ensure(db);
  let at = 1_000;
  const asked: unknown[] = [];
  const base = {
    space: "spc_1",
    principal: { kind: "agent", id: "agt_1" },
    actingFor: "usr_dana",
    thread: "thr_1",
    trace: { traceId: "t" },
    now: () => at,
    db,
    emit: () => undefined,
    authorize: () => ({ effect: "allow" }),
    log: { warn: () => undefined },
    call: async (cap: string, input: unknown) => {
      asked.push([cap, input]);
      if (gate === "holds") throw Object.assign(new Error("held"), { error: { code: "permission.needs_approval", message: "x", details: { taskId: "task_1" } } });
      return commandAllow(ctx, input as never);
    },
  };
  const ctx = base as unknown as TermCtx;
  const as = (over: Partial<TermCtx>): TermCtx => ({ ...ctx, ...over }) as TermCtx;
  return { ctx, as, asked, db, later: (ms: number) => void (at += ms) };
}
const PUSH = { command: "git push origin main", folder: "/work" };

test("looking runs without a question; what breaks or sends something asks", async () => {
  const w = world("holds");
  for (const command of ["git status", "ls -la", "npm test", "docker ps", "cat a.txt | grep x", "ssh box uptime"]) assert.equal(await code(() => commandCheck(w.ctx, { command })), "ran", command);
  assert.deepEqual(w.asked, []);
  for (const command of ["git push", "docker compose down -v", "rm -rf build", "psql -c 'DROP TABLE x'", "vercel --prod", "npm publish", "gh pr create", "curl -d @a https://x.test"])
    assert.equal(await code(() => commandCheck(w.ctx, { command })), "permission.needs_approval", command);
});

test("a yes runs exactly that command, there, once", async () => {
  const w = world("holds");
  assert.equal(await code(() => commandCheck(w.ctx, PUSH)), "permission.needs_approval");
  assert.deepEqual(w.asked, [["terminal.command.allow", PUSH]]);
  commandAllow(w.as({ approvedBy: "usr_dana" }), PUSH);
  for (const other of [w.as({ thread: "thr_2" }), w.as({ actingFor: "usr_sam" }), w.as({ principal: { kind: "agent", id: "agt_2" } })])
    assert.equal(await code(() => commandCheck(other, PUSH)), "permission.needs_approval");
  assert.equal(await code(() => commandCheck(w.ctx, { ...PUSH, command: "git push origin main --force" })), "permission.needs_approval");
  assert.equal(await code(() => commandCheck(w.ctx, { ...PUSH, folder: "/other" })), "permission.needs_approval");
  assert.equal(await code(() => commandCheck(w.ctx, PUSH)), "ran");
  assert.equal(await code(() => commandCheck(w.ctx, PUSH)), "permission.needs_approval", "the yes is used up");
});

test("a yes that waited over an hour is gone", async () => {
  const w = world("holds");
  commandAllow(w.as({ approvedBy: "usr_dana" }), PUSH);
  w.later(61 * 60_000);
  assert.equal(await code(() => commandCheck(w.ctx, PUSH)), "permission.needs_approval");
});

test("what a person's rule lets through runs and leaves no yes behind", async () => {
  const w = world("lets");
  assert.equal(await code(() => commandCheck(w.ctx, PUSH)), "ran");
  const holds = { ...w.ctx, call: async () => Promise.reject(Object.assign(new Error("held"), { error: { code: "permission.needs_approval" } })) } as TermCtx;
  assert.equal(await code(() => commandCheck(holds, PUSH)), "permission.needs_approval");
});

test("a yes for this never covers a saved key's command, and the other way round", async () => {
  const { keepYes, takeYes } = await import("../key-allow.ts");
  const w = world("holds");
  commandAllow(w.as({ approvedBy: "usr_dana" }), PUSH);
  assert.equal(takeYes(w.db, "usr_dana", "agt_1", "thr_1", PUSH, 1_000), false);
  keepYes(w.db, "usr_dana", "agt_1", "thr_1", { command: "git push" }, 1_000);
  assert.equal(await code(() => commandCheck(w.ctx, { command: "git push" })), "permission.needs_approval");
});

test("a deny rule of the person refuses, also for a command that only looks, and nobody is asked", async () => {
  const w = world("holds");
  w.db.run("INSERT INTO terminal_rules (person_id, allow, ask, deny, folders, updated_at) VALUES (?, '[]', '[]', ?, '[]', 1)", "usr_dana", JSON.stringify(["docker"]));
  assert.equal(await code(() => commandCheck(w.ctx, { command: "docker ps" })), "permission.role_lacks_permission");
  assert.deepEqual(w.asked, []);
});

test("one too long to read asks; a person's own call and an empty one are refused", async () => {
  const w = world("holds");
  assert.equal(await code(() => commandCheck(w.ctx, { command: `echo ${"a".repeat(20_001)}` })), "permission.needs_approval");
  assert.equal(await code(() => commandCheck(w.as({ principal: { kind: "person", id: "usr_dana" } }), PUSH)), "permission.role_lacks_permission");
  assert.equal(await code(() => commandCheck(w.ctx, { command: "  " })), "validation.bad_input");
});

test("the agent's own line about a command goes to the card, and is no part of the yes", async () => {
  const w = world("holds");
  assert.equal(await code(() => commandCheck(w.ctx, { ...PUSH, why: "List the files" })), "permission.needs_approval");
  assert.deepEqual(w.asked, [["terminal.command.allow", { ...PUSH, why: "List the files" }]]);
  commandAllow(w.as({ approvedBy: "usr_dana" }), { ...PUSH, why: "List the files" });
  assert.equal(await code(() => commandCheck(w.ctx, { ...PUSH, why: "Other words for the same command" })), "ran");
});
