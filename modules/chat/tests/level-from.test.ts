// A chat an agent starts from its own chat (the chat of a task or a goal it makes) follows the level of that chat (design part 28): never freer than the chat the work came from.
import test from "node:test";
import assert from "node:assert/strict";
import { DANA, DRAFTER, INTAKE, MAYA, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { fork } from "../handlers/g27.ts";
import { channelsCreate, start } from "../handlers/thread.ts";
import { handlers } from "../impl.ts";
import { insertMessage, insertThread, threadBy, threadOut } from "../projections.ts";

type Ctx = Harness["ctx"];
type Fn = (ctx: Ctx, input: unknown) => Promise<{ thread: Record<string, unknown> }>;
const setMode = (handlers as unknown as Record<string, Fn>)["threads.set_mode"]!;
const press = (hn: Harness, id = DANA): Ctx => ({ ...hn.person(id), origin: "user", depth: 0 }) as Ctx;
const rig = (): Harness => harness({ calls: { "settings.get": () => ({ row: { value: true } }) } });
/** The task module making the chat of a task an agent makes in `from`. */
const making = (hn: Harness, from: string | undefined, actingFor = DANA): Ctx =>
  ({ ...hn.agent(INTAKE, actingFor), depth: 1, callerCap: "tasks.create", callerModule: "tasks", authorize: () => ({ effect: "allow" }), ...(from === undefined ? {} : { thread: from }) }) as Ctx;

let n = 0;
async function chat(hn: Harness, mode: string): Promise<string> {
  const id = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  await setMode(press(hn), { threadId: id, mode });
  return id;
}
const taskChat = async (ctx: Ctx, extra: Record<string, unknown> = {}): Promise<string> =>
  (await start(ctx, { kind: "chat", agentIds: [DRAFTER], scopeType: "task", scopeId: `tsk_t${++n}`, ...extra } as never)).thread["threadId"] as string;
const level = (hn: Harness, id: string): unknown => threadOut(hn.db, threadBy(hn.db, id)!)["mode"];

test("a task's chat has the level of the chat it was made in, and follows it when a person changes it", async () => {
  const hn = rig();
  for (const from of ["never", "ask", "auto"]) {
    const home = await chat(hn, from);
    const made = await taskChat(making(hn, home));
    assert.equal(level(hn, made), from);
    // a task made from that task's chat follows too
    const deeper = await taskChat(making(hn, made));
    assert.equal(level(hn, deeper), from, "one further");
    await setMode(press(hn), { threadId: home, mode: "ask" });
    assert.deepEqual([level(hn, made), level(hn, deeper)], ["ask", "ask"]);
    await setMode(press(hn), { threadId: home, mode: "auto" });
    assert.deepEqual([level(hn, made), level(hn, deeper)], ["auto", "auto"]);
  }
});

test("Never ask does not come with a task when somebody else pressed it, or when it is not an agent's own chat", async () => {
  const hn = rig();
  const home = await chat(hn, "never");
  assert.equal(level(hn, await taskChat(making(hn, home, MAYA))), "auto", "the agent works for another person");
  assert.equal(level(hn, await taskChat(making(hn, undefined))), "auto", "made from no chat");
  assert.equal(level(hn, await taskChat({ ...press(hn), thread: home, authorize: () => ({ effect: "allow" }) } as Ctx)), "auto", "a person made it");
  assert.equal(level(hn, (await start(making(hn, home), { kind: "chat", agentIds: [DRAFTER] })).thread["threadId"] as string), "auto", "a chat about no work");
});

test("an agent can not name another chat to get more freedom", async () => {
  const hn = rig();
  const never = await chat(hn, "never");
  const home = await chat(hn, "ask");
  for (const extra of [{ levelFrom: never }, { parentThreadId: never }, { thread: never }, { mode: "never" }])
    assert.equal(level(hn, await taskChat(making(hn, home), extra)), "ask", JSON.stringify(extra));
  assert.equal(level(hn, (await start(making(hn, home), { kind: "chat", agentIds: [DRAFTER] })).thread["threadId"] as string), "ask", "a plain chat it starts itself");
});

test("a person's own press in the task's chat counts there; an agent's change does not make it freer", async () => {
  const hn = rig();
  const home = await chat(hn, "ask");
  const made = await taskChat(making(hn, home));
  await setMode(making(hn, home), { threadId: made, mode: "auto" });
  assert.equal(level(hn, made), "ask", "changed by an agent");
  await setMode(press(hn), { threadId: made, mode: "auto" });
  assert.equal(level(hn, made), "auto", "pressed by a person");
  await setMode(press(hn), { threadId: home, mode: "plan" });
  assert.equal(level(hn, made), "auto", "and it stays what the person chose");
});

test("a long line of tasks keeps the level of the first chat", async () => {
  const hn = rig();
  for (const from of ["ask", "never"]) {
    let at = await chat(hn, from);
    for (let i = 0; i < 15; i++) at = await taskChat(making(hn, at));
    assert.equal(level(hn, at), from);
  }
});

test("a helper under a task's chat follows the chat the task came from", async () => {
  const hn = rig();
  const home = await chat(hn, "never");
  const helper = insertThread(hn.ctx, { kind: "helper", parentThreadId: await taskChat(making(hn, home)), listed: false }).id;
  assert.equal(level(hn, helper), "never");
  await setMode(press(hn), { threadId: home, mode: "ask" });
  assert.equal(level(hn, helper), "ask");
});

/** A copy of a chat, with one message in it to copy. */
const copyOf = async (hn: Harness, ctx: Ctx, id: string): Promise<string> => {
  insertMessage(hn.ctx, id, { author: DANA, kind: "text", body: "Hello" } as never);
  return ((await fork(ctx, { threadId: id })) as unknown as { thread: { threadId: string } }).thread.threadId;
};

test("a copy of a chat is no freer than the chat, also when that chat only follows another one", async () => {
  const hn = rig();
  const home = await chat(hn, "ask");
  const made = await taskChat(making(hn, home));
  assert.equal(level(hn, await copyOf(hn, press(hn), home)), "ask");
  assert.equal(level(hn, await copyOf(hn, press(hn), made)), "ask", "the chat of a task made in an Ask first chat");
  assert.equal(level(hn, await copyOf(hn, press(hn), await chat(hn, "never"))), "auto", "Never ask is pressed for one chat, a copy does not get it");
});

test("a copy an agent makes is no freer than the chat the agent works in", async () => {
  const hn = rig();
  const home = await chat(hn, "ask");
  assert.equal(level(hn, await copyOf(hn, making(hn, home), await chat(hn, "auto"))), "ask");
});

test("a channel an agent makes is no freer than the chat it was made in, and never gets Never ask", async () => {
  const hn = rig();
  const channel = async (ctx: Ctx): Promise<string> =>
    ((await channelsCreate(ctx, { name: `room-${++n}`, visibility: "invite", agentIds: [DRAFTER] })) as unknown as { channel: { mainThreadId: string } }).channel.mainThreadId;
  assert.equal(level(hn, await channel(making(hn, await chat(hn, "ask")))), "ask");
  assert.equal(level(hn, await channel(making(hn, await chat(hn, "never")))), "auto");
  assert.equal(level(hn, await channel(press(hn))), "auto", "a person makes a channel");
});
