// The switch "Let Vyre pick who answers" (threads.set_pick_who) guards that it is off until a person turns it on in their own chat, and that no agent ever turns it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { INTAKE, MAYA, assertEventsConform, codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { guestMay } from "../../../kernel/src/authorize/guest-caps.ts";
import registry from "../../../generated/registry.json" with { type: "json" };

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<{ thread: { threadId: string; pickWhoAnswers?: boolean } }>>;
let n = 0;
const refusal = async (p: Promise<unknown>): Promise<string> => p.then(() => "none", (e) => codeOf(e));
const chatOf = async (hn: Harness) =>
  (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: `pw${++n}` })).thread.threadId as string;
/** A person pressing it themselves, in their own chat: the only way in. */
const press = (hn: Harness, id?: string) => ({ ...(id ? hn.person(id) : hn.ctx), origin: "user", depth: 0 }) as Harness["ctx"];
const isOn = async (hn: Harness, threadId: string) => (await h["threads.get"]!(hn.ctx, { threadId })).thread.pickWhoAnswers === true;

test("the switch is off in a new chat, and a person turns it on and off, each change said once", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  assert.equal(await isOn(hn, id), false);
  hn.clear();
  const on = await h["threads.set_pick_who"]!(press(hn), { threadId: id, on: true });
  assert.equal(on.thread.pickWhoAnswers, true);
  assert.deepEqual(contractErrors("threads.set_pick_who", "out", on), []);
  await h["threads.set_pick_who"]!(press(hn), { threadId: id, on: true });
  assert.deepEqual(hn.named("thread.updated").map((e) => e.payload), [{ threadId: id, fields: ["pickWhoAnswers"] }]);
  await h["threads.set_pick_who"]!(press(hn), { threadId: id, on: false });
  assert.equal(await isOn(hn, id), false);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("an agent cannot turn the switch, and neither can anything that is not a person own press", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  const turnOn = (ctx: Harness["ctx"]) => refusal(h["threads.set_pick_who"]!(ctx, { threadId: id, on: true }));
  assert.equal(await turnOn({ ...hn.agent(INTAKE), origin: "user", depth: 0 } as Harness["ctx"]), "permission.role_lacks_permission");
  assert.equal(await turnOn(hn.ctx), "permission.role_lacks_permission", "a call with no press behind it, such as a routine");
  assert.equal(await turnOn({ ...press(hn), depth: 1 }), "permission.role_lacks_permission", "something a person press set off");
  assert.equal(await turnOn({ ...press(hn), forwarded: true }), "permission.role_lacks_permission", "an outside agent working as its person");
  assert.equal(await isOn(hn, id), false);
});

test("a person who is not in the chat cannot turn it, nor can it be set on a closed chat", async () => {
  const hn = harness();
  const id = await chatOf(hn);
  assert.equal(await refusal(h["threads.set_pick_who"]!(press(hn, MAYA), { threadId: id, on: true })), "validation.not_found");
  await h["threads.close"]!(hn.ctx, { threadId: id });
  assert.equal(await refusal(h["threads.set_pick_who"]!(press(hn), { threadId: id, on: true })), "validation.precondition_failed");
});

test("it takes the permission that changing a chat agents takes, is no tool for an agent, and no guest may use it", () => {
  const caps = (registry as unknown as { capabilities: Record<string, unknown>[] }).capabilities;
  const byName = (name: string) => caps.find((c) => c["name"] === name)!;
  const pick = byName("threads.set_pick_who");
  assert.equal(pick["permission"], byName("threads.remove_agent")["permission"]);
  assert.equal((pick["surfaces"] as { agent?: boolean }).agent, false);
  assert.equal(guestMay("threads.set_pick_who"), false);
});
