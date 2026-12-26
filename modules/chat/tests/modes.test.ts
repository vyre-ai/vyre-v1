// Chat modes (Ask first, Auto, Plan) and the per-chat choice of model, effort and account. The new capabilities are not in generated/registry yet (the regen bot writes it), so these tests call the handlers
// directly and check the answers against the shape the manifest declares.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { DANA, DRAFTER, INTAKE, MAYA, assertEventsConform, codeOf, harness as bare } from "../fixtures/harness.ts";
import { threadBy, threadOut } from "../projections.ts";
import type { Harness } from "../fixtures/harness.ts";

type Fn = (ctx: Harness["ctx"], input: any) => Promise<any>;
const h = handlers as unknown as Record<string, Fn>;
let n = 0;
const chatOf = async (hn: Harness) =>
  (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: `m${++n}` })).thread
    .threadId as string;
const failure = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return codeOf(e);
  }
  return "none";
};

/** The Space allows working without asking, as it ships; its switch has its own tests in never.test.ts. */
const harness = (o: NonNullable<Parameters<typeof bare>[0]> = {}) =>
  bare({
    ...o,
    calls: {
      "settings.get": (i) => {
        if (i["key"] === "gate.work_without_asking") return { row: { value: true } };
        throw new Error("no such setting here");
      },
      ...o.calls,
    },
  });

test("a new chat is Auto (owner, 1 Nov 2026); threads.get says so, and planMode stays false", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const { thread } = await h["threads.get"]!(hn.ctx, { threadId: id });
  assert.equal(thread.mode, "auto");
  assert.equal(thread.planMode, false);
});

test("threads.set_mode stores the mode, answers with the thread, says what changed, and does nothing when it is the same", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  hn.clear();
  assert.equal((await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "ask" })).thread.mode, "ask");
  assert.equal((await h["threads.get"]!(hn.ctx, { threadId: id })).thread.planMode, false, "ask is not plan mode");
  assert.deepEqual(hn.named("thread.updated")[0]!.payload, { threadId: id, fields: ["mode"] });
  assert.equal(hn.named("thread.plan_mode_changed").length, 0, "plan did not change");
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "ask" });
  assert.equal(hn.named("thread.updated").length, 1, "the same mode is no change");

  const plan = await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "plan" });
  assert.deepEqual([plan.thread.mode, plan.thread.planMode], ["plan", true]);
  assert.deepEqual(
    hn.named("thread.plan_mode_changed")[0]!.payload,
    { threadId: id, planMode: true, by: DANA },
    "the older plan event still fires, for older clients",
  );
  const back = await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "ask" });
  assert.deepEqual([back.thread.mode, back.thread.planMode], ["ask", false]);
  assert.equal(hn.named("thread.plan_mode_changed")[1]!.payload["planMode"], false);

  assert.equal(await failure(h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "yolo" })), "validation.bad_input");
  assert.equal(
    await failure(h["threads.set_mode"]!(hn.person(MAYA), { threadId: id, mode: "auto" })),
    "validation.not_found",
  );
  assert.deepEqual(assertEventsConform(hn), []);
});

test("threads.set_plan_mode is an alias: on is Plan, off leaves Plan for Ask first, and a chat on Auto stays on Auto", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  assert.equal((await h["threads.set_plan_mode"]!(hn.ctx, { threadId: id, planMode: true })).thread.mode, "plan");
  assert.equal((await h["threads.set_plan_mode"]!(hn.ctx, { threadId: id, planMode: false })).thread.mode, "ask");
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "auto" });
  const kept = await h["threads.set_plan_mode"]!(hn.ctx, { threadId: id, planMode: false });
  assert.deepEqual([kept.thread.mode, kept.thread.planMode], ["auto", false]);
  assert.equal(
    (await h["threads.set_plan_mode"]!(hn.ctx, { threadId: id, planMode: true })).thread.mode,
    "plan",
    "plan from auto",
  );
  assert.equal(
    await failure(h["threads.set_plan_mode"]!(hn.ctx, { threadId: id, planMode: "yes" })),
    "validation.bad_input",
  );
});

