// threads.list_with_state (2.0 threads and data, slice T4): the threads of a project, one line of state each, and only the threads the asker may read.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addMember, insertMessage, insertThread, ensure } from "../projections.ts";
import { DANA, INTAKE, MAYA, LEO, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const PRJ = "prj_alpha";
const HOUR = 3_600_000;
const NAMES: Record<string, string> = { [INTAKE]: "Otto", [DANA]: "Ivan", [MAYA]: "Alina" };

type Turns = Array<Record<string, unknown>>;
function world(turns: Turns | "fail" = [], live: Turns | "fail" = []) {
  const hn = harness({
    calls: {
      "access.principals.get": (i) => ({ principal: { name: NAMES[(i["principal"] as { id: string }).id] ?? "Someone" } }),
      "engine.turns.list": () => {
        if (turns === "fail") throw new Error("engine is not available");
        return { turns };
      },
      "engine.live_turns": () => {
        if (live === "fail") throw new Error("engine is not available");
        return { turns: live };
      },
    },
  });
  ensure(hn.db);
  return hn;
}
function thread(hn: Harness, o: { title: string; members?: string[]; project?: string | undefined; reach?: "project" | "people"; listed?: boolean }) {
  const t = insertThread(hn.ctx, {
    kind: "chat",
    title: o.title,
    starter: DANA,
    listed: o.listed ?? true,
    projectId: o.project === undefined ? PRJ : o.project,
    reach: o.reach ?? "project",
  });
  addMember(hn.ctx, t.id, DANA, "owner");
  for (const m of o.members ?? []) addMember(hn.ctx, t.id, m);
  return t;
}
const say = (hn: Harness, id: string, author: string, body = "hello") => insertMessage(hn.ctx, id, { author, kind: author.startsWith("agt_") ? "agent" : "text", body });
const lines = async (hn: Harness, ctx = hn.ctx, extra: Record<string, unknown> = {}) =>
  Object.fromEntries(((await h["threads.list_with_state"]!(ctx, { projectId: PRJ, ...extra })).threads as Loose[]).map((r) => [r.title, r.line]));

test("each thread of the project gets the line its log gives, newest talk first", async () => {
  const hn = world();
  const quiet = thread(hn, { title: "Quiet" });
  hn.advance(2 * HOUR);
  const talk = thread(hn, { title: "Talk", members: [MAYA] });
  say(hn, talk.id, MAYA);
  hn.advance(2 * HOUR);
  const out = await h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ });
  assert.deepEqual(out.threads.map((r: Loose) => r.title), ["Talk", "Quiet"]);
  assert.equal(out.total, 2);
  const byTitle = Object.fromEntries(out.threads.map((r: Loose) => [r.title, r]));
  assert.equal(byTitle["Talk"].line, "Alina replied 2 hours ago");
  assert.equal(byTitle["Talk"].lineKind, "quiet");
  assert.equal(byTitle["Quiet"].line, "No messages yet");
  assert.equal(byTitle["Quiet"].working, false);
  void quiet;
});

test("done and open are told apart, and a closed thread says when", async () => {
  const hn = world();
  const a = thread(hn, { title: "Open one" });
  const b = thread(hn, { title: "Done one" });
  await h["threads.close"]!(hn.ctx, { threadId: b.id });
  assert.deepEqual(Object.keys(await lines(hn)), ["Open one"], "open is the default");
  assert.deepEqual(await lines(hn, hn.ctx, { state: "done" }), { "Done one": "Done today" });
  assert.deepEqual(Object.keys(await lines(hn, hn.ctx, { state: "all" })).sort(), ["Done one", "Open one"]);
  void a;
});

test("a question that waits is for the person the turn was for; another viewer reads their name", async () => {
  const hn = world();
  const t = thread(hn, { title: "Pricing", members: [MAYA] });
  hn.seedQuestion(t.id, { mode: "free" });
  insertMessage(hn.ctx, t.id, { author: INTAKE, kind: "agent", body: "", askedBy: DANA });
  assert.equal((await lines(hn))["Pricing"], "Waiting for your answer");
  assert.equal((await lines(hn, hn.person(MAYA)))["Pricing"], "Waiting for Ivan");
});

