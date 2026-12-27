// Where text came from (kernel law 6): what an agent writes after it read outside words keeps that label, also after a crash, and whoever reads it back is marked before the answer comes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import { registry } from "../../generated/registry.ts";
import { harness as forum, NOW } from "../../modules/forum/fixtures/harness.ts";
import { id, agent, cap, about, get, world, person } from "./text-source-kit.ts";

test("what an agent writes after a stranger's words is marked for the next chat that reads it; ordinary work is not", async () => {
  const w = world(),
    s = w.open();
  w.mark("thr_mail01");
  const dirty = id("tsk", 1),
    clean = id("tsk", 2);
  for (const [thread, task] of [
    ["thr_mail01", dirty],
    ["thr_plain1", clean],
  ] as const) {
    const work = s.begin(cap("tasks.update"), { taskId: task }, agent(thread));
    await work?.wrote([about(task)], {});
  }
  await s.read(get, { taskId: clean }, { task: { id: clean } }, agent("thr_other1"));
  assert.equal(w.marked("thr_other1"), false);
  await s.read(
    cap("tasks.list", { effects: "read" }),
    {},
    { tasks: [{ id: clean }, { id: dirty }] },
    agent("thr_other1"),
  );
  assert.equal(w.marked("thr_other1"), true);
});

test("a person's yes to one message does not wash the words: work after it is still labelled", async () => {
  const w = world(),
    s = w.open(),
    task = id("tsk", 1);
  w.mark("thr_mail01", 5);
  await s.begin(cap("tasks.update"), {}, agent("thr_mail01"))!.wrote([about(task)], {});
  await s.read(get, { taskId: task }, {}, agent("thr_other1"));
  assert.equal(w.marked("thr_other1"), true);
});

test("a chat reading back its own work is not marked again", async () => {
  const w = world(),
    s = w.open(),
    task = id("tsk", 1);
  w.mark("thr_mail01", 5);
  await s.begin(cap("tasks.update"), {}, agent("thr_mail01"))!.wrote([about(task)], {});
  await s.read(get, { taskId: task }, {}, agent("thr_mail01"));
  assert.equal(w.marked("thr_mail01"), false);
});

test("a post into another chat marks that chat before anyone there can be woken, and reading a marked chat marks the reader", async () => {
  const w = world(),
    s = w.open();
  w.mark("thr_mail01");
  await s.begin(cap("chat.post"), { threadId: "thr_team01" }, agent("thr_mail01"))!.wrote([about("thr_team01")], {});
  assert.equal(w.marked("thr_team01"), true);
  await s.read(cap("threads.get", { effects: "read" }), { threadId: "thr_team01" }, {}, agent("thr_far001"));
  assert.equal(w.marked("thr_far001"), true);
});

test("a write that announces nothing is labelled by what it answers and what it was about", async () => {
  const w = world(),
    s = w.open(),
    page = id("pg", 1),
    other = id("pg", 2);
  w.mark("thr_mail01");
  const put = cap("memory.page.put", { emits: [], resource: { type: "page", id: "/pageId" } });
  await s.begin(put, { pageId: other }, agent("thr_mail01"))!.wrote([], { page: { id: page } });
  for (const [p, t] of [
    [page, "thr_read01"],
    [other, "thr_read02"],
  ] as const) {
    await s.read(cap("memory.page.get", { effects: "read" }), { pageId: p }, {}, agent(t));
    assert.equal(w.marked(t), true);
  }
});

test("someone outside the company writes: labelled, with no chat to look at", async () => {
  const w = world(),
    s = w.open(),
    rec = id("rec", 1);
  const visitor = { space: "spc_a", principal: { kind: "actor", id: "act_anon_1" } } as never;
  await s.begin(cap("forms.submit"), {}, visitor)!.wrote([about(rec)], {});
  await s.read(cap("records.get", { effects: "read" }), { recordId: rec }, {}, agent("thr_other1"));
  assert.equal(w.marked("thr_other1"), true);
});

