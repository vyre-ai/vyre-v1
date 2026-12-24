// A sign-in card reaches exactly the people who can do it (rc.44; Bea, 23 Dec). In the agent's own browser: its owner, and whoever manages the Space (access.deciders; the Admin role alone does not) when the agent is shared with the Space. In the agent's own
// terminal: its owner alone, the only person let in there. Asked in a turn for somebody who works on a shared agent from a space of their own: that person alone, in the terminal and in the browser. Each gets the task,
// the one the chat already had is not doubled, every task names the same block, and a card for a routine nobody reads still reaches them. The same people, and nobody else, can answer.
import test from "node:test";
import assert from "node:assert/strict";
import { INTAKE, MAYA, DANA, harness } from "../fixtures/harness.ts";
import { g24dHandlers as g } from "../handlers/g24d.ts";
import { answerBlock, start } from "../handlers/thread.ts";

const terminal = { kind: "signin" as const, surface: "terminal" as const, agentId: INTAKE, terminalId: "trm_a1b2c3" };
const browser = { kind: "signin" as const, surface: "browser" as const, agentId: INTAKE };
const ask = async (
  ctx: ReturnType<typeof harness>["ctx"],
  threadId: string,
  card: typeof terminal | typeof browser = browser,
) => {
  const out = await g["chat.question.ask"](ctx, {
    threadId,
    prompt: "Sign in to GitHub with the code the terminal shows",
    mode: "single",
    options: [
      { key: "done", label: "Done, I signed in" },
      { key: "cannot", label: "I can't sign in" },
    ],
    card,
  });
  assert.ok(out.blockId !== undefined, "a sign-in is always asked, also in Never ask");
  return { ...out, blockId: out.blockId };
};
const tasksOf = (hn: ReturnType<typeof harness>) =>
  hn.callLog
    .filter((c) => c.cap === "tasks.create")
    .map((c) => ({
      to: (c.input["assigned"] as { id: string }).id,
      key: c.input["idempotencyKey"] as string,
      block: (c.input["notes"] as Record<string, string>)["chat.block"],
    }));

const stateOf = (hn: ReturnType<typeof harness>, blockId: string) =>
  hn.rows("SELECT state FROM chat_block WHERE id = ?", blockId)[0]!["state"];
async function refused(hn: ReturnType<typeof harness>, f: () => Promise<unknown>, blockId: string): Promise<void> {
  await assert.rejects(f, (e: unknown) =>
    /^(permission\.no_grant|validation\.not_found)$/.test((e as { error?: { code?: string } }).error?.code ?? ""),
  );
  assert.equal(stateOf(hn, blockId), "waiting", "the question stays open");
}

function world(share: "space" | "personal" | "private", owner = DANA) {
  const hn = harness({
    calls: {
      "tasks.create": (i) => ({ task: { id: `tsk_${String(i["idempotencyKey"]).slice(-6)}` } }),
      "agents.share_class": () => ({ class: share, ownerId: owner, people: [] }),
      "access.deciders": () => ({ people: [DANA, MAYA, "svc_x"] }),
    },
  });
  return hn;
}

test("shared with the Space: the person the chat has keeps the ordinary task, everybody else who manages the Space gets one for the same block, and no one is doubled", async () => {
  const hn = world("space");
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  hn.clear();
  const out = await ask(hn.agent(INTAKE, DANA), threadId);
  const made = tasksOf(hn);
  assert.deepEqual(
    made.map((t) => t.to).sort(),
    [DANA, MAYA],
    "the asker, and the other person who manages the Space; not a service",
  );
  assert.equal(made.find((t) => t.to === DANA)!.key, `ask:${out.blockId}`, "the chat's own task is the ordinary one");
  assert.equal(made.find((t) => t.to === MAYA)!.key, `signin:${out.blockId}:${MAYA}`);
  assert.ok(
    made.every((t) => t.block === out.blockId),
    "one block, so answering any task answers the question",
  );
});

test("a routine nobody reads (no person behind the chat) still reaches the owner and whoever manages the Space", async () => {
  const hn = world("space");
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  // the chat's own person is not there: the agent asks with no one acting for it and the starter is an agent
  hn.raw.run("UPDATE chat_thread SET starter = ? WHERE id = ?", INTAKE, threadId);
  hn.clear();
  await ask({ ...hn.agent(INTAKE), actingFor: undefined } as never, threadId);
  assert.deepEqual(
    tasksOf(hn)
      .map((t) => t.to)
      .sort(),
    [DANA, MAYA],
  );
});

test("the agent's own terminal lets only its owner in: no admin is asked, and an admin's Done is refused", async () => {
  const hn = world("space");
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  hn.clear();
  const out = await ask(hn.agent(INTAKE, DANA), threadId, terminal);
  assert.deepEqual(
    tasksOf(hn).map((t) => t.to),
    [DANA],
  );
  await refused(
    hn,
    () => answerBlock(hn.person(MAYA), { threadId, blockId: out.blockId, answer: "done" }),
    out.blockId,
  );
  await answerBlock(hn.ctx, { threadId, blockId: out.blockId, answer: "done" });
  assert.equal(stateOf(hn, out.blockId), "done");
});

for (const [where, card] of [
  ["terminal", terminal],
  ["browser", browser],
] as const)
  for (const share of ["space", "personal"] as const)
    test(`${where}, ${share} agent: a person who uses it from a space of their own is the one who is asked, and their Done counts`, async () => {
      // Maya owns the agent; Dana uses it, so what it does for Dana is in Dana's own space, where Maya is not let in
      const hn = world(share, MAYA);
      const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
      hn.clear();
      const out = await ask(hn.agent(INTAKE, DANA), threadId, card);
      assert.deepEqual(
        tasksOf(hn).map((t) => [t.to, t.key]),
        [[DANA, `ask:${out.blockId}`]],
        "the owner has no task for it",
      );
      // the owner, as the task's door lets them near the block: refused, and it stays open for Dana
      const byTask = { ...hn.person(MAYA), callerModule: "tasks", callerCap: "tasks.act" } as never;
      await refused(hn, () => answerBlock(byTask, { threadId, blockId: out.blockId, answer: "done" }), out.blockId);
      await answerBlock(hn.ctx, { threadId, blockId: out.blockId, answer: "done" });
      assert.equal(stateOf(hn, out.blockId), "done");
    });

test("an Assistant has no spaces for other people: its owner alone is asked", async () => {
  const hn = world("private", MAYA);
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  hn.clear();
  await ask(hn.agent(INTAKE, DANA), threadId);
  assert.deepEqual(
    tasksOf(hn).map((t) => t.to),
    [MAYA],
  );
});

test("an agent cannot name who is asked, and an ordinary question gets no extra tasks", async () => {
  const hn = world("space");
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  hn.clear();
  await ask(hn.agent(INTAKE, DANA), threadId, { ...terminal, signer: MAYA } as never);
  assert.deepEqual(
    tasksOf(hn).map((t) => t.to),
    [DANA],
  );
  hn.clear();
  await g["chat.question.ask"](hn.agent(INTAKE, DANA), {
    threadId,
    prompt: "Which court should I file in?",
    mode: "single",
    options: [{ key: "a", label: "Superior" }],
  });
  assert.equal(tasksOf(hn).length, 1, "only the chat's own task");
});
