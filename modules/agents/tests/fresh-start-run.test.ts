// A fresh start draws its line at the press: an agent somebody makes while the backup still runs stays, and so does its folder.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, periodic } from "../impl.ts";
import { restoreAgentFiles } from "../handlers/crud.ts";
import { harness } from "../fixtures/harness.ts";
import { ERASE_STEPS } from "../handlers/erase.ts";
import type { AgentsCtx } from "../projections.ts";

const h = handlers as unknown as Record<string, (ctx: AgentsCtx, input: unknown) => Promise<{ agent: { agentId: string } }>>;

test("the files of an agent made while the backup runs are not moved", async () => {
  const hn = harness();
  const owner = { ...hn.ctx, left: { spaceOwner: () => hn.ctx.principal.id } } as AgentsCtx;
  const make = async (name: string): Promise<string> =>
    (await h["agents.create"]!(owner, { name, role: "Help.", idempotencyKey: name })).agent.agentId;
  const old = await make("Old");
  let young = "";
  hn.world.answer("host.hook.call.backup.fresh_start", async () => {
    hn.advance(1000);
    young = await make("Young");
    return { backupId: "bkp_test" };
  });
  let asked: string[] = [];
  hn.world.answer("host.hook.call.files.fresh_start_plan", (i: unknown) => {
    asked = (i as { input: { agents: { agentId: string }[] } }).input.agents.map((a) => a.agentId);
    return { moves: [] };
  });
  await h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: true });
  assert.notEqual(young, "");
  assert.deepEqual(asked, [old]);
});

test("the list of chats that go is saved before the first one goes, so a stop in the middle loses none", async () => {
  const hn = harness();
  const owner = { ...hn.ctx, left: { spaceOwner: () => hn.ctx.principal.id } } as AgentsCtx;
  const pass = () => (periodic as unknown as Record<string, { run(ctx: AgentsCtx): Promise<unknown> }>)["agents.erase_job"]!.run(owner);
  let stopped = false;
  hn.world.answer("host.hook.call.chat.fresh_start_clear", (i: unknown) => {
    if ((i as { input: { dry?: boolean } }).input.dry) return { held: false, ids: stopped ? [] : ["thr_a", "thr_b"], left: stopped ? 0 : 2 };
    if (stopped) return { held: false, ids: [], left: 0 };
    stopped = true; // both went, and the server stops before anybody is told which
    throw new Error("the server stops");
  });
  let cleared: string[] = [];
  hn.world.answer("host.hook.call.governance.erase_agent", (i: unknown) => {
    cleared = (i as { input: { ids: string[] } }).input.ids;
    return {};
  });
  await h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: true });
  for (let n = 0; n < 6; n++) await pass();
  assert.deepEqual([...cleared].sort(), ["thr_a", "thr_b"]);
});

test("a file saved between the move and the closing is moved too, and nothing starts while one is left", async () => {
  for (const [lefts, starts] of [[[1, 0], true], [[1, 1, 1, 1, 1, 1], false]] as const) {
    const hn = harness();
    const owner = { ...hn.ctx, left: { spaceOwner: () => hn.ctx.principal.id } } as AgentsCtx;
    let moves = 0;
    let closes = 0;
    hn.world.answer("host.hook.call.files.fresh_start_plan", () => (moves++, { moves: [] }));
    hn.world.answer("host.hook.call.files.fresh_start_close", () => ({ left: lefts[closes++] ?? 0 }));
    const press = h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: true });
    if (starts) await press;
    else await assert.rejects(press);
    assert.equal(moves, closes, "every closing comes after a move");
    assert.ok(closes > 1);
    assert.equal(hn.ctx.db.all("SELECT 1 FROM agents_fresh_start").length, starts ? 1 : 0);
  }
});

test("a server that starts again in the middle gives no new folder to an agent that goes", async () => {
  const hn = harness();
  const owner = { ...hn.ctx, left: { spaceOwner: () => hn.ctx.principal.id } } as AgentsCtx;
  const id = (await h["agents.create"]!(owner, { name: "Old", role: "Help.", idempotencyKey: "old" })).agent.agentId;
  await h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: true });
  hn.ctx.db.run("UPDATE agents_agent SET folderId = NULL WHERE id = ?", id);
  assert.deepEqual(await restoreAgentFiles(owner), []);
  assert.equal((hn.ctx.db.all("SELECT folderId FROM agents_agent WHERE id = ?", id) as { folderId: unknown }[])[0]!.folderId, null);
});