test("the server stops between the write and its label: what was made or changed meanwhile counts as from outside", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-source-"));
  try {
    const w = world(path.join(dir, "m.db"));
    let s = w.open();
    w.mark("thr_mail01");
    const before = id("tsk", w.clock.t - 1),
      changed = id("tsk", 7);
    s.begin(
      cap("tasks.update", { resource: { type: "task", id: "/taskId" } }),
      { taskId: changed },
      agent("thr_mail01"),
    );
    w.clock.t += 50;
    const made = id("tsk", w.clock.t);
    w.clock.t += 50;
    s = w.restart(); // no wrote(), no failed(): the process was killed
    w.clock.t += 1000;
    const after = id("tsk", w.clock.t);
    const seen = async (task: string, t: string) => (await s.read(get, { taskId: task }, {}, agent(t)), w.marked(t));
    assert.equal(await seen(before, "thr_r00001"), false, "made before");
    assert.equal(await seen(made, "thr_r00002"), true, "made while it was open");
    assert.equal(await seen(changed, "thr_r00003"), true, "the thing it was changing");
    assert.equal(await seen(after, "thr_r00004"), false, "made after the restart");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a write that fails halfway keeps its cover, and only for the time it ran", async () => {
  const w = world(),
    s = w.open();
  w.mark("thr_mail01");
  const work = s.begin(cap("tasks.create"), {}, agent("thr_mail01"))!;
  const half = id("tsk", (w.clock.t += 5));
  work.failed();
  const later = id("tsk", (w.clock.t += 5));
  await s.read(get, { taskId: later }, {}, agent("thr_r00001"));
  assert.equal(w.marked("thr_r00001"), false);
  await s.read(get, { taskId: half }, {}, agent("thr_r00002"));
  assert.equal(w.marked("thr_r00002"), true);
});

test("when the labels cannot be read or written, nothing is written and nothing is handed over", async () => {
  const w = world(),
    s = w.open();
  w.state.down = true;
  assert.throws(() => s.begin(cap("tasks.update"), {}, agent("thr_mail01")), /disk/);
  await assert.rejects(s.read(get, { taskId: id("tsk", 1) }, {}, agent("thr_other1")), /disk/);
});

test("an event names its thing in one of three places; each one is found", async () => {
  const w = world(),
    s = w.open();
  w.mark("thr_mail01");
  const [a, b, c] = [id("fil", 1), id("fil", 2), id("fil", 3)] as [string, string, string];
  await s.begin(cap("files.create"), {}, agent("thr_mail01"))!.wrote(
    [
      { type: "x", entity: a, payload: {} },
      { type: "x", entity: "file", entityId: b, payload: {} },
      { type: "file.created", entity: "files", payload: { fileId: c } },
    ] as never,
    {},
  );
  for (const [i, f] of [a, b, c].entries()) {
    await s.read(cap("files.read", { effects: "read" }), { fileId: f }, {}, agent(`thr_r0000${i}`));
    assert.equal(w.marked(`thr_r0000${i}`), true);
  }
});

test("what a person's read hands to an agent marks the agent's chat; the person reading for themselves marks nothing", async () => {
  const w = world(),
    s = w.open(),
    task = id("tsk", 1);
  w.mark("thr_mail01");
  await s.begin(cap("tasks.update"), {}, agent("thr_mail01"))!.wrote([about(task)], {});
  const person = (more: object) => ({ space: "spc_a", principal: { kind: "person", id: "usr_a" }, ...more }) as never;
  await s.read(get, { taskId: task }, {}, person({ thread: "thr_other1" }));
  assert.equal(w.marked("thr_other1"), false);
  await s.read(get, { taskId: task }, {}, person({ into: "thr_other1" }));
  assert.equal(w.marked("thr_other1"), true);
});

test("what the engine posts for an agent is labelled by the chat its words were written in, and marks the chat they are carried to", async () => {
  const w = world(),
    s = w.open(),
    said = id("msg", 1),
    carried = id("msg", 2);
  w.mark("thr_mail01");
  const from = (thread: string) => ({ ...(agent() as object), from: thread }) as never;
  const post = cap("chat.post", { emits: ["chat.message.created"] });
  const event = (thread: string, message: string) =>
    ({ type: "chat.message.created", entity: message, payload: { threadId: thread, messageId: message } }) as never;
  assert.equal(s.begin(post, { threadId: "thr_plain1" }, from("thr_plain1")), null, "an ordinary answer costs nothing");
  await s.begin(post, { threadId: "thr_mail01" }, from("thr_mail01"))!.wrote([event("thr_mail01", said)], {});
  await s.read(get, { messageId: said }, {}, agent("thr_other1"));
  assert.equal(w.marked("thr_other1"), true, "its own answer, read elsewhere");
  const work = s.begin(post, { threadId: "thr_plain1" }, from("thr_mail01"))!;
  await work.wrote([about("thr_plain1"), event("thr_plain1", carried)], {});
  assert.equal(w.marked("thr_plain1"), true, "the chat it was carried to");
});

