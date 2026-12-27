// An agent that wants to make a new agent, on a real server with only the model as a stand-in: the person finds the new agent's name and what it is told to do in Needs you, on a computer and a phone, and opens
// the chat that asked to read all of it before a yes. Nothing is made before that yes.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootReach, PEOPLE, type Reach } from "./support/reach-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";
import { holdView } from "../ui/src/v2/room/hold.ts";
import { asksOf } from "../ui/src/v2/shell/live.ts";
import type { Message, ThreadView } from "../ui/src/v2/room/queries.ts";

type Ask = Extract<Message, { k: "ask" }>;
let r: Reach;
before(async () => { r = await bootReach(); });
after(async () => { await r?.stop(); });

test("a new agent an agent asks for is read before it is made", async () => {
  const instructions = "Match every bill.\nAsk before you pay.\u202e Last words.";
  const out = await r.act("member", "agents_create", { name: "Bookkeeper", role: "Keeps the books", instructions });
  const names = async (): Promise<string[]> => ((await r.must("member", "agents.list", { limit: 100 })).agents as { name: string }[]).map((a) => a.name);
  const waiting = await r.must("member", "tasks.needs_you", {});
  const home = asksOf(waiting).filter((a) => a.goes?.line.startsWith("The new agent"));
  assert.equal(home.length, 1, `${out.text.slice(0, 400)} ${JSON.stringify(waiting).slice(0, 1200)}`);
  assert.equal(home[0]!.goes!.line, "The new agent: Bookkeeper");
  assert.equal(home[0]!.goes!.body, "Keeps the books\n\nMatch every bill.\nAsk before you pay.\\u202e Last words.");
  assert.equal(home[0]!.action, "Open");
  assert.equal(home[0]!.detail, undefined, "nothing on this card says Approve");
  assert.ok(!(await names()).includes("Bookkeeper"), "nothing is made before the yes");

  const threadId = home[0]!.readIn!.threadId!;
  const client = { call: (cap: string, input: unknown) => r.must("member", cap, input as Record<string, unknown>) };
  const computer = createLiveProvider(client, roomMaps, createTestClock());
  const card = async (): Promise<Ask | undefined> => ((await computer.get("room.thread", { thread: threadId })) as ThreadView).messages.find((m): m is Ask => m.k === "ask" && m.task === home[0]!.id);
  const first = await card();
  assert.ok(first, "the chat it opens holds the card");
  const { task } = await r.must("member", "tasks.get", { taskId: home[0]!.id });
  const whole = JSON.stringify(holdView(task, { agent: "Assistant" } as Parameters<typeof holdView>[1]));
  for (const words of ["Bookkeeper", "Keeps the books", "Match every bill.", "Last words."]) assert.ok(whole.includes(words), words);
  assert.ok(!whole.includes("will belong to"), "nothing is said about the owner when it is the person who presses");
  assert.ok(!whole.includes("\u202e"), "a hidden character is written out where the yes is given");

  const phone = createLiveProvider(client, phoneMaps, createTestClock());
  const small = ((await phone.get("phone.asks", {})) as { asks: { id: string; evT?: string; ev?: string }[] }).asks.find((a) => a.id === home[0]!.id);
  assert.deepEqual([small?.evT, small?.ev], [home[0]!.goes!.line, home[0]!.goes!.body]);

  await computer.act("room.answer", { thread: threadId, ask: first.id, answer: "yes" });
  assert.equal((await names()).filter((n) => n === "Bookkeeper").length, 1, "the yes makes it, once");
  assert.deepEqual(await linesOf(threadId, home[0]!.id), ['Allowed: Create an agent, "Bookkeeper"'], "the chat says what was answered");
});

/** What the chat says about a request to the member, on a page opened now. */
async function linesOf(thread: string, task: string): Promise<string[]> {
  const page = createLiveProvider({ call: (cap: string, input: unknown) => r.must("member", cap, input as Record<string, unknown>) }, roomMaps, createTestClock());
  const { messages } = (await page.get("room.thread", { thread })) as ThreadView;
  return messages.flatMap((m) => (m.k === "line" && m.request === task ? [m.text] : []));
}

test("the chat says a request waits, and that it was denied after a no", async () => {
  await r.act("member", "agents_create", { name: "Night clerk", role: "Sorts the mail" });
  const ask = asksOf(await r.must("member", "tasks.needs_you", {})).find((a) => a.goes?.line === "The new agent: Night clerk");
  const thread = ask!.readIn!.threadId!;
  const waits = await linesOf(thread, ask!.id);
  assert.equal(waits.length, 1);
  assert.match(waits[0]!, /^Asked for an OK: /);
  const page = createLiveProvider({ call: (cap: string, input: unknown) => r.must("member", cap, input as Record<string, unknown>) }, roomMaps, createTestClock());
  const card = ((await page.get("room.thread", { thread })) as ThreadView).messages.find((m): m is Ask => m.k === "ask" && m.task === ask!.id);
  await page.act("room.answer", { thread, ask: card!.id, answer: "no" });
  assert.deepEqual(await linesOf(thread, ask!.id), ['Denied: Create an agent, "Night clerk"']);
});

test("a new agent for somebody else says whose it will be, and one for yourself does not", async () => {
  const noah = (await r.must("owner", "access.principals.get", { principal: { kind: "person", id: PEOPLE.member } })).principal.name as string;
  await r.act("owner", "agents_create", { name: "Helper for him", role: "Sorts the mail", ownerId: PEOPLE.member });
  await r.act("owner", "agents_create", { name: "Helper for me", role: "Sorts the mail", ownerId: PEOPLE.owner });
  const waiting = asksOf(await r.must("owner", "tasks.needs_you", {}));
  const line = `The new agent will belong to ${noah}.`;
  const him = waiting.find((a) => a.goes?.line === "The new agent: Helper for him");
  const me = waiting.find((a) => a.goes?.line === "The new agent: Helper for me");
  assert.equal(him?.goes?.body, `${line}\n\nSorts the mail`);
  assert.equal(me?.goes?.body, "Sorts the mail");
  const inChat = async (id: string): Promise<string> => JSON.stringify(holdView((await r.must("owner", "tasks.get", { taskId: id })).task, { agent: "Assistant" } as Parameters<typeof holdView>[1]));
  assert.ok((await inChat(him!.id)).includes(line), "the chat, where the yes is given, says it too");
  assert.ok(!(await inChat(me!.id)).includes("will belong to"));
  const phone = createLiveProvider({ call: (cap: string, input: unknown) => r.must("owner", cap, input as Record<string, unknown>) }, phoneMaps, createTestClock());
  const small = ((await phone.get("phone.asks", {})) as { asks: { id: string; ev?: string }[] }).asks;
  assert.equal(small.find((a) => a.id === him!.id)?.ev, him!.goes!.body);
});