test("the mode lives in the column older clients read as plan mode: 0 ask, 1 plan, 2 auto", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const code = () => hn.rows("SELECT modePlan FROM chat_thread WHERE id = ?", id)[0]!["modePlan"];
  assert.equal(code(), 2, "a new chat is Auto");
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "plan" });
  assert.equal(code(), 1);
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "ask" });
  assert.equal(code(), 0);
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "auto" });
  assert.equal(code(), 2);
});

test("approving a plan ends Plan and returns the chat to Auto", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "plan" });
  const seeded = hn.seedPlan(id);
  await h["chat.approve_plan"]!(hn.ctx, { threadId: id, planId: seeded.planId });
  assert.equal((await h["threads.get"]!(hn.ctx, { threadId: id })).thread.mode, "auto");
});

test("approving a plan posts nothing, so the request behind the plan keeps its grant", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "plan" });
  const seeded = hn.seedPlan(id);
  hn.clear();
  await h["chat.approve_plan"]!(hn.ctx, { threadId: id, planId: seeded.planId });
  assert.deepEqual(
    hn.named("message.received"),
    [],
    "only a person's typed message ends what the last one left unused",
  );
});

test("only a person typing at the top of a call marks a message typed", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const typed = async (ctx: Harness["ctx"]): Promise<unknown> => {
    hn.clear();
    await h["chat.post"]!(ctx, { threadId: id, body: "send it", idempotencyKey: `p${++n}` });
    return hn.named("message.received")[0]?.payload["typed"];
  };
  const person = { ...hn.ctx, depth: 0 };
  assert.equal(await typed({ ...person, origin: "user" } as Harness["ctx"]), true);
  assert.equal(await typed({ ...person, origin: "sync" } as Harness["ctx"]), true, "a message typed on another device");
  assert.equal(
    await typed({ ...person, origin: "module" } as Harness["ctx"]),
    undefined,
    "a line a module posted in the person's name",
  );
  assert.equal(
    await typed({ ...person, origin: "user", depth: 1 } as Harness["ctx"]),
    undefined,
    "a call made inside another call",
  );
  assert.equal(await typed({ ...hn.agent(), origin: "user", depth: 0 } as Harness["ctx"]), undefined, "an agent");
});

test("words said on Home are typed by the person, and nothing else that asks for the same is", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const HOME = { ...hn.ctx, origin: "user", depth: 1, callerModule: "chat", callerCap: "chat.to_assistant" };
  const typed = async (more: object = {}): Promise<unknown> => {
    hn.clear();
    await h["chat.post"]!({ ...HOME, ...more } as Harness["ctx"], { threadId: id, body: "send it", idempotencyKey: `p${++n}` });
    const got = hn.named("message.received");
    assert.equal(got.length, 1, "the message itself always goes in");
    return got[0]?.payload["typed"];
  };
  assert.equal(await typed(), true);
  assert.equal(await typed({ origin: "sync" }), true, "said while the device was away");
  for (const origin of ["agent", "automation", "module", "engine", "system"])
    assert.equal(await typed({ origin }), undefined, `begun by ${origin}`);
  assert.equal(await typed({ depth: 2 }), undefined, "another action asked Home to say it");
  assert.equal(await typed({ callerModule: "app_x" }), undefined, "an installed app that chose the same name");
  assert.equal(await typed({ callerCap: "chat.share" }), undefined, "another action of the chat");
  assert.equal(await typed({ callerModule: undefined, callerCap: undefined }), undefined, "nobody says who asked");
  assert.equal(await typed({ principal: hn.agent().principal, actingFor: hn.agent().actingFor }), undefined, "an agent");
});

test("a fork keeps the mode of the chat it came from", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "auto" });
  const m = await h["chat.post"]!(hn.ctx, { threadId: id, body: "hello", idempotencyKey: `p${++n}` });
  const forked = await h["chat.fork"]!(hn.ctx, {
    threadId: id,
    messageId: m.message.messageId,
    idempotencyKey: `f${++n}`,
  });
  assert.equal(forked.thread.mode, "auto");
});

