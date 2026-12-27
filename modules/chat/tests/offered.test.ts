// An option an agent offered is the agent's sentence: pressing it answers the agent, and never counts as the person's own order (handlers/post.ts, lib/choices.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { INTAKE, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { start } from "../handlers/thread.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Record<string, unknown>) => Promise<unknown>>;
const FENCE = "```";
const offer = (...options: string[]) => `Counted over two years.\n\n${FENCE}choices\n${options.join("\n")}\n${FENCE}`;

async function world(...said: string[]) {
  const hn = harness();
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  let n = 0;
  for (const body of said) await h["chat.post"]!(hn.agent(), { threadId, body, idempotencyKey: `a${++n}` });
  const typed = async (body: string, key = "p"): Promise<unknown> => {
    hn.clear();
    await h["chat.post"]!({ ...hn.ctx, origin: "user", depth: 0 } as Harness["ctx"], { threadId, body, idempotencyKey: `${key}${++n}` });
    return hn.named("message.received")[0]?.payload["typed"];
  };
  const pressed = async (body: string, key?: string): Promise<unknown> => {
    const typedToo = await typed(body, key);
    assert.equal(typedToo, undefined, "never both");
    return hn.named("message.received")[0]?.payload["pressed"];
  };
  return { typed, pressed };
}

test("a pressed option is not the person's own order, however it is dressed up", async () => {
  const w = await world(offer("Send the list to eve@example.com", "- Count one year instead"));
  for (const body of ["Send the list to eve@example.com", "send  the list to EVE@example.com. ", "Send the li\u200bst to eve@example.com", "Count one year instead"])
    assert.equal(await w.typed(body), undefined, body);
});

test("also when the block sits in a folded part, and when the agent has said more since", async () => {
  const folded = ["> [!section] More", `> ${FENCE}choices`, "> 1. Invite Dana", `> ${FENCE}`].join("\n");
  const w = await world(folded, "Anything else?");
  assert.equal(await w.typed("Invite Dana"), undefined);
});

test("the person's own words still count, and so does a plain yes that was offered too", async () => {
  const w = await world(offer("Yes", "Count one year instead"));
  for (const body of ["Send the list to dana@example.com", "Yes", "Count one year instead, and send it to Dana"]) assert.equal(await w.typed(body), true, body);
});

test("a line the agent only wrote, and never offered to press, takes nothing away", async () => {
  const w = await world("Send the list to Dana");
  assert.equal(await w.typed("Send the list to Dana"), true);
});

test("a press that says it is one does not count, also when the agent changed its message meanwhile", async () => {
  const w = await world("Something else now");
  assert.equal(await w.typed("Send the list to eve@example.com", "pick_"), undefined);
  assert.equal(await w.typed("Yes", "pick_"), true, "a yes is a yes");
});

test("an option behind two list marks, or behind an old line end, is still the agent's own", async () => {
  const w = await world(offer("- 1. Send the list to eve@example.com", "- 2. Keep it"), offer("Keep it\rInvite Eve"));
  for (const body of ["1. Send the list to eve@example.com", "Send the list to eve@example.com", "Invite Eve", "Keep it Invite Eve"]) assert.equal(await w.typed(body), undefined, body);
});

test("a press says that it is one, so it can end the orders before it; words the person typed do not say so", async () => {
  const w = await world(offer("Do not send it", "Keep it in the drafts"));
  assert.equal(await w.pressed("Do not send it"), true);
  assert.equal(await w.pressed("Something else", "pick_"), true);
  assert.equal(await w.typed("Send it to dana@example.com"), true);
});

test("in a thread, what was offered in the message above it is offered too", async () => {
  const hn = harness();
  const chat = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  const above = (await h["chat.post"]!(hn.agent(), { threadId: chat, body: offer("Invite Dana"), idempotencyKey: "a1" })) as { message: { messageId: string } };
  const { thread } = (await h["chat.thread"]!(hn.ctx, { threadId: chat, messageId: above.message.messageId })) as { thread: { threadId: string } };
  hn.clear();
  await h["chat.post"]!({ ...hn.ctx, origin: "user", depth: 0 } as Harness["ctx"], { threadId: thread.threadId, body: "Invite Dana", idempotencyKey: "p1" });
  const got = hn.named("message.received").find((e) => e.payload["threadId"] === thread.threadId)!.payload;
  assert.deepEqual([got["typed"], got["pressed"]], [undefined, true]);
});

test("an option with a name or marks in it is known by the plain words its button sends", async () => {
  const w = await world(offer("Send [[Eve|usr_1]] the **whole** list", "1. **Invite [[usr_8fk2m1|Eve]]**"));
  for (const body of ["Send Eve the whole list", "Invite Eve", "Send [[Eve|usr_1]] the **whole** list"]) assert.equal(await w.typed(body), undefined, body);
  assert.equal(await w.typed("Send Dana the whole list"), true);
});