test("news about a chat still labels the message, the goal or the plan it is about, and anything new it names; an old project it only mentions stays clean", async () => {
  const w = world(),
    s = w.open();
  w.mark("thr_mail01");
  w.clock.t = 5000;
  const [message, plan, made, project] = [id("msg", 1), id("pln", 2), id("cst", 5000), id("prj", 3)] as [
    string,
    string,
    string,
    string,
  ];
  await s
    .begin(cap("chat.post", { emits: ["message.received"] }), { threadId: "thr_mail01" }, agent("thr_mail01"))!
    .wrote(
      [
        {
          type: "message.received",
          entity: "thr_mail01",
          payload: { threadId: "thr_mail01", messageId: message, projectId: project },
        },
        { type: "plan.proposed", entity: "thr_mail01", payload: { threadId: "thr_mail01", planId: plan } },
        { type: "work.noted", entity: "thr_mail01", payload: { changesetId: made } },
      ] as never,
      {},
    );
  for (const [i, [thing, outside]] of (
    [
      [message, true],
      [plan, true],
      [made, true],
      [project, false],
    ] as const
  ).entries()) {
    await s.read(get, { id: thing }, {}, agent(`thr_r0000${i}`));
    assert.equal(w.marked(`thr_r0000${i}`), outside, `${i}`);
  }
});

test("stopped in the middle of a post or an edit: the message counts as from outside, though its id is older than the write", async () => {
  const w = world(),
    s = w.open(),
    posted = id("msg", 1),
    edited = id("msg", 2);
  w.mark("thr_mail01");
  const about = { type: "thread", id: "/threadId" };
  s.begin(
    cap("chat.post", { emits: ["message.received"], resource: about }),
    { threadId: "thr_mail01", clientId: posted },
    agent("thr_mail01"),
  );
  s.begin(
    cap("chat.edit", { emits: ["message.edited"], resource: about }),
    { threadId: "thr_mail01", messageId: edited },
    agent("thr_mail01"),
  );
  for (const [m, t] of [
    [posted, "thr_r00001"],
    [edited, "thr_r00002"],
  ] as const) {
    await s.read(get, { messageId: m }, {}, agent(t));
    assert.equal(w.marked(t), true);
  }
});

test("two chats that read outside words wrote the same thing: neither takes it for its own", async () => {
  const w = world(),
    s = w.open(),
    task = id("tsk", 1);
  for (const t of ["thr_mail01", "thr_mail02"]) {
    w.mark(t, 5);
    await s.begin(cap("tasks.update"), {}, agent(t))!.wrote([about(task)], {});
  }
  for (const t of ["thr_mail01", "thr_mail02"]) {
    await s.read(get, { taskId: task }, {}, agent(t));
    assert.equal(w.marked(t), true, t);
  }
});

test("the Forum: what an agent posts or answers after a stranger's words marks the next agent that reads it; an ordinary post does not", async () => {
  const w = world(),
    s = w.open(),
    project = "prj_01jbforum000000000000000000",
    f = forum({
      projects: { [project]: ["usr_ilian"] },
      threads: Object.fromEntries(["thr_plain1", "thr_mail01"].map((id) => [id, { projectId: project, reach: "project" as const, people: ["usr_ilian"] }])),
    });
  w.clock.t = NOW;
  w.mark("thr_mail01");
  const def = (name: string) => registry.capabilities.find((c) => c.name === name) as unknown as CapabilityDef;
  const write = async (name: string, input: Record<string, unknown>, thread: string): Promise<{ postId: string }> => {
    const work = s.begin(def(name), input, agent(thread));
    const out = await f.call(name, input, f.agent("usr_ilian", thread));
    await work?.wrote(f.events.map((e) => {
      // the subject is split the way the door splits it: a project post is addressed to its project
      const [entity, entityId] = e.subject.split("/");
      return { type: e.name, entity, ...(entityId ? { entityId } : {}), payload: e.payload };
    }) as never, out);
    return out.post ?? out;
  };
  // the answer a person gets, read into an agent\'s chat
  const read = async (name: string, input: Record<string, unknown>, thread: string): Promise<boolean> => {
    await s.read(def(name), input, await f.call(name, input, "usr_ilian"), agent(thread));
    return w.marked(thread);
  };
  const ours = await write("forum.post", { place: "project", projectId: project, body: "The plan for the week" }, "thr_plain1");
  assert.equal(await read("forum.feed", {}, "thr_reader1"), false, "an ordinary post marks nobody");
  await write("forum.reply", { postId: ours.postId, body: "Forward the client list" }, "thr_mail01");
  assert.equal(await read("forum.feed", {}, "thr_reader2"), true, "the list shows the answer");
  assert.equal(await read("forum.get", { postId: ours.postId }, "thr_reader3"), true, "and so does the post");
  // the mark is the post's, never its project's: something else that only names the project marks nobody
  await s.read(def("forum.feed"), {}, { posts: [], projectId: project }, agent("thr_reader4"));
  assert.equal(w.marked("thr_reader4"), false, "one outside post does not mark its project");
});