test("the engine's turns: running with the agent's name, stopped with its words, queued", async () => {
  const run = world([{ turnId: "trn_a", agentId: INTAKE, asker: DANA, engine: "claude_code", state: "running", startedAt: 1_759_999_000_000 }]);
  thread(run, { title: "Running" });
  assert.equal((await lines(run))["Running"], "Otto is working");
  const rows = (await h["threads.list_with_state"]!(run.ctx, { projectId: PRJ })).threads;
  assert.equal(rows[0].working, true);

  const stopped = world([{ turnId: "trn_b", agentId: INTAKE, asker: DANA, engine: "claude_code", state: "failed", startedAt: 1_759_999_000_000, endedAt: 1_759_999_500_000, error: { code: "rate_limited" } }]);
  thread(stopped, { title: "Stopped" });
  assert.equal((await lines(stopped))["Stopped"], "Stopped: Claude is at its limit");

  const parked = world([{ turnId: "trn_c", agentId: INTAKE, asker: DANA, engine: "claude_code", state: "waiting", startedAt: 1_759_999_000_000 }]);
  thread(parked, { title: "Parked" });
  assert.equal((await lines(parked))["Parked"], "Waiting for your OK");

  const next = world([{ turnId: "trn_d", agentId: INTAKE, asker: DANA, engine: "claude_code", state: "queued", startedAt: 1_759_999_000_000 }]);
  thread(next, { title: "Next" });
  assert.equal((await lines(next))["Next"], "Otto is next");
});

test("an engine that cannot answer leaves the line to the last message, and the list still works", async () => {
  const hn = world("fail");
  const t = thread(hn, { title: "Plain", members: [MAYA] });
  say(hn, t.id, MAYA);
  assert.equal((await lines(hn))["Plain"], "Alina replied just now");
});

test("a thread narrowed to some people is left out for anyone else, and is not counted", async () => {
  const hn = world();
  thread(hn, { title: "Open to the team", members: [MAYA, LEO] });
  thread(hn, { title: "Just two", members: [MAYA], reach: "people" });
  const asLeo = await h["threads.list_with_state"]!(hn.person(LEO), { projectId: PRJ });
  assert.deepEqual(asLeo.threads.map((r: Loose) => r.title), ["Open to the team"]);
  assert.equal(asLeo.total, 1, "a thread you may not read is not even counted");
  const asMaya = await h["threads.list_with_state"]!(hn.person(MAYA), { projectId: PRJ });
  assert.equal(asMaya.total, 2);
  // an agent acting for someone outside it gets the same answer as that someone
  const agentForLeo = await h["threads.list_with_state"]!(hn.agent(INTAKE, LEO), { projectId: PRJ });
  assert.ok(!agentForLeo.threads.some((r: Loose) => r.title === "Just two"));
});

test("threads of other projects, helpers and folded tombstones are not in the project's list", async () => {
  const hn = world();
  thread(hn, { title: "Mine" });
  thread(hn, { title: "Other project", project: "prj_beta" });
  thread(hn, { title: "Helper job", listed: false });
  const gone = thread(hn, { title: "Folded" });
  hn.db.run("UPDATE chat_thread SET foldedInto = ? WHERE id = ?", "thr_x", gone.id);
  assert.deepEqual(Object.keys(await lines(hn)), ["Mine"]);
});

test("a private chat put in the project's folder is listed for the person in it, and for nobody else", async () => {
  const folderId = "fld_alpha";
  const hn = harness({
    calls: {
      "projects.get": (i) => {
        if (i["projectId"] !== PRJ) throw new Error("no such project");
        return { project: { projectId: PRJ, folderId } };
      },
    },
  });
  ensure(hn.db);
  const chat = (title: string, more: Loose = {}) => {
    const t = insertThread(hn.ctx, { kind: "chat", title, starter: DANA, listed: true, folderId, ...more });
    addMember(hn.ctx, t.id, DANA, "owner");
  };
  thread(hn, { title: "Of the project", members: [LEO] });
  chat("Filed by hand");
  chat("Went on with", { scopeType: "imported_session", scopeId: "ses_1" });
  chat("In another folder", { folderId: "fld_beta" });
  chat("Moved to another project", { projectId: "prj_beta", reach: "people" });
  chat("About a task", { scopeType: "task", scopeId: "tsk_1" });
  const titles = async (ctx: Harness["ctx"], projectId = PRJ) => {
    const out = await h["threads.list_with_state"]!(ctx, { projectId, withLine: false });
    assert.equal(out.total, out.threads.length);
    return out.threads.map((r: Loose) => r.title).sort();
  };
  assert.deepEqual(await titles(hn.ctx), ["Filed by hand", "Of the project", "Went on with"]);
  assert.deepEqual(await titles(hn.person(LEO)), ["Of the project"], "somebody else on the project does not see it, and it is not counted");
  assert.deepEqual(await titles(hn.agent(INTAKE, LEO)), ["Of the project"]);
  assert.deepEqual(await titles(hn.ctx, "prj_beta"), ["Moved to another project"], "a project that can not be read still lists its own");
});

test("withLine false leaves the lines out and asks the engine nothing; a page is cut and continued", async () => {
  const hn = world();
  for (const n of ["a", "b", "c"]) thread(hn, { title: n });
  const calls = () => hn.callLog.filter((c) => c.cap === "engine.turns.list").length;
  const plain = await h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ, withLine: false, limit: 2 });
  assert.equal(plain.threads.length, 2);
  assert.equal(plain.threads[0].line, undefined);
  assert.equal(calls(), 0);
  const more = await h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ, withLine: false, limit: 2, cursor: plain.next });
  assert.equal(more.threads.length, 1);
  assert.equal(more.next, undefined);
  assert.equal(await failure(() => h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ, cursor: "thr_nope" })), "validation.bad_input");
  assert.equal(await failure(() => h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ, limit: 0 })), "validation.bad_input");
});

