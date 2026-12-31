// The live board: who may set it, who may see it, and that nothing of it leaks (Guard's list, 25 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { BOT, DANA, LEO, NOW, assertEventsConform, codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import { mkProject, run } from "../fixtures/seed.ts";
import { BOARD_MAX } from "../handlers/board.ts";

const refused = (p: Promise<unknown>, code: string): Promise<void> =>
  assert.rejects(p, (e) => {
    assert.equal(codeOf(e), code);
    return true;
  });
const DRAWING = "const draw = (f) => h('h1', null, 'Plan of ' + f.project);";

test("a person who manages the project sets the board, and whoever sees the project reads its program", async () => {
  const h = harness();
  const { projectId } = await mkProject(h);
  h.clear();
  assert.equal((await run(h, "projects.board.get", { projectId }) as { board?: unknown }).board, undefined);
  assert.deepEqual(await run(h, "projects.board.set", { projectId, program: DRAWING }), { version: 1 });
  h.allowOnly((a) => a.level === "view");
  const got = await run(h, "projects.board.get", { projectId }, h.person(LEO));
  assert.deepEqual((got as { board?: unknown }).board, { version: 1, program: DRAWING, by: DANA, at: NOW });
  assert.deepEqual(contractErrors("projects.board.get", "out", got), []);
  assert.deepEqual(assertEventsConform(h), []);
  assert.ok(!JSON.stringify(h.emitted).includes("Plan"), "the event does not carry the drawing");
});

test("an agent sets the board only when it leads the project", async () => {
  const h = harness();
  const { projectId } = await mkProject(h);
  const bot = h.agent(BOT, LEO);
  await refused(run(h, "projects.board.set", { projectId, program: DRAWING }, bot), "permission.no_grant");
  await run(h, "projects.members.set", { projectId, principal: BOT, role: "member" });
  await refused(run(h, "projects.board.set", { projectId, program: DRAWING }, bot), "permission.no_grant");
  assert.equal((await run(h, "projects.board.get", { projectId }) as { board?: unknown }).board, undefined);
  await run(h, "projects.members.set", { projectId, principal: BOT, role: "lead" });
  assert.deepEqual(await run(h, "projects.board.set", { projectId, program: DRAWING }, bot), { version: 1 });
});

test("a person who may only edit the project can not change the board", async () => {
  const h = harness();
  const { projectId } = await mkProject(h);
  h.allowOnly((a) => a.level !== "manage");
  await refused(run(h, "projects.board.set", { projectId, program: DRAWING }, h.person(LEO)), "permission.no_grant");
});

test("somebody who left the project gets the answer for a project that is not there", async () => {
  const h = harness();
  const { projectId } = await mkProject(h);
  await run(h, "projects.board.set", { projectId, program: DRAWING });
  h.allowOnly(() => false);
  await refused(run(h, "projects.board.get", { projectId }), "validation.not_found");
  await refused(run(h, "projects.board.set", { projectId, program: null }), "validation.not_found");
});

test("a new drawing is a new version, the same one is not, and null takes the board off", async () => {
  const h = harness();
  const { projectId } = await mkProject(h);
  await run(h, "projects.board.set", { projectId, program: DRAWING });
  h.clear();
  assert.deepEqual(await run(h, "projects.board.set", { projectId, program: DRAWING }), { version: 1 });
  assert.deepEqual(h.named("project.board_set"), []);
  assert.deepEqual(await run(h, "projects.board.set", { projectId, program: "const draw = () => h('p')" }), { version: 2 });
  assert.deepEqual(await run(h, "projects.board.set", { projectId, program: null }), {});
  assert.equal((await run(h, "projects.board.get", { projectId }) as { board?: unknown }).board, undefined);
  assert.deepEqual(await run(h, "projects.board.set", { projectId, program: DRAWING }), { version: 4 });
});

test("an empty drawing and one that is too large are refused", async () => {
  const h = harness();
  const { projectId } = await mkProject(h);
  await refused(run(h, "projects.board.set", { projectId, program: "  " }), "validation.bad_input");
  await refused(run(h, "projects.board.set", { projectId, program: "x".repeat(BOARD_MAX + 1) }), "validation.too_large");
});

const BROKE = { version: 1, why: "slow" };
async function drawn(h: ReturnType<typeof harness>) {
  const p = await mkProject(h);
  await run(h, "projects.members.set", { projectId: p.projectId, principal: BOT, role: "lead" });
  await run(h, "projects.board.set", { projectId: p.projectId, program: DRAWING });
  return p;
}
const posts = (h: ReturnType<typeof harness>): Record<string, unknown>[] => h.world.calls.filter((c) => c.cap === "chat.board_line").map((c) => c.input as Record<string, unknown>);

test("when a drawing breaks, Vyre leaves one line, once, that is nobody's message and asks nothing of anyone", async () => {
  const h = harness();
  const { projectId, channelId } = await drawn(h);
  const before = posts(h).length;
  h.allowOnly((a) => a.level === "view");
  assert.deepEqual(await run(h, "projects.board.broke", { projectId, ...BROKE }, h.person(LEO)), { told: true });
  assert.deepEqual(await run(h, "projects.board.broke", { projectId, version: 1, why: "error" }), { told: false });
  const told = posts(h).slice(before);
  assert.equal(told.length, 1);
  assert.equal(told[0]!.threadId, h.world.channels.get(channelId)!.mainThreadId);
  assert.deepEqual(Object.keys(told[0]!).sort(), ["idempotencyKey", "threadId"], "no words and no mention: the one looking says nothing");
  assert.equal(h.world.calls.filter((c) => c.cap === "chat.post").length, 0);
  assert.equal((await run(h, "projects.board.get", { projectId })).board.broke, "slow");
});

test("an older version, an agent and somebody who may not see the project tell nobody", async () => {
  const h = harness();
  const { projectId } = await drawn(h);
  await run(h, "projects.board.set", { projectId, program: `${DRAWING}//2` });
  const before = posts(h).length;
  assert.deepEqual(await run(h, "projects.board.broke", { projectId, ...BROKE }), { told: false });
  assert.deepEqual(await run(h, "projects.board.broke", { projectId, version: 2, why: "bad" }, h.agent(BOT, LEO)), { told: false });
  h.allowOnly(() => false);
  await refused(run(h, "projects.board.broke", { projectId, version: 2, why: "bad" }, h.person(LEO)), "validation.not_found");
  assert.equal(posts(h).length, before);
});

test("when the first who looks can not write in the channel, the next one who looks writes the line", async () => {
  const h = harness();
  const { projectId } = await drawn(h);
  const line = h.world.handlers["chat.board_line"]!;
  h.world.handlers["chat.board_line"] = () => { throw Object.assign(new Error("no"), { code: "permission.no_grant" }); };
  assert.deepEqual(await run(h, "projects.board.broke", { projectId, ...BROKE }, h.person(LEO)), { told: false });
  h.world.handlers["chat.board_line"] = line;
  assert.deepEqual(await run(h, "projects.board.broke", { projectId, ...BROKE }), { told: true });
});
