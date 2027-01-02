// A saved link to a record, a task or a channel, as the person who presses it meets it: the thing itself, a page that says it is not there, or a try again.
import test from "node:test";
import assert from "node:assert/strict";
import { findPlace, notFoundWords, toFind } from "./found.ts";

type Answers = Record<string, unknown>;
const space =
  (answers: Answers) =>
  async (cap: string, input: unknown): Promise<never> => {
    const a = answers[cap];
    const out = typeof a === "function" ? (a as (i: unknown) => unknown)(input) : a;
    if (out === undefined) throw { code: "validation.not_found" };
    return out as never;
  };
const no = (code: string) => (): never => {
  throw { code };
};

test("only a link of this kind waits for the Space", () => {
  assert.deepEqual(toFind("/v2/open/record/rec_1"), { kind: "record", id: "rec_1" });
  for (const at of ["/v2", "/v2/c/thr_1", "/v2/w/data/contact~rec_1", "/open/record/rec_1"]) assert.equal(toFind(at), null, at);
});

test("a link that was cut off or mistyped says it is not here, and never asks to try again", async () => {
  const bad = no("validation.bad_input");
  const call = space({ "schema.types.list": { types: [{ key: "contact" }] }, "records.get": bad, "tasks.get": bad, "channels.get": bad });
  const at = (path: string) => findPlace(toFind(path)!, call);
  assert.equal(await at("/v2/open/record/rec_"), "/v2/w/data/~rec_");
  assert.equal(await at("/v2/open/task/tsk_"), "/v2/c/tsk_");
  assert.equal(await at("/v2/open/channel/foo"), "/v2/c/foo");
  assert.equal(await at("/v2/open/record"), "/v2/w/data/~");
  assert.equal(await at("/v2/open"), "/v2");
});

test("a record opens on its own page, past a type this person may not read", async () => {
  const call = space({
    "schema.types.list": { types: [{ key: "payroll" }, { key: "contact" }] },
    "records.get": (i: { type: string }) => (i.type === "contact" ? { record: {} } : no("permission.no_grant")()),
  });
  assert.equal(await findPlace({ kind: "record", id: "rec_1" }, call), "/v2/w/data/contact~rec_1");
});

test("a task opens the chat it is worked on in, a channel its chat, a task with no chat is on the Tasks page", async () => {
  assert.equal(await findPlace({ kind: "task", id: "tsk_1" }, space({ "tasks.get": { task: { workerThread: "thr_1", threadId: "thr_2" } } })), "/v2/c/thr_1");
  assert.equal(await findPlace({ kind: "task", id: "tsk_1" }, space({ "tasks.get": { task: { title: "Approve" } } })), "/v2/w/tasks/tsk_1");
  assert.equal(await findPlace({ kind: "channel", id: "chn_1" }, space({ "channels.get": { channel: { mainThreadId: "thr_3" } } })), "/v2/c/thr_3");
});

test("what is gone or closed opens the page that says so", async () => {
  assert.equal(await findPlace({ kind: "record", id: "rec_1" }, space({ "schema.types.list": { types: [{ key: "contact" }] } })), "/v2/w/data/~rec_1");
  assert.equal(await findPlace({ kind: "task", id: "tsk_1" }, space({ "tasks.get": no("permission.no_grant") })), "/v2/c/tsk_1");
});

test("a Space that does not answer is said, never taken for a thing that is gone", async () => {
  for (const kind of ["record", "task", "channel"])
    await assert.rejects(findPlace({ kind, id: "x_1" }, space({ "schema.types.list": no("net.offline"), "tasks.get": no("net.offline"), "channels.get": no("net.offline") })), kind);
});

test("a Space that was not reached is said in our words, a refusal in the Space's own", () => {
  assert.equal(notFoundWords(new TypeError("Failed to fetch")), "Couldn’t reach Vyre. Check your connection and try again.");
  assert.equal(notFoundWords({ code: "internal.unexpected", message: "Something went wrong on our side." }), "Something went wrong on our side. Try again. If it keeps happening, report a problem.");
  assert.equal(notFoundWords({ code: "permission.no_grant", message: "Ask Dana to share it." }), "Ask Dana to share it.");
});

const inProject = (chats: string[], thread: Record<string, unknown> = {}): Answers => ({
  "threads.get": { thread: { threadId: "thr_1", kind: "chat", projectId: "prj_1", ...thread } },
  "projects.get": { project: { projectId: "prj_1" } },
  "threads.list_with_state": { threads: chats.map((threadId) => ({ threadId })) },
});
const chat = { kind: "thread", id: "thr_1" };

test("a chat of a project opens inside the project, from its own link and from a task's", async () => {
  assert.equal(await findPlace(chat, space(inProject(["thr_2", "thr_1"]))), "/v2/p/prj_1/t/thr_1");
  assert.equal(await findPlace(chat, space(inProject([], { kind: "channel" }))), "/v2/p/prj_1/t/thr_1", "the main chat is not a row of the list");
  assert.equal(await findPlace({ kind: "task", id: "tsk_1" }, space({ ...inProject(["thr_1"]), "tasks.get": { task: { workerThread: "thr_1" } } })), "/v2/p/prj_1/t/thr_1");
});

test("a chat opens alone when it is in no project, or the project would not show it", async () => {
  assert.equal(await findPlace(chat, space(inProject([], { projectId: undefined }))), "/v2/c/thr_1");
  assert.equal(await findPlace(chat, space(inProject(["thr_2"]))), "/v2/c/thr_1", "it is not in the project's list");
  assert.equal(await findPlace(chat, space({ ...inProject(["thr_1"]), "projects.get": no("permission.no_grant") })), "/v2/c/thr_1");
  assert.equal(await findPlace(chat, space({})), "/v2/c/thr_1", "a chat that is gone says so on its own page");
  assert.equal(await findPlace(chat, space(inProject(["thr_1"])), true), "/v2/c/thr_1", "a guest has no projects");
});

test("a chat link waits for a Space that does not answer", async () => {
  await assert.rejects(findPlace(chat, space({ "threads.get": no("net.offline") })));
  await assert.rejects(findPlace(chat, space({ ...inProject(["thr_1"]), "threads.list_with_state": no("net.offline") })));
});
