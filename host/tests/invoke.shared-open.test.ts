// In a chat others read, an agent gets a thing only when everybody there may open it. A thing that is not there, one closed to the agent and one closed to somebody in the chat sound the same.
import test from "node:test";
import assert from "node:assert/strict";
import { makeError, VyreErr } from "../src/invoke.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import { chat } from "./shared-open-kit.ts";

test("closed to somebody here, closed to the agent and not there at all are one answer, and nothing is read", async () => {
  const c = chat();
  const [some, agent, none] = [await c.refusal("fil_dana"), await c.refusal("fil_shut"), await c.refusal("fil_nothing")];
  assert.equal(some, none);
  assert.equal(agent, none);
  assert.deepEqual([c.ran, c.read()], [[], []], "the answer that follows can be posted");
});
test("the asker is told in private only about a thing they may open", async () => {
  const c = chat();
  await c.refusal("fil_nothing");
  await c.refusal("fil_shut");
  assert.equal(c.told(), false);
  await c.refusal("fil_dana");
  assert.equal(c.told(), true);
});
test("what everybody here may open is opened, and so is all of it in a chat nobody else reads", async () => {
  const c = chat();
  await c.open("fil_open");
  assert.deepEqual(c.read(), ["fil_open"]);
  const alone = chat(false);
  await alone.open("fil_dana");
  assert.deepEqual(alone.read(), ["fil_dana"]);
  assert.notEqual(await alone.refusal("fil_shut"), await alone.refusal("fil_nothing"), "alone, the agent still hears that it can ask for access");
});
test("the agent's own files stay open to it, and count as read", async () => {
  const c = chat();
  await c.open("fil_own");
  assert.deepEqual(c.read(), ["fil_own"]);
});
test("a check that breaks opens nothing", async () => {
  const c = chat(true, { closedThere: async () => { throw new Error("no answer"); } });
  await assert.rejects(c.open("fil_dana"));
  assert.deepEqual(c.ran, []);
});
test("a goal closed to somebody here, and one that is not there, are the same answer whatever reads or changes it, and nothing is read", async () => {
  const namedThere = async (_asker: string, _thread: string, id: string) =>
    (id === "gol_none" ? "gone" : id === "gol_dana" ? "closed" : "open") as "gone" | "closed" | "open";
  for (const name of ["goals.get", "goals.progress"]) {
    const say = (c: ReturnType<typeof chat>, input: object): Promise<string> =>
      c.call(name, input).then(
        () => "opened",
        (e: { error: { traceId?: string } }) => JSON.stringify({ ...e.error, traceId: "" }),
      );
    const c = chat(true, { namedThere });
    assert.equal(await say(c, { goalId: "gol_none" }), await say(c, { goalId: "gol_dana" }));
    assert.match(await say(c, { goalId: "gol_dana" }), /permission.not_found/);
    assert.match(
      await say(c, { someNewField: ["gol_open", "gol_dana"] }),
      /permission.not_found/,
      "in a list, and in a field nobody has seen before",
    );
    assert.deepEqual([c.ran, c.read()], [[], []]);
    assert.equal(await say(c, { goalId: "gol_open" }), "opened");
    assert.equal(
      await say(chat(false, { namedThere }), { goalId: "gol_dana" }),
      "opened",
      "alone with the agent nothing changes",
    );
  }
});
test("the asker is told of a closed goal in private, and not of one that is not there", async () => {
  for (const [is, told] of [
    ["closed", true],
    ["gone", false],
  ] as const) {
    const c = chat(true, { namedThere: async () => is });
    await assert.rejects(c.call("goals.get", { goalId: "gol_x" }));
    assert.equal(c.told(), told);
  }
});
test("a closed thing that a question is only about, and one that is not there, are the same answer too", async () => {
  const c = chat();
  const say = (input: object): Promise<string> => c.call("events.list", input).then(() => "opened", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  const none = await say({ subject: { type: "file", id: "fil_nothing" } });
  assert.match(none, /permission.not_found/);
  for (const input of [{ subject: { type: "file", id: "fil_dana" } }, { someNewField: ["fil_open", "fil_dana"] }]) assert.equal(await say(input), none);
  assert.deepEqual([c.ran, c.read(), c.told()], [[], [], true]);
  assert.equal(await say({ subject: { type: "file", id: "fil_open" } }), "opened");
});
test("a read that keeps its own list of what it showed does not say that a closed project is there either", async () => {
  const c = chat();
  const say = (projectId: string): Promise<string> => c.call("forum.feed", { projectId }).then(() => "opened", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  assert.match(await say("fil_dana"), /permission.not_found/);
  assert.equal(await say("fil_dana"), await say("fil_nothing"));
  assert.deepEqual(c.ran, []);
  assert.equal(await say("fil_open"), "opened");
});
test("events and old chats of a closed thing are left out of what the agent gets", async () => {
  const c = chat();
  const line = (id: string) => ({ subject: { type: "file", id }, payload: { title: id } });
  const got = (await c.call("events.list", { gives: JSON.stringify({ events: [line("fil_open"), line("fil_dana"), { payload: { title: "of nothing" } }] }) })) as { output: object };
  assert.deepEqual(got.output, { events: [line("fil_open")] }, "and the agent is not told that something is missing");
  assert.equal(c.told(), true, "the person who asked is, in private");
  const hits = (await c.call("chat.transcript.search", { gives: JSON.stringify({ hits: [{ threadId: "fil_dana", snippet: "310k" }] }) })) as { output: { hits: unknown[] } };
  assert.deepEqual(hits.output.hits, []);
});
test("a closed task found by its short key is a key that names nothing, and the agent hears no more than that", async () => {
  const c = chat();
  const by = async (taskId: string | null) => ((await c.call("tasks.by_key", { gives: JSON.stringify({ taskId }) })) as { output: object }).output;
  assert.deepEqual(await by("fil_dana"), await by(null));
  assert.equal(c.told(), true);
  assert.deepEqual(await by("fil_open"), { taskId: "fil_open" });
});
test("a guess about a closed thing, in any list, is answered like a guess about nothing", async () => {
  const c = chat();
  const ask = async (rows: string[], more: object = {}, input: object = { filter: { name: "Birch" } }): Promise<unknown> =>
    ((await c.call("notes.list", { ...input, gives: JSON.stringify({ rows: rows.map((id) => ({ id, name: id })), ...more }) })) as { output: unknown }).output;
  assert.deepEqual(await ask(["fil_dana"], { total: 1, nextCursor: null }), await ask([], { total: 0, nextCursor: null }));
  assert.equal(c.told(), true, "the person who asked hears in private that something is not shown");
  assert.deepEqual(await ask(["fil_dana"], { total: 9, nextCursor: "p2" }), await ask([], { total: 0, nextCursor: null }), "no next page gives it away");
  assert.deepEqual(await ask(["fil_open", "fil_dana"], { total: 2 }), { rows: [{ id: "fil_open", name: "fil_open" }], total: 1 });
  assert.deepEqual(await ask(["fil_open"], { total: 9, next: "p2" }), await ask(["fil_open", "fil_dana"], { total: 9, next: "p2" }), "a longer list says no number, cut or not");
  assert.ok(!c.read().includes("fil_dana"), "so the answer can be posted");
});
test("the agent's own file stays in a list", async () => {
  const got = (await chat().call("records.query", { gives: JSON.stringify({ rows: [{ id: "fil_own", name: "mine" }] }) })) as { output: unknown };
  assert.deepEqual(got.output, { rows: [{ id: "fil_own", name: "mine" }] });
});
test("a closed thing can not be changed from here either, and sounds like one that is not there", async () => {
  const c = chat();
  const change = (fileId: string): Promise<string> => c.call("files.rename", { fileId }).then(() => "changed", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  const none = await change("fil_nothing");
  assert.match(none, /permission.not_found/);
  assert.equal(await change("fil_dana"), none);
  assert.equal(await change("fil_shut"), none);
  assert.deepEqual([c.ran, c.told()], [[], true], "nothing ran, and the person who asked hears it in private");
  assert.deepEqual([await change("fil_open"), await change("fil_own")], ["changed", "changed"]);
  const alone = chat(false);
  await alone.call("files.rename", { fileId: "fil_dana" });
  assert.equal(alone.ran.length, 1);
});
test("putting something in a place that is closed to somebody here is not opening it", async () => {
  await chat().call("channels.join", { channelId: "chn_dana" });
});
test("the person who asked hears nothing in private when nothing was left out", async () => {
  const c = chat();
  await c.call("records.query", { filter: { name: "Birch" }, gives: JSON.stringify({ rows: [{ id: "fil_open", name: "Birch" }], total: 1 }) });
  assert.equal(c.told(), false);
});
/** A table of these rows, a page of two at a time, and what a count of it says. */
const table = (ids: string[], asked: unknown[] = []): Partial<InvokeDeps> => ({
  handler: (name: string) => async (_ctx: unknown, input: unknown) => {
    if (name === "records.counts") return { count: ids.length };
    const { cursor, ...rest } = input as { cursor?: string };
    asked.push(rest);
    const at = Number(cursor ?? 0);
    return { rows: ids.slice(at, at + 2).map((id) => ({ id })), ...(at + 2 < ids.length ? { next: String(at + 2) } : {}) };
  },
});
test("a count in a chat others read counts only what everybody there may open, over every page and with the same filter", async () => {
  const count = async (ids: string[], shared = true, asked: unknown[] = []): Promise<unknown> =>
    ((await chat(shared, table(ids, asked)).call("records.counts", { type: "deal", filter: { name: "Birch" } })) as { output: unknown }).output;
  const asked: { type?: string; filter?: unknown }[] = [];
  assert.deepEqual(await count(["fil_dana"], true, asked), await count([]), "a guess about a closed row is a guess about nothing");
  assert.deepEqual([asked[0]?.type, asked[0]?.filter], ["deal", { name: "Birch" }]);
  assert.deepEqual(await count(["fil_dana", "fil_dana", "fil_open", "fil_dana", "fil_own"]), { count: 2 }, "a page that is all closed is not the end");
  assert.deepEqual(await count(["fil_dana", "fil_open"], false), { count: 2 }, "alone with the agent nothing changes");
});
test("the person who asked hears in private that a count left something out, and only then", async () => {
  for (const [ids, told] of [[["fil_dana"], true], [["fil_open"], false]] as const) {
    const c = chat(true, table([...ids]));
    await c.call("records.counts", { type: "deal" });
    assert.equal(c.told(), told);
  }
});
/** Every page an agent gets of this table when it asks for so many at a time, each call with its own key as an agent's calls have: the rows, and whether there is more. */
const pagesOf = async (c: ReturnType<typeof chat>, name: string, limit: number): Promise<[string[], boolean][]> => {
  const out: [string[], boolean][] = [];
  for (let cursor: string | undefined, go = true; go; go = cursor !== undefined) {
    const { output } = (await c.call(name, { type: "deal", q: "Birch", limit, idempotencyKey: `key_${out.length}`, ...(cursor === undefined ? {} : { cursor }) })) as { output: { rows: { id: string }[]; next?: string } };
    out.push([output.rows.map((r) => r.id), output.next !== undefined]);
    cursor = output.next;
  }
  return out;
};
test("a page of records in a chat others read is filled past the closed ones, and says there is more only when more open ones follow", async () => {
  for (const name of ["records.query", "records.search"]) {
    const guess = async (ids: string[]): Promise<unknown> => ((await chat(true, table(ids)).call(name, { type: "deal", q: "Birch", limit: 1 })) as { output: unknown }).output;
    assert.deepEqual(await guess(["fil_dana", "fil_dana", "fil_dana"]), await guess([]), "a guess about closed rows is a guess about nothing");
    assert.deepEqual(await pagesOf(chat(true, table(["fil_dana", "fil_open", "fil_dana", "fil_dana", "fil_own", "fil_dana"])), name, 1), [[["fil_open"], true], [["fil_own"], false]]);
    assert.deepEqual(await pagesOf(chat(false, table(["fil_dana", "fil_open"])), name, 1), [[["fil_dana", "fil_open"], false]], "alone with the agent the list is as it was");
  }
});
test("a list of records in a chat others read counts as read, tells the asker what was left out, and marks what came in once", async () => {
  const seen: unknown[] = [];
  const marked: unknown[] = [];
  const c = chat(true, {
    ...table(["fil_dana", "fil_open"]),
    gate: { seen: async (_c: unknown, _i: unknown, out: unknown) => void seen.push(out) } as never,
    textSource: { arriving: () => ({}), begin: () => null, read: async (_c: unknown, _i: unknown, out: unknown) => void marked.push(out) } as never,
  });
  await c.call("records.query", { type: "deal" });
  assert.ok(c.read().includes("fil_open") && !c.read().includes("fil_dana"));
  assert.equal(c.told(), true);
  assert.deepEqual([seen, marked], [[{ rows: [{ id: "fil_open" }] }], [{ rows: [{ id: "fil_open" }] }]]);
});
test("a closed thing named in a question about records is one that is not there", async () => {
  const c = chat(true, table(["fil_open"]));
  const says = (id: string): Promise<string> => c.call("records.query", { type: "deal", filter: { value: id } }).then(() => "done", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  assert.match(await says("tsk_dana"), /permission.not_found/);
  assert.equal(await says("tsk_dana"), await says("tsk_none"));
});
test("a cursor from another list, or made up, is refused in words", async () => {
  await assert.rejects(chat(true, table(["fil_open"])).call("records.query", { type: "deal", cursor: "2" }), (e: { error: { code: string } }) => e.error.code === "validation.bad_input");
});
const holder = (more: Partial<InvokeDeps> = {}): Partial<InvokeDeps> => ({ worksOn: (taskId, agent) => taskId === "tsk_dana" && agent === "agt_x", ...more });
const failing = (code: string, message: string, details: object): Partial<InvokeDeps> =>
  holder({ handler: () => async () => { throw new VyreErr(makeError(code as never, "0".repeat(32), { message, details } as never)); } });
const saidBy = (c: ReturnType<typeof chat>, name: string): Promise<string> =>
  c.call(name, { taskId: "tsk_dana" }).then(() => "done", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
test("an agent hands in a closed task it works on, and hears back only that it worked", async () => {
  const gives = JSON.stringify({ task: { id: "tsk_dana", state: "done", title: "ZEBRA", workingNotes: { a: "310k" } }, next: "done", from: "doing" });
  const submit = async (shared: boolean): Promise<unknown> => ((await chat(shared, holder()).call("tasks.submit", { taskId: "tsk_dana", gives })) as { output: unknown }).output;
  assert.deepEqual(await submit(true), { task: { id: "tsk_dana", state: "done" }, next: "done" });
  assert.deepEqual(await submit(false), JSON.parse(gives), "alone with the agent nothing changes");
  await assert.rejects(chat(true, holder()).call("tasks.rename", { taskId: "tsk_dana" }), "it changes nothing else on it");
});
test("a closed task the agent does not work on is not there for a report either", async () => {
  const c = chat(true, holder({ worksOn: () => false }));
  const none = await c.call("tasks.submit", { taskId: "tsk_none" }).then(() => "done", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  assert.match(none, /permission.not_found/);
  for (const name of ["tasks.submit", "tasks.working_notes.set"]) assert.equal((await saidBy(c, name)).replace(name, "tasks.submit"), none);
  assert.deepEqual([c.ran, c.told()], [[], true]);
  assert.match(await saidBy(chat(true, { worksOn: undefined } as never), "tasks.submit"), /permission.not_found/, "when nobody can say who works on it, it is not opened");
});
test("a refused report on a closed task does not say what is on it, and one that only says whose turn it is stays", async () => {
  const stale = failing("validation.precondition_failed", "It now says: 310k", { reason: "stale_version", current: { a: "310k" } });
  const said = await saidBy(chat(true, stale), "tasks.working_notes.set");
  assert.match(said, /validation.precondition_failed/);
  assert.doesNotMatch(said, /310k|stale/);
  assert.match(await saidBy(chat(false, stale), "tasks.working_notes.set"), /310k/, "alone with the agent it reads the note and tries again");
  assert.match(await saidBy(chat(true, failing("validation.precondition_failed", "It is not your move now.", { reason: "not_your_turn" })), "tasks.submit"), /not your move/);
});
const own = (more: Partial<InvokeDeps> = {}): Partial<InvokeDeps> => ({ chatIsFor: (taskId, chats) => /^tsk_(dana|shut)$/.test(taskId) && chats.length > 0, ...more });
test("the agent reads the closed task its chat is for, it counts as read, and nothing else about it opens", async () => {
  const c = chat(true, own());
  await c.call("tasks.get", { taskId: "tsk_dana", gives: JSON.stringify({ task: { id: "tsk_dana", title: "ZEBRA" }, blocks: [{ id: "fil_dana", title: "a closed one beside it" }] }) }).then((r) => {
    const said = JSON.stringify(r);
    assert.match(said, /ZEBRA/);
    assert.doesNotMatch(said, /beside it/);
  });
  assert.ok(c.read().includes("tsk_dana"), "so what the agent answers is held to who may open the task");
  await assert.rejects(c.call("tasks.history", { taskId: "tsk_dana" }));
  await assert.rejects(c.call("tasks.rename", { taskId: "tsk_dana" }));
});
test("a closed task of another chat, or one the person who asks can not open, stays not there", async () => {
  const said = async (more: Partial<InvokeDeps>, taskId: string): Promise<string> => chat(true, more).call("tasks.get", { taskId }).then(() => "opened", (e: { error: object }) => JSON.stringify({ ...e.error, traceId: "" }));
  const none = await said(own(), "tsk_none");
  assert.match(none, /permission.not_found/);
  assert.equal(await said(own({ chatIsFor: () => false }), "tsk_dana"), none);
  assert.equal(await said({}, "tsk_dana"), none, "when nobody can say which task a chat is for");
  assert.equal(await said(own(), "tsk_shut"), none);
});