test("the press refuses without a yes and when anything is on legal hold, and then nothing began", async () => {
  const on = { held: true, ids: [], left: 0, moved: 0, erased: 0 };
  const cases: [string, string | undefined, RegExp][] = [
    ["no yes", undefined, /Say yes/],
    ["a chat", "host.hook.call.chat.fresh_start_clear", /legal hold/],
    ["memory", "host.hook.call.memory.fresh_start_clear", /legal hold/],
    ["what an agent keeps in Files", "host.hook.call.files.erase_agent", /legal hold/],
  ];
  for (const [what, held, says] of cases) {
    const hn = harness();
    const owner = { ...hn.ctx, left: { spaceOwner: () => hn.ctx.principal.id } } as AgentsCtx;
    await h["agents.create"]!(owner, { name: "Old", role: "Help.", idempotencyKey: "old" });
    if (held) hn.world.answer(held, () => on);
    let touched = 0;
    hn.world.answer("host.hook.call.backup.fresh_start", () => (touched++, { backupId: "bkp_test" }));
    hn.world.answer("host.hook.call.files.fresh_start_plan", () => (touched++, { moves: [] }));
    await assert.rejects(
      h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: held !== undefined }),
      (e) => says.test(JSON.stringify((e as { error?: unknown }).error)),
      what,
    );
    assert.equal(touched, 0, what);
    assert.equal(hn.ctx.db.all("SELECT 1 FROM agents_fresh_start").length, 0, what);
  }
});

test("the deleting does not ask Files to delete a folder one by one: that would leave the owner a question for each", async () => {
  const hn = harness();
  const owner = { ...hn.ctx, left: { spaceOwner: () => hn.ctx.principal.id } } as AgentsCtx;
  await h["agents.create"]!(owner, { name: "Old", role: "Help.", idempotencyKey: "old" });
  let asked = 0;
  hn.world.answer("files.folder.delete", () => (asked++, { deleted: true }));
  await h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: true });
  await (periodic as unknown as Record<string, { run(ctx: AgentsCtx): Promise<unknown> }>)["agents.erase_job"]!.run(owner);
  assert.equal(hn.ctx.db.all("SELECT 1 FROM agents_agent WHERE deletedAt IS NULL").length, 0, "the agent has stopped");
  assert.equal(asked, 0);
});

/** A fresh start whose job can be run for a while, with the tasks it makes and finishes. */
async function running(answers: Record<string, () => unknown> = {}) {
  const hn = harness();
  let spaceOwner = hn.ctx.principal.id;
  const owner = { ...hn.ctx, left: { spaceOwner: () => spaceOwner } } as AgentsCtx;
  const made: { title: string; summary: string; assigned: { id: string }; source?: { id: string }; idempotencyKey: string }[] = [];
  const closed: string[] = [];
  const planted: { id: string; state: string; source: unknown; createdBy: string }[] = [];
  let refuse = false;
  hn.world.answer("tasks.create", (i: unknown) => {
    if (refuse) throw new Error("tasks are away");
    const item = i as (typeof made)[number];
    // the door: the same key with another due time
    if (made.some((m) => m.idempotencyKey === item.idempotencyKey)) throw { error: { details: { reason: "idempotency_conflict" } } };
    made.push(item);
    return { task: { id: "tsk_stuck" } };
  });
  hn.world.answer("tasks.get", () => ({ task: { state: "todo" } }));
  hn.world.answer("tasks.list", (i: unknown) => ({
    tasks: [
      ...planted,
      ...made
        .filter((m) => m.assigned.id === (i as { assignee: { id: string } }).assignee.id)
        .map((m) => ({ id: "tsk_stuck", state: closed.length > 0 ? "done" : "todo", source: m.source, createdBy: "svc_host" })),
    ],
  }));
  hn.world.answer("tasks.transition", (i: unknown) => (closed.push(`${(i as { taskId: string }).taskId} ${(i as { to: string }).to}`), {}));
  for (const m of ERASE_STEPS) hn.world.answer(`host.hook.call.${m}.erase_agent`, () => ({}));
  for (const [cap, a] of Object.entries(answers)) hn.world.answer(cap, a);
  await h["agents.create"]!(owner, { name: "Old", role: "Help.", idempotencyKey: "old" });
  await h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: true });
  const pass = () => (periodic as unknown as Record<string, { run(ctx: AgentsCtx): Promise<unknown> }>)["agents.erase_job"]!.run(owner);
  return {
    hn,
    giveSpaceTo: (id: string) => void (spaceOwner = id),
    made,
    closed,
    planted,
    /** the server stopped after the task was made and before its number was saved */
    forgetNumber: (more: Record<string, unknown> = {}) => {
      const row = hn.ctx.db.all("SELECT value FROM agents_meta WHERE key = 'fresh-start-seen'")[0] as { value: string };
      const { taskId: _gone, ...seen } = JSON.parse(row.value) as Record<string, unknown>;
      hn.ctx.db.run("UPDATE agents_meta SET value = ? WHERE key = 'fresh-start-seen'", JSON.stringify({ ...seen, ...more }));
      hn.ctx.db.run("DELETE FROM agents_erase_retry");
    },
    refuseTasks: (v: boolean) => void (refuse = v),
    minutes: async (n: number) => {
      for (let i = 0; i < n * 6; i++) {
        hn.advance(10_000);
        await pass();
      }
    },
    off: async (minutes: number) => {
      hn.advance(minutes * 60_000);
      await pass();
    },
    finished: () => hn.ctx.db.all("SELECT 1 FROM agents_fresh_start WHERE doneAt IS NOT NULL").length === 1,
  };
}

