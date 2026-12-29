// Never ask in the chat module (design part 28): a question or a plan never stops the agent. Its words stay in the chat, the log says it was not asked, and nothing waits on anybody.
import test from "node:test";
import assert from "node:assert/strict";
import { DANA, INTAKE, MAYA, assertEventsConform, codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { g24dHandlers as g } from "../handlers/g24d.ts";
import { approvePlan, start } from "../handlers/thread.ts";
import { consumers, handlers } from "../impl.ts";
import { insertThread, threadBy } from "../projections.ts";

type Fn = (ctx: Harness["ctx"], input: unknown) => Promise<{ thread: Record<string, unknown> }>;
const setMode = (handlers as unknown as Record<string, Fn>)["threads.set_mode"]!;
const press = (hn: Harness, id = DANA): Harness["ctx"] => ({ ...hn.person(id), origin: "user", depth: 0 }) as Harness["ctx"];

function rig(calls: Record<string, (i: Record<string, unknown>) => unknown> = {}): Harness {
  return harness({
    calls: {
      "tasks.create": () => ({ task: { id: "tsk_1" } }),
      "audit.append": () => ({ auditId: "aud_1" }),
      "gate.left.add": () => ({ ok: true }),
      "settings.get": () => ({ row: { value: true } }),
      ...calls,
    },
  });
}
async function chat(hn: Harness, mode: "never" | "auto" = "never"): Promise<string> {
  const id = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  await setMode(press(hn), { threadId: id, mode });
  hn.clear();
  return id;
}
const waiting = (hn: Harness): number =>
  hn.rows("SELECT id FROM chat_block").length + hn.callLog.filter((c) => c.cap === "tasks.create").length;
const bodies = (hn: Harness, id: string): string[] =>
  hn.rows("SELECT body FROM chat_message WHERE thread = ? ORDER BY threadSeq", id).map((r) => String(r["body"]));
const question = (threadId: string) => ({
  threadId,
  prompt: "Which court should I file in?",
  mode: "single" as const,
  options: [
    { key: "a", label: "Superior" },
    { key: "b", label: "Federal" },
  ],
});
const plan = (threadId: string) => ({ threadId, title: "Move the file", steps: [{ text: "Read it", detail: "all of it" }, { text: "Move it" }] });

test("a question in Never ask makes no card and no task: the words stay in the chat, the log has it, the agent hears to go on", async () => {
  const hn = rig();
  const id = await chat(hn);
  const out = await g["chat.question.ask"](hn.agent(), question(id));
  assert.equal(out.blockId, undefined, "nothing to park on");
  assert.match(out.notAsked ?? "", /decide it yourself/i);
  assert.equal(waiting(hn), 0);
  assert.match(bodies(hn, id).at(-1)!, /Which court should I file in\?[\s\S]*Superior[\s\S]*Federal/);
  assert.deepEqual(hn.names(), ["message.received"]);
  assert.equal(hn.named("message.received")[0]!.payload["copy"], true, "for reading: it wakes no agent");
  const log = hn.callLog.find((c) => c.cap === "audit.append")!.input;
  assert.deepEqual([log["action"], log["class"], log["resource"]], ["never_ask:answer", "deny", { type: "thread", id }]);
  assert.doesNotMatch(JSON.stringify(log), /court|Superior/, "the words of a private chat are not in the log admins read");
  assert.deepEqual(contractErrors("chat.question.ask", "out", out), []);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a command for the person in Never ask is kept as theirs to run, never as something the agent does itself", async () => {
  const hn = rig();
  const id = await chat(hn);
  const out = await g["chat.question.ask"]({ ...hn.agent(), depth: 1 } as Harness["ctx"], {
    threadId: id,
    prompt: "The driver needs it",
    mode: "single",
    options: [{ key: "done", label: "Done" }],
    card: { kind: "terminal", command: "sudo apt install driver" },
  } as never);
  assert.equal(waiting(hn), 0);
  const body = bodies(hn, id).at(-1)!;
  assert.match(body, /^A command for you, for later:\n\nThe driver needs it\nsudo apt install driver$/);
  assert.doesNotMatch(`${body} ${out.notAsked ?? ""}`, /decide/i);
  assert.match(out.notAsked ?? "", /did not run[\s\S]*go on/i);
  assert.equal(hn.callLog.find((c) => c.cap === "audit.append")!.input["action"], "never_ask:command");
  assert.deepEqual(contractErrors("chat.question.ask", "out", out), []);
});

test("a plan in Never ask is written down and not proposed", async () => {
  const hn = rig();
  const id = await chat(hn);
  const out = await g["chat.plan.propose"](hn.agent(), plan(id));
  assert.deepEqual([out.planId, out.blockId], [undefined, undefined]);
  assert.match(out.notAsked ?? "", /go on/i);
  assert.equal(waiting(hn), 0);
  assert.equal(hn.rows("SELECT id FROM chat_plan").length, 0);
  assert.match(bodies(hn, id).at(-1)!, /Move the file[\s\S]*1\. Read it[\s\S]*2\. Move it/);
  assert.equal(hn.callLog.find((c) => c.cap === "audit.append")!.input["action"], "never_ask:plan");
  assert.deepEqual(contractErrors("chat.plan.propose", "out", out), []);
});

test("a question and a command kept for later go on the person's list; a plan does not, because the agent carries it out", async () => {
  const hn = rig();
  const id = await chat(hn);
  await g["chat.question.ask"](hn.agent(), question(id));
  await g["chat.question.ask"]({ ...hn.agent(), depth: 1 } as Harness["ctx"], { ...question(id), card: { kind: "terminal", command: "sudo ls" } } as never);
  await g["chat.plan.propose"](hn.agent(), plan(id));
  const added = hn.callLog.filter((c) => c.cap === "gate.left.add").map((c) => c.input);
  assert.deepEqual(added.map((i) => [i["what"], (i["threads"] as string[])[0]]), [["answer", id], ["command", id]]);
  assert.ok(added.every((i) => String(i["messageId"]).startsWith("msg_") && i["person"] === undefined), "the Gate takes the person from the call itself");
  assert.deepEqual(added.flatMap((i) => contractErrors("gate.left.add", "in", i)), []);
});

test("the agent still goes on when the log or the list can not be written", async () => {
  const down = (): never => { throw new Error("down"); };
  const hn = rig({ "audit.append": down, "gate.left.add": down });
  const id = await chat(hn);
  assert.ok((await g["chat.question.ask"](hn.agent(), question(id))).notAsked);
});

test("a question is still a card in Auto, for an agent of somebody else in the chat, and from a person", async () => {
  for (const [what, mode, who] of [
    ["Auto", "auto", (hn: Harness) => hn.agent()],
    ["an agent that works for somebody else than who pressed it", "never", (hn: Harness) => (hn.raw.run("UPDATE chat_thread SET neverBy = ?", MAYA), hn.agent())],
    ["a person", "never", (hn: Harness) => hn.ctx],
    ["a person, also when it says for whom", "never", (hn: Harness) => ({ ...hn.ctx, actingFor: DANA }) as Harness["ctx"]],
  ] as const) {
    const hn = rig();
    const id = await chat(hn, mode);
    assert.ok((await g["chat.question.ask"](who(hn), question(id))).blockId, what);
    assert.ok((await g["chat.plan.propose"](who(hn), plan(id))).blockId, `${what}, a plan`);
  }
});

test("a chat above that is not on Never ask counts: its helper still asks", async () => {
  const hn = rig();
  const id = await chat(hn);
  const under = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  await setMode(press(hn), { threadId: under, mode: "never" });
  hn.raw.run("UPDATE chat_thread SET parentThreadId = ? WHERE id = ?", id, under);
  assert.equal((await g["chat.question.ask"](hn.agent(), question(under))).blockId, undefined, "both on Never ask");
  await setMode(press(hn), { threadId: id, mode: "auto" });
  assert.ok((await g["chat.question.ask"](hn.agent(), question(under))).blockId, "the chat above went to Auto");
});

test("a chat so deep that the top is not read is not on Never ask: nobody looked at the chats above", async () => {
  const hn = rig();
  const ids: string[] = [];
  // tasks hand work on from chat to chat, so 64 are read (lib/chat-mode.ts); this line is longer
  for (let i = 0; i < 70; i++) ids.push(await chat(hn));
  for (let i = 1; i < ids.length; i++) hn.raw.run("UPDATE chat_thread SET parentThreadId = ? WHERE id = ?", ids[i - 1], ids[i]);
  assert.equal((await g["chat.question.ask"](hn.agent(), question(ids[40]!))).blockId, undefined, "forty deep is read whole");
  assert.ok((await g["chat.question.ask"](hn.agent(), question(ids[69]!))).blockId);
});

test("a sign-in still shows its card: only a person can sign in", async () => {
  const hn = rig();
  const id = await chat(hn);
  const out = await g["chat.question.ask"]({ ...hn.agent(), depth: 1 } as Harness["ctx"], {
    threadId: id,
    prompt: "Please sign in to GitHub",
    mode: "single",
    options: [{ key: "done", label: "Done" }],
    card: { kind: "signin", surface: "browser" },
  });
  assert.ok(out.blockId);
});

test("a question that is no real question is refused in Never ask too, and nothing is written", async () => {
  const hn = rig();
  const id = await chat(hn);
  await assert.rejects(g["chat.question.ask"](hn.agent(), { threadId: id, prompt: "test", mode: "free" }), (e) => codeOf(e) === "validation.bad_input");
  await assert.rejects(g["chat.plan.propose"](hn.agent(), { threadId: id, title: "x", steps: [] }), (e) => codeOf(e) === "validation.bad_input");
  assert.deepEqual(bodies(hn, id), []);
});

test("approving an older plan never changes Ask first, Auto or Never ask; it only ends Plan", async () => {
  for (const [code, after] of [[0, 0], [1, 2], [2, 2], [3, 3]] as const) {
    const hn = rig();
    const id = await chat(hn, "auto");
    const made = hn.seedPlan(id);
    hn.raw.run("UPDATE chat_thread SET modePlan = ?, neverBy = ? WHERE id = ?", code, code === 3 ? DANA : null, id);
    await approvePlan(hn.ctx, { threadId: id, planId: made.planId });
    assert.equal(hn.rows("SELECT modePlan FROM chat_thread WHERE id = ?", id)[0]!["modePlan"], after, `level ${code}`);
  }
});

test("a helper that wants to ask the person asks the agent that started it instead", async () => {
  for (const mode of ["never", "auto"] as const) {
    const hn = rig();
    const id = await chat(hn, mode);
    const helper = insertThread(hn.ctx, { kind: "helper", parentThreadId: id, listed: false }).id;
    hn.raw.run("INSERT INTO chat_thread_agent (id, thread, agentId, mode, version) VALUES ('tha_h1', ?, ?, 'lead', 0)", helper, INTAKE);
    hn.clear();
    await g["chat.helper.note"](hn.agent(), { threadId: helper, kind: "question", needsPerson: true, body: "Which plan?" });
    const cards = hn.rows("SELECT id FROM chat_block").length;
    assert.equal(cards, mode === "never" ? 0 : 1, mode);
    if (mode === "never") {
      const got = hn.named("message.received").find((e) => e.payload["threadId"] === id)!.payload;
      assert.match(String(hn.rows("SELECT blocks FROM chat_message WHERE thread = ? ORDER BY threadSeq DESC LIMIT 1", id)[0]!["blocks"]), /Which plan\?/, "kept for the agent and the person the job is for");
      assert.deepEqual((got["mentions"] as { id: string }[]).map((m) => m.id), [INTAKE], "it wakes that agent");
    }
  }
});

// the owner's switch, "Agents may work without asking"
const flip = (hn: Harness, after: unknown, over: Record<string, unknown> = {}) =>
  consumers["chat.never_off"].run(hn.ctx, { payload: { key: "gate.work_without_asking", scope: "space", after, by: DANA, ...over } });

test("the Space switches working without asking off: every Never ask chat becomes Auto at once and says so; on again brings nothing back", async () => {
  const hn = rig();
  const a = await chat(hn);
  const other = await chat(hn, "auto");
  const under = await chat(hn);
  hn.raw.run("UPDATE chat_thread SET parentThreadId = ? WHERE id = ?", a, under);
  hn.clear();
  assert.deepEqual((await flip(hn, false)).sort(), [a, under].sort());
  for (const id of [a, under]) assert.deepEqual([threadBy(hn.db, id)!.mode, threadBy(hn.db, id)!.neverBy], ["auto", undefined]);
  assert.deepEqual(hn.rows("SELECT neverBy FROM chat_thread WHERE id IN (?, ?)", a, under).map((r) => r["neverBy"]), [null, null], "the press is gone too");
  assert.match(bodies(hn, a).at(-1)!, /Auto/);
  assert.deepEqual([bodies(hn, under), bodies(hn, other)], [[], []], "one line, in the chat people read");
  assert.equal(hn.named("thread.updated").length, 2);
  assert.deepEqual(assertEventsConform(hn), []);
  assert.deepEqual(await flip(hn, false), [], "heard twice, done once");
  assert.deepEqual(await flip(hn, true), []);
  assert.equal(threadBy(hn.db, a)!.mode, "auto");
});

test("another setting, a person's own row, or switching on changes no chat", async () => {
  const hn = rig();
  const id = await chat(hn);
  await flip(hn, false, { key: "gate.timeout_hours" });
  await flip(hn, false, { scope: "person", person: DANA });
  await flip(hn, true);
  assert.equal(threadBy(hn.db, id)!.mode, "never");
});

test("a chat that still says Never ask while the switch is off, or can not be read, asks the person again", async () => {
  for (const get of [() => ({ row: { value: false } }), () => { throw new Error("no answer"); }]) {
    let off = false;
    const hn = rig({ "settings.get": () => (off ? get() : { row: { value: true } }) });
    const id = await chat(hn);
    off = true;
    assert.equal(threadBy(hn.db, id)!.mode, "never", "the chat has not caught up");
    assert.ok((await g["chat.question.ask"](hn.agent(), question(id))).blockId);
    assert.ok((await g["chat.plan.propose"](hn.agent(), plan(id))).blockId);
  }
});

test("while it is off, or can not be read, nobody can turn on Never ask; the other levels still work", async () => {
  for (const get of [() => ({ row: { value: false } }), () => { throw new Error("no answer"); }]) {
    const hn = rig({ "settings.get": get });
    const id = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
    await assert.rejects(setMode(press(hn), { threadId: id, mode: "never" }), (e) => codeOf(e) === "permission.role_lacks_permission");
    await setMode(press(hn), { threadId: id, mode: "ask" });
    assert.equal(threadBy(hn.db, id)!.mode, "ask");
  }
});