test("threads.agent.configure sets model, provider, effort and account for this chat; null clears; absent stays; the thread says so", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  hn.clear();
  const set = await h["threads.agent.configure"]!(hn.ctx, {
    threadId: id,
    agentId: INTAKE,
    model: "claude-opus-5-5",
    provider: "anthropic",
    effort: "high",
    accountRef: "#Dana_Anthropic",
  });
  assert.deepEqual(set.thread.agents[0], {
    agentId: INTAKE,
    mode: "lead",
    model: "claude-opus-5-5",
    provider: "anthropic",
    effort: "high",
    accountRef: "#Dana_Anthropic",
    accountPickedBy: DANA,
  });
  assert.deepEqual(hn.named("thread.updated")[0]!.payload, { threadId: id, fields: ["agents"] });
  const effort = await h["threads.agent.configure"]!(hn.ctx, { threadId: id, agentId: INTAKE, effort: "max" });
  assert.deepEqual(
    [effort.thread.agents[0].model, effort.thread.agents[0].effort, effort.thread.agents[0].accountRef],
    ["claude-opus-5-5", "max", "#Dana_Anthropic"],
    "only the effort changed",
  );
  const cleared = await h["threads.agent.configure"]!(hn.ctx, {
    threadId: id,
    agentId: INTAKE,
    accountRef: null,
    effort: null,
  });
  assert.equal("accountRef" in cleared.thread.agents[0], false);
  assert.equal("effort" in cleared.thread.agents[0], false);
  assert.equal(cleared.thread.agents[0].model, "claude-opus-5-5");
  assert.equal(
    hn.callLog.some((c) => c.cap === "agents.update"),
    false,
    "scope chat touches no agent",
  );

  assert.equal(
    await failure(h["threads.agent.configure"]!(hn.ctx, { threadId: id, agentId: INTAKE, effort: "extreme" })),
    "validation.bad_input",
  );
  assert.equal(
    await failure(h["threads.agent.configure"]!(hn.ctx, { threadId: id, agentId: "agt_nobody" })),
    "validation.not_found",
  );
  assert.equal(
    await failure(h["threads.agent.configure"]!(hn.ctx, { threadId: id, agentId: INTAKE, scope: "space" })),
    "validation.bad_input",
  );
  assert.equal(
    await failure(h["threads.agent.configure"]!(hn.person(MAYA), { threadId: id, agentId: INTAKE, model: "x" })),
    "validation.not_found",
  );
  assert.deepEqual(assertEventsConform(hn), []);
});

test("scope agent also stores the model and the account as the agent's default through agents.update; a refused agent change changes nothing here", async () => {
  const seen: Array<Record<string, unknown>> = [];
  const hn = harness({
    calls: {
      "agents.update": (i) => {
        seen.push(i);
        return { agent: {} };
      },
    },
  });
  const id = await chatOf(hn);
  const r = await h["threads.agent.configure"]!(hn.ctx, {
    threadId: id,
    agentId: INTAKE,
    model: "claude-sonnet-5-5",
    accountRef: "#Team_Anthropic_Key",
    scope: "agent",
  });
  assert.deepEqual(seen, [
    { agentId: INTAKE, patch: { model: "claude-sonnet-5-5", accountPolicy: "key", accountKey: "#Team_Anthropic_Key" } },
  ]);
  assert.deepEqual(
    [r.thread.agents[0].model, r.thread.agents[0].accountRef],
    ["claude-sonnet-5-5", "#Team_Anthropic_Key"],
    "this chat follows the default it just set",
  );

  await h["threads.agent.configure"]!(hn.ctx, { threadId: id, agentId: INTAKE, accountRef: null, scope: "agent" });
  assert.deepEqual(
    seen[1],
    { agentId: INTAKE, patch: { accountPolicy: "asker", accountKey: null } },
    "clearing goes back to the asker's own account",
  );

  assert.equal(
    await failure(
      h["threads.agent.configure"]!(hn.ctx, {
        threadId: id,
        agentId: INTAKE,
        accountRef: "not a vault name",
        scope: "agent",
      }),
    ),
    "validation.bad_input",
  );
  const denied = harness({
    calls: {
      "agents.update": () => {
        throw Object.assign(new Error("no"), { code: "permission.no_grant" });
      },
    },
  });
  const id2 = await chatOf(denied);
  await failure(
    h["threads.agent.configure"]!(denied.ctx, { threadId: id2, agentId: INTAKE, model: "gpt-5", scope: "agent" }),
  );
  assert.equal(
    (await h["threads.get"]!(denied.ctx, { threadId: id2 })).thread.agents[0].model,
    undefined,
    "the chat is unchanged when the agent change is refused",
  );
});