test("an agent that can not be deleted: the owner is told once, what it is, and the task closes itself when it worked after all", async () => {
  let broken = true;
  const computers = () => {
    if (broken) throw new Error("no image");
    return {};
  };
  const r = await running({ "host.hook.call.computers.erase_agent": computers });
  await r.minutes(8);
  assert.equal(r.made.length, 0, "a short trouble is not worth a word");
  await r.minutes(60);
  assert.equal(r.made.length, 1);
  assert.equal(r.made[0]!.assigned.id, r.hn.ctx.principal.id);
  assert.match(r.made[0]!.summary, /Old: its computer/);
  assert.doesNotMatch(r.made[0]!.summary, /no image/);
  assert.deepEqual(r.closed, []);
  broken = false;
  await r.minutes(6);
  assert.ok(r.finished());
  assert.deepEqual(r.closed, ["tsk_stuck done"]);
  await r.minutes(2);
  assert.equal(r.closed.length, 1);
});

test("chats, memory or the log that can not be cleared are told too", async () => {
  for (const [cap, says] of [
    ["host.hook.call.chat.fresh_start_clear", /chats/],
    ["host.hook.call.memory.fresh_start_clear", /memory/],
    ["host.hook.call.search.fresh_start_clear", /log/],
  ] as const) {
    const r = await running();
    r.hn.world.answer(cap, () => {
      throw new Error("broken");
    });
    await r.minutes(30);
    assert.equal(r.made.length, 1, cap);
    assert.match(r.made[0]!.summary, says);
  }
});

test("a job that is slow but moves is not stuck, and neither is one whose server was off", async () => {
  const slow = await running();
  let left = 500;
  slow.hn.world.answer("host.hook.call.chat.fresh_start_clear", (i: unknown) =>
    (i as { input: { dry?: boolean } }).input.dry ? { held: false, ids: [], left } : { held: false, ids: [], left: --left },
  );
  await slow.minutes(40);
  assert.ok(left > 0);
  assert.equal(slow.made.length, 0);
  const off = await running({
    "host.hook.call.computers.erase_agent": () => {
      throw new Error("not up yet");
    },
  });
  await off.minutes(1);
  await off.off(600);
  assert.equal(off.made.length, 0);
});

test("a word that could not be said is said later", async () => {
  const r = await running({
    "host.hook.call.computers.erase_agent": () => {
      throw new Error("no image");
    },
  });
  r.refuseTasks(true);
  await r.minutes(20);
  assert.equal(r.made.length, 0);
  r.refuseTasks(false);
  await r.minutes(1);
  assert.equal(r.made.length, 1);
});

test("the server stops after the task was made and before its number was saved: it is still one task, and it closes", async () => {
  let broken = true;
  const r = await running({
    "host.hook.call.computers.erase_agent": () => {
      if (broken) throw new Error("no image");
      return {};
    },
  });
  await r.minutes(20);
  assert.equal(r.made.length, 1);
  r.forgetNumber();
  broken = false;
  await r.minutes(2);
  assert.ok(r.finished());
  assert.equal(r.made.length, 1);
  assert.deepEqual(r.closed, ["tsk_stuck done"]);
});

test("the Space got another owner meanwhile: the one who was told no longer has the task, the new one does", async () => {
  const r = await running({
    "host.hook.call.computers.erase_agent": () => {
      throw new Error("no image");
    },
  });
  await r.minutes(20);
  assert.deepEqual(r.made.map((m) => m.assigned.id), [r.hn.ctx.principal.id]);
  r.giveSpaceTo("usr_new");
  await r.minutes(2);
  assert.deepEqual(r.closed, ["tsk_stuck done"]);
  assert.deepEqual(r.made.map((m) => m.assigned.id), [r.hn.ctx.principal.id, "usr_new"]);
});

