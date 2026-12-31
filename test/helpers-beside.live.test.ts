// Helpers working side by side tell each other things: only those the same person started in the same chat can be reached, and what was read from a closed chat still asks first.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok } from "./support/model-space.ts";
import { HELD, asked, bodies, chat, fresh, key, qs, settle, setup, start, turn, world } from "./carried-words-kit.ts";
import type { Call, World } from "./carried-words-kit.ts";

const tell = (to: string, body: string): Call => ["helper_note", { threadId: "$ME", to, body }];
// a helper's name is read by the person who started it, so each is looked up as that person
const helpers = async (w: World, c: string, token = w.owner.token): Promise<Array<{ threadId: string; title?: string }>> => ((await ok(w.d, token, "chat.helpers.list" as never, { threadId: c } as never)) as unknown as { helpers?: Array<{ threadId: string; title?: string }> }).helpers ?? [];
const named = async (w: World, c: string, title: string, token = w.owner.token): Promise<string> => {
  let id = "";
  await settle(w, `${title} started`, async () => (id = (await helpers(w, c, token)).find((h) => h.title === title)?.threadId ?? "") !== "");
  return id;
};
const said = (w: World, id: string): Promise<string[]> => bodies(w, w.owner.token, id);

// Noah's helper writes here. A chat with two people asks its asker before a note goes, as it does for a note up: Noah says yes to each.
test("a helper tells the helper beside it, and nobody else", { timeout: 400_000 }, () => world(async (w) => {
  const room = await chat(w, true);
  const other = await fresh(w);
  const byNoah = async (title: string, order: string, calls: Call[]): Promise<string> => {
    const say = `${order}0`;
    w.orders.set(order, calls);
    w.orders.set(say, [start(room, order)]);
    await ok(w.d, w.noah.token, "chat.post", { threadId: room, body: `Order ${say} please`, mentions: [{ kind: "agent", id: w.agent }] });
    return named(w, room, title, w.noah.token);
  };
  const read = (id: string): Promise<string[]> => bodies(w, w.noah.token, id);
  const mine = await byNoah("helper 911", "911", [HELD]);
  // one the owner started, in the same chat
  w.orders.set("912", [HELD]);
  await turn(w, room, start(room, "912"));
  const owners = await named(w, room, "helper 912");
  // one of Noah's own, in another chat
  await ok(w.d, w.owner.token, "threads.members.add", { threadId: other, personId: w.noah.id });
  w.orders.set("913", [HELD]);
  w.orders.set("9130", [start(other, "913")]);
  await ok(w.d, w.noah.token, "chat.post", { threadId: other, body: "Order 9130 please", mentions: [{ kind: "agent", id: w.agent }] });
  const elsewhere = await named(w, other, "helper 913", w.noah.token);

  await byNoah("helper 914", "914", [tell("helper 911", "the price is on page two"), tell("helper 912", "for the owner's helper"), tell(elsewhere, "for the other chat")]);
  // each yes answers with what the note then did: the one beside it gets it, the other two are refused
  const yes: string[] = [];
  await settle(w, "all three notes were answered", async () => {
    for (const q of await qs(w, w.noah.token)) yes.push(JSON.stringify(await as(w.d, w.noah.token)("tasks.act", { taskId: q.id, action: "approve", ...key() })));
    return yes.length >= 3;
  });

  await settle(w, "the helper beside it has the note", async () => (await read(mine)).some((b) => b === "From helper 914, a helper beside you: the price is on page two"));
  assert.ok(!(await said(w, owners)).some((b) => /for the owner/.test(b)), "a helper another person started is out of reach");
  assert.ok(!(await read(elsewhere)).some((b) => /other chat/.test(b)), "a helper of another chat is out of reach");
  const misses = yes.filter((r) => /Name one helper working beside you/.test(r));
  assert.equal(misses.length, 2, yes.join("\n").slice(0, 2000));
  for (const m of misses) {
    assert.match(m, /helper 911 \(/);
    assert.doesNotMatch(m, /helper 912 \(|helper 913/, "the miss names only the helpers it may reach");
  }
}));

test("after a helper read a closed chat, its note to the helper beside it asks first", { timeout: 400_000 }, () => world(async (w) => {
  const { call, src, noah } = await setup(w);
  const c = await fresh(w);
  w.orders.set("931", [HELD]);
  await turn(w, c, start(c, "931"));
  const b = await named(w, c, "helper 931");
  w.orders.set("932", [["chat_messages_list", { threadId: src.mainThreadId }], tell("helper 931", "sourcewords beside")]);
  await turn(w, c, start(c, "932"));
  await settle(w, "the note asked or went", async () => (await qs(w)).length > 0 || (await said(w, b)).some((t) => /sourcewords beside/.test(t)));
  assert.ok(!(await said(w, b)).some((t) => /sourcewords beside/.test(t)), "the words reached the other helper with no question");
  assert.deepEqual(await asked(w), ["chat.helper.note"]);
  assert.ok(!(await noah()).includes("sourcewords beside"));
}));