test("a thread under a chat is never looser than the chat, read live", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "auto" });
  const job = String(
    (
      await h["chat.helper.start"]!(hn.agent(), {
        threadId: id,
        title: "Dates",
        instruction: "List the dates.",
        agentId: DRAFTER,
      })
    ).helper.threadId,
  );
  const mode = async (): Promise<string> => threadOut(hn.db, threadBy(hn.db, job)!)["mode"] as string;
  assert.equal(await mode(), "auto");
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "ask" });
  assert.equal(await mode(), "ask", "the Job's own row says auto; it inherits ask");
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "plan" });
  assert.equal(await mode(), "plan");
  assert.equal(threadOut(hn.db, threadBy(hn.db, job)!)["planMode"], true);
  await h["threads.set_mode"]!(hn.ctx, { threadId: id, mode: "auto" });
  assert.equal(await mode(), "auto");
});

const press = (hn: Harness, id: string = DANA): Harness["ctx"] =>
  ({ ...hn.person(id), origin: "user", depth: 0 }) as Harness["ctx"];

test("only a person's own press turns on Never ask, and the chat keeps whose it is", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const never = { threadId: id, mode: "never" };
  const own = press(hn);
  for (const [who, ctx] of [
    ["an agent", { ...hn.agent(), origin: "user", depth: 0 }],
    ["an outside agent working as its person", { ...own, origin: "mcp" }],
    ["a call the server made as the person", { ...own, origin: "module" }],
    ["a call with no known beginning", { ...own, origin: undefined }],
    ["a call made inside another call", { ...own, depth: 1 }],
    ["a call passed on for the person", { ...own, forwarded: true }],
    ["a person on another's behalf", { ...press(hn, MAYA), actingFor: DANA }],
  ] as unknown as Array<[string, Harness["ctx"]]>)
    assert.equal(await failure(h["threads.set_mode"]!(ctx, never)), "permission.role_lacks_permission", who);
  assert.equal((await h["threads.get"]!(hn.ctx, { threadId: id })).thread.mode, "auto", "nothing changed");
  const on = await h["threads.set_mode"]!(own, never);
  assert.deepEqual([on.thread.mode, on.thread.neverBy, on.thread.planMode], ["never", DANA, false]);
  const off = await h["threads.set_mode"]!(own, { threadId: id, mode: "auto" });
  assert.deepEqual([off.thread.mode, off.thread.neverBy], ["auto", undefined]);
  assert.equal(hn.rows("SELECT neverBy FROM chat_thread WHERE id = ?", id)[0]!["neverBy"], null, "no name stays behind");
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a second person who presses Never ask takes it over", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  await h["threads.set_mode"]!(press(hn), { threadId: id, mode: "never" });
  hn.raw.run("UPDATE chat_thread SET neverBy = ? WHERE id = ?", MAYA, id);
  assert.equal((await h["threads.set_mode"]!(press(hn), { threadId: id, mode: "never" })).thread.neverBy, DANA);
});

test("a helper started under Never ask has it too, and loses it the moment the chat does", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const helper = async (): Promise<string> =>
    String(
      (
        await h["chat.helper.start"]!(hn.agent(), {
          threadId: id,
          title: "Dates",
          instruction: "List the dates.",
          agentId: DRAFTER,
        })
      ).helper.threadId,
    );
  const mode = (t: string): unknown => threadOut(hn.db, threadBy(hn.db, t)!)["mode"];
  const before = await helper();
  await h["threads.set_mode"]!(press(hn), { threadId: id, mode: "never" });
  const after = await helper();
  assert.deepEqual([mode(before), mode(after)], ["auto", "never"], "a helper that was there before stays on Auto");
  for (const m of ["auto", "ask", "plan"]) {
    await h["threads.set_mode"]!(press(hn), { threadId: id, mode: m });
    assert.equal(mode(after), m);
  }
});

test("a fork of a chat on Never ask starts on Auto: nobody pressed it there", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const m = await h["chat.post"]!(hn.ctx, { threadId: id, body: "hello", idempotencyKey: `p${++n}` });
  await h["threads.set_mode"]!(press(hn), { threadId: id, mode: "never" });
  const forked = await h["chat.fork"]!(hn.ctx, { threadId: id, messageId: m.message.messageId, idempotencyKey: `f${++n}` });
  assert.deepEqual([forked.thread.mode, forked.thread.neverBy], ["auto", undefined]);
});
