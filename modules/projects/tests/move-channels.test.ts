// Which channels count as moved, and what a repeated key gives: only the caller's own answer, for the channel they ask about.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { run } from "../fixtures/seed.ts";
import { rawDbOf, scopedDb } from "../../../host/src/ctx/db.ts";
import { finishBegun, moveChannels } from "../handlers/move-channels.ts";
import { ensure, moveOf, saveMove } from "../projections.ts";

const MAYA = "usr_maya00000000000000000000000000";
type H = ReturnType<typeof harness>;
const channel = (h: H, name: string): string =>
  (h.world.handlers["channels.create"]!({ name, visibility: "invite" }) as { channel: { channelId: string } }).channel.channelId;

test("a repeated key counts for the same person and the same channel only", async () => {
  const h = harness();
  const [a, b] = [channel(h, "margins"), channel(h, "payroll")];
  const first = await run(h, "projects.from_channel", { channelId: a, idempotencyKey: "same" });
  assert.deepEqual(await run(h, "projects.from_channel", { channelId: a, idempotencyKey: "same" }), first);
  const second = await run(h, "projects.from_channel", { channelId: b, idempotencyKey: "same" });
  assert.equal(second.channelId, b, "another channel is its own project");
  assert.notEqual(second.projectId, first.projectId);
});

test("nobody gets the answer to somebody else's key", async () => {
  const h = harness();
  const maya = harness({ raw: h.raw, clock: h.clock, world: h.world, principal: { kind: "person", id: MAYA } });
  const hers = await run(h, "projects.create", { type: "project", title: "Margins", idempotencyKey: "same" });
  const own = await run(maya, "projects.create", { type: "project", title: "Payroll", idempotencyKey: "same" });
  assert.notEqual(own.projectId, hers.projectId);
});

/** As the server does it: every run of a repeating job gets a new handle on the same database, so nothing may be remembered on the handle. */
const nextRun = (ctx: H["ctx"]): H["ctx"] =>
  Object.defineProperty(Object.create(ctx) as H["ctx"], "db", { value: scopedDb("projects", rawDbOf(ctx.db)!, "0".repeat(32)) });

test("a channel counts as moved only when its project is there, and one that is not is named in the log", async () => {
  const h = harness();
  const id = channel(h, "margins");
  const warned: unknown[] = [];
  let works = false;
  const ctx = Object.assign(Object.create(h.ctx), {
    log: { info() {}, error() {}, warn: (_: string, about: unknown) => warned.push(about) },
    oldChannels: {
      list: () => [{ channelId: id, people: [MAYA] }],
      become: async () => {
        if (works) await run(h, "projects.from_channel", { channelId: id });
      },
      heir: async () => undefined,
    },
  });
  assert.equal(await moveChannels(nextRun(ctx)), 0, "the call answered, but there is no project");
  assert.deepEqual(warned, [{ channelId: id, error: "no_project" }]);
  works = true;
  assert.equal(await moveChannels(nextRun(ctx)), 1, "and it is tried again");
  assert.equal(warned.length, 1);
});

/** A channel that somebody began to make a project, and whoever else is in it. */
const begun = () => {
  const h = harness();
  const id = channel(h, "margins");
  const noah = "usr_noah00000000000000000000000000";
  ensure(h.ctx.db);
  const tried: string[] = [];
  const say: { fails?: unknown } = {};
  saveMove(h.ctx.db, { key: "mov_1", channelId: id, who: noah, type: "project", title: "margins", open: false, asleep: false, done: false });
  const handTo = (who: string): void => saveMove(h.ctx.db, { ...moveOf(h.ctx.db, id)!, who });
  const ctx = Object.assign(Object.create(h.ctx), {
    log: { info() {}, error() {}, warn() {} },
    oldChannels: {
      list: () => [{ channelId: id, people: [noah, MAYA] }],
      become: async (_: string, person: string) => {
        tried.push(person);
        if (say.fails) throw say.fails;
        // the host marks it done once everybody has their access, some time after the answer
      },
      heir: async () => undefined,
    },
  });
  return { h, id, noah, tried, say, handTo, ctx };
};

test("what was begun and not finished is taken up again soon, and one that is being made this moment is left alone", async () => {
  const { h, id, noah, tried, ctx } = begun();
  await finishBegun(nextRun(ctx));
  assert.deepEqual(tried, [], "seen for the first time, somebody may be making it right now");
  await finishBegun(nextRun(ctx));
  assert.deepEqual(tried, [noah], "still not finished");
  saveMove(h.ctx.db, { ...moveOf(h.ctx.db, id)!, done: true });
  await finishBegun(nextRun(ctx));
  assert.equal(tried.length, 1, "finished, so there is nothing to do");
});

test("the soon look takes up what was begun, and leaves the channel beside it that nobody began", async () => {
  const { h, id, noah, ctx } = begun();
  const other = channel(h, "payroll");
  const asked: Array<readonly string[] | undefined> = [];
  const tried: string[] = [];
  ctx.oldChannels.list = (more?: readonly string[]) => {
    asked.push(more);
    return [id, other].map((channelId) => ({ channelId, people: [noah] }));
  };
  ctx.oldChannels.become = async (channelId: string) => void tried.push(channelId);
  await finishBegun(nextRun(ctx));
  await finishBegun(nextRun(ctx));
  assert.deepEqual(tried, [id]);
  assert.deepEqual(asked, [[id]], "it asks for the begun one by name, because the empty first channel is left out otherwise");
});

test("a channel nobody has begun waits for the big look", async () => {
  const h = harness();
  const id = channel(h, "margins");
  const tried: string[] = [];
  const ctx = Object.assign(Object.create(h.ctx), {
    oldChannels: { list: () => [{ channelId: id, people: [MAYA] }], become: async (_: string, who: string) => void tried.push(who), heir: async () => undefined },
  });
  for (let i = 0; i < 3; i++) await finishBegun(nextRun(ctx));
  assert.deepEqual(tried, []);
});

test("whoever takes it over gets their own try soon, also when it was given up for whoever began it", async () => {
  const { noah, tried, say, handTo, ctx } = begun();
  say.fails = { error: { code: "permission.denied" } };
  for (let i = 0; i < 8; i++) await finishBegun(nextRun(ctx));
  assert.deepEqual(tried, [noah, MAYA, noah, MAYA, noah, MAYA], "three tries, and both are refused each time");
  handTo(MAYA);
  delete say.fails;
  await finishBegun(nextRun(ctx));
  await finishBegun(nextRun(ctx));
  assert.deepEqual(tried.slice(6), [MAYA], "it is hers now");
});

test("a channel nobody could move is tried again by the next big look", async () => {
  const { noah, tried, say, ctx } = begun();
  say.fails = { error: { code: "permission.denied" } };
  await moveChannels(nextRun(ctx));
  delete say.fails;
  await moveChannels(nextRun(ctx));
  assert.deepEqual(tried, [noah, MAYA, noah], "one refusal does not leave it a channel until the server starts again");
});

test("one that keeps failing is tried three times soon, and then only by the big look", async () => {
  const { noah, tried, say, ctx } = begun();
  say.fails = { error: { code: "internal.unexpected" } };
  for (let i = 0; i < 8; i++) await finishBegun(nextRun(ctx));
  assert.deepEqual(tried, [noah, noah, noah]);
  await moveChannels(nextRun(ctx));
  assert.equal(tried.length, 4);
});