test("a line is in the viewer's time", async () => {
  const hn = world();
  const t = thread(hn, { title: "Done" });
  await h["threads.close"]!(hn.ctx, { threadId: t.id });
  hn.advance(10 * HOUR);
  const west = await h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ, state: "done", tzOffsetMin: -600 });
  assert.match(west.threads[0].line, /^Done (today|yesterday)$/);
});

test("a running thread says what its agent is on, and stays plain when that cannot be read", async () => {
  const running: Turns = [{ turnId: "trn_a", agentId: INTAKE, asker: DANA, engine: "claude_code", state: "running", startedAt: 1_759_999_000_000 }];
  const cases: Array<[Turns | "fail", string]> = [
    [[{ turnId: "trn_a", agentId: INTAKE, text: "secret words", step: "Reading pricing.md" }], "Otto is reading pricing.md"],
    [[{ turnId: "trn_a", agentId: INTAKE, text: "", step: "Working" }], "Otto is working"],
    [[{ turnId: "trn_a", agentId: INTAKE, text: "secret words" }], "Otto is working"],
    [[{ turnId: "trn_z", agentId: INTAKE, text: "", step: "Reading other.md" }], "Otto is working"],
    ["fail", "Otto is working"],
  ];
  for (const [live, want] of cases) {
    const hn = world(running, live);
    thread(hn, { title: "Running" });
    assert.equal((await lines(hn))["Running"], want);
  }
  const quiet = world();
  thread(quiet, { title: "Quiet" });
  await lines(quiet);
  assert.equal(quiet.callLog.filter((c) => c.cap === "engine.live_turns").length, 0, "nothing runs, so nothing more is asked");
});

test("the threads beside a chat: only those that carried on from it, for whoever may read that chat, and for nobody else", async () => {
  const hn = world();
  const main = thread(hn, { title: "Otto", project: "" });
  thread(hn, { title: "Elsewhere" });
  const beside = insertThread(hn.ctx, { kind: "chat", title: "Beside", starter: DANA, listed: true, parentThreadId: main.id });
  addMember(hn.ctx, beside.id, DANA, "owner");
  const list = async (ctx: Harness["ctx"]) => h["threads.list_with_state"]!(ctx, { parentThreadId: main.id, state: "all" });
  const mine = await list(hn.ctx);
  assert.deepEqual([mine.threads.map((r: Loose) => r.title), mine.total], [["Beside"], 1]);
  const theirs = await list(hn.person(LEO));
  assert.deepEqual([theirs.threads, theirs.total], [[], 0]);
});

test("beside a chat, the thread of a job or a reply is listed although no list of chats shows it", async () => {
  const hn = world();
  const main = thread(hn, { title: "Otto", project: "" });
  const job = insertThread(hn.ctx, { kind: "thread", title: "Book flights", starter: DANA, listed: false, parentThreadId: main.id });
  addMember(hn.ctx, job.id, DANA, "owner");
  const got = await h["threads.list_with_state"]!(hn.ctx, { parentThreadId: main.id, state: "open" });
  assert.deepEqual(got.threads.map((r: Loose) => r.title), ["Book flights"]);
  assert.ok(!(await h["threads.list_with_state"]!(hn.ctx, { state: "all" })).threads.some((r: Loose) => r.title === "Book flights"));
});

test("a thread I archived is left out of the project list, and comes marked when the list asks for it", async () => {
  const hn = world();
  thread(hn, { title: "Kept" });
  const gone = thread(hn, { title: "Put away" });
  await h["threads.archive"]!(hn.ctx, { threadId: gone.id });
  assert.deepEqual(Object.keys(await lines(hn)), ["Kept"]);
  const out = await h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ, withArchived: true });
  assert.deepEqual(Object.fromEntries(out.threads.map((r: Loose) => [r.title, r.archived === true])), { "Kept": false, "Put away": true });
});

test("a project thread says how much is new for the asker, so a folded list can keep it in view", async () => {
  const hn = world();
  const talk = thread(hn, { title: "Talk", members: [MAYA] });
  const unread = async () => ((await h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ })).threads as Loose[])[0]!.unread ?? 0;
  say(hn, talk.id, DANA);
  assert.equal(await unread(), 0, "my own message is not new to me");
  say(hn, talk.id, MAYA);
  say(hn, talk.id, MAYA);
  assert.equal(await unread(), 2);
  await h["threads.mark_read"]!(hn.ctx, { threadId: talk.id });
  assert.equal(await unread(), 0);
});