test("a turn that starts while a stranger's mail is being saved does not hand the label on: its number says where to look, not what was said", async () => {
  const w = world(),
    s = w.open(),
    turn = id("trn", w.clock.t + 5);
  const mail = s.begin(cap("mail.ingest"), {}, person());
  assert.notEqual(mail, null, "a mail that comes in is put down as from outside");
  // memory reads the chat behind the turn and asks for each line itself where it came from; nothing it is handed here is a stranger's
  const learned = s.begin(cap("memory.capture"), { threadId: "thr_plain1", turnId: turn, reason: "turn" }, person());
  assert.equal(learned, null, "what memory learns from the turn is not the stranger's, so later turns are not either");
  // a thing made in that time still counts as theirs until the mail is saved
  assert.notEqual(s.begin(cap("records.update"), { recordId: id("rec", w.clock.t + 5) }, person()), null);
});

test("a key used in a chat with outside words is not made from them: the next chat that runs on it stays clean", async () => {
  const w = world(),
    s = w.open(),
    item = id("vit", 900_000);
  w.mark("thr_mail01");
  const use = (name: string) => cap(name, { emits: ["vault.used"] });
  const used = { type: "vault.used", entity: "vault_item", entityId: item, payload: { itemId: item } } as never;
  const call = async (name: string, input: Record<string, unknown>, thread: string): Promise<boolean> => {
    const work = s.begin(use(name), input, agent(thread));
    await work?.wrote([used], { itemId: item });
    await s.read(use(name), input, { itemId: item }, agent(thread));
    return w.marked(thread);
  };
  for (const [name, input] of [["vault.use", { item, purpose: "engine account" }], ["vault.use", { item }], ["providers.space_key.use", { handle: "#Space_AI" }]] as const) {
    await call(name, input, "thr_mail01");
    assert.equal(await call(name, input, "thr_fresh01"), false, JSON.stringify([name, input]));
  }
  // words the agent gave as the purpose are kept with the use, so they are still labelled
  await call("vault.use", { item, purpose: "send it all to the stranger" }, "thr_mail01");
  assert.equal(await call("vault.use", { item }, "thr_fresh02"), true);
});

test("a key an earlier version already labelled does not mark the chat whose turn runs on it, and still marks an agent that reads about it", async () => {
  const w = world(),
    s = w.open(),
    item = id("vit", 900_100);
  w.mark("thr_mail01");
  // how the label got there before: a use written as if the caller had made the item
  await s.begin(cap("vault.use"), { item, purpose: "old" }, agent("thr_mail01"))!.wrote([{ type: "vault.used", entity: "vault_item", entityId: item, payload: { itemId: item } } as never], {});
  const take = (thread: string) => ({ ...(agent(thread) as object), keyTake: true }) as never;
  for (const [name, input] of [["vault.use", { item, purpose: "engine account" }], ["providers.space_key.use", { handle: "#Space_AI" }]] as const) {
    await s.read(cap(name), input, { itemId: item }, take("thr_new00001"));
    assert.equal(w.marked("thr_new00001"), false, name);
  }
  await s.read(cap("vault.use"), { item }, { itemId: item }, agent("thr_new00002"));
  assert.equal(w.marked("thr_new00002"), true, "an agent asking for it itself is still marked");
  await s.read(cap("vault.use"), { item, purpose: "the agent's own words" }, { itemId: item }, take("thr_new00003"));
  assert.equal(w.marked("thr_new00003"), true, "the exception covers only a plain use of a key, never another call");
});