test("the job finishes before the next look at a task whose number was lost: the task is found and closes, and one a colleague made with the same mark is left alone", async () => {
  let broken = true;
  const r = await running({
    "host.hook.call.computers.erase_agent": () => {
      if (broken) throw new Error("no image");
      return {};
    },
  });
  await r.minutes(20);
  assert.equal(r.made.length, 1);
  r.planted.push({ id: "tsk_planted", state: "todo", source: r.made[0]!.source, createdBy: "usr_colleague" });
  r.forgetNumber({ waited: 0, mark: "before" }); // it moved, so no look asks for the task again before the end
  broken = false;
  await r.minutes(2);
  assert.ok(r.finished());
  assert.equal(r.made.length, 1);
  assert.deepEqual(r.closed, ["tsk_stuck done"]);
});

test("the same while it is still stuck: the server takes up its own task, not the colleague's", async () => {
  let broken = true;
  const r = await running({
    "host.hook.call.computers.erase_agent": () => {
      if (broken) throw new Error("no image");
      return {};
    },
  });
  await r.minutes(20);
  r.planted.push({ id: "tsk_planted", state: "todo", source: r.made[0]!.source, createdBy: "usr_colleague" });
  r.forgetNumber();
  await r.minutes(1);
  broken = false;
  await r.minutes(6);
  assert.ok(r.finished());
  assert.deepEqual(r.closed, ["tsk_stuck done"]);
});

test("tasks let go of their chats and projects get new ones before the log forgets which chats went, and a failure there holds the clearing back", async () => {
  const hn = harness();
  const owner = { ...hn.ctx, left: { spaceOwner: () => hn.ctx.principal.id } } as AgentsCtx;
  const pass = () => (periodic as unknown as Record<string, { run(ctx: AgentsCtx): Promise<unknown> }>)["agents.erase_job"]!.run(owner);
  hn.world.answer("host.hook.call.chat.fresh_start_clear", () => ({ held: false, ids: ["chn_a"], left: 0 }));
  const order: string[] = [];
  let away = true;
  hn.world.answer("host.hook.call.projects.new_chats", (i: unknown) => {
    if (away) throw new Error("projects are away");
    order.push(`chats ${(i as { input: { ids: string[] } }).input.ids.join()}`);
    return { done: true };
  });
  let shut = true;
  hn.world.answer("host.hook.call.tasks.chats_gone", (i: unknown) => {
    if (shut) throw new Error("tasks are away");
    order.push(`tasks ${(i as { input: { ids: string[] } }).input.ids.join()}`);
    return { done: true };
  });
  hn.world.answer("host.hook.call.governance.erase_agent", () => (order.push("log"), {}));
  await h["agents.fresh_start.run"]!(owner, { space: hn.ctx.space, confirm: true });
  for (let n = 0; n < 4; n++) await pass();
  assert.deepEqual(order, []);
  shut = false;
  await pass();
  assert.deepEqual(order, ["tasks chn_a"], "projects are still away, so the log is not cleared");
  order.length = 0;
  away = false;
  for (let n = 0; n < 4; n++) await pass();
  assert.deepEqual(order, ["tasks chn_a", "chats chn_a", "log"]);
});

test("the list says whether a fresh start runs, what is left of the old, and when it is done; a new agent does not count", async () => {
  const none = harness();
  const owner = { ...none.ctx, left: { spaceOwner: () => none.ctx.principal.id } } as AgentsCtx;
  assert.equal("last" in (await h["agents.fresh_start.preview"]!(owner, {})), false, "there never was one");

  const r = await running({
    "host.hook.call.chat.fresh_start_clear": () => ({ held: false, ids: [], left: 3 }),
    "host.hook.call.chat.fresh_start_left": () => ({ left: 3 }),
  });
  const me = { ...r.hn.ctx, left: { spaceOwner: () => r.hn.ctx.principal.id } } as AgentsCtx;
  const last = async () => ((await h["agents.fresh_start.preview"]!(me, {})) as unknown as { last: Record<string, unknown> }).last;
  r.hn.advance(1000);
  await h["agents.create"]!(me, { name: "New", role: "Help.", idempotencyKey: "new" });
  const now = await last();
  assert.deepEqual([now["agentsLeft"], now["chatsLeft"], now["backupId"], "doneAt" in now], [1, 3, "bkp_test", false]);
  r.hn.world.answer("host.hook.call.chat.fresh_start_clear", () => ({ held: false, ids: [], left: 0 }));
  r.hn.world.answer("host.hook.call.chat.fresh_start_left", () => ({ left: 0 }));
  await r.minutes(2);
  assert.ok(r.finished());
  const done = await last();
  assert.deepEqual([done["agentsLeft"], done["chatsLeft"]], [0, 0]);
  assert.ok(Number(done["doneAt"]) > Number(done["startedAt"]));
});
