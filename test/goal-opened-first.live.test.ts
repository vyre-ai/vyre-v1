// An agent opens a goal and then changes it, on a real server: what it saw there goes back where it came from. Anything else it read still stops it. A title shows in more places than the goal, so a new title goes through only when everybody can open the goal.
import assert from "node:assert/strict";
import test from "node:test";
import { chat, turn, world } from "./carried-words-kit.ts";
import { goals } from "./goal-rename-kit.ts";
import type { Any } from "./goal-rename-kit.ts";
import { joinGuest } from "./guest-channel-kit.ts";
import { as, join } from "./support/people.ts";

test("an agent that opened a goal changes its wanted result, and only that goal's", { timeout: 400_000 }, () => world(async (w) => {
  const { call, make, open, goes, stops } = goals(w);
  const [draft, started] = [await make(), await make({ start: true })];
  const c = await chat(w);
  await goes("a draft", draft.id, c, "First", open(draft.id));
  await goes("again, in the same chat", draft.id, c, "Second");
  await goes("opened again", draft.id, c, "Third", open(draft.id));
  await goes("a started goal", started.id, await chat(w), "Won", open(started.id));

  const other = await make();
  await stops("another private goal was opened too", other.id, c, open(other.id));
  await stops("the goal's own chat was read after", draft.id, await chat(w), open(draft.id), ["chat_messages_list", { threadId: draft.threadId }]);
  await stops("the goal's own chat was read before", draft.id, await chat(w), ["chat_messages_list", { threadId: draft.threadId }], open(draft.id));
  await stops("a closed task was read too", draft.id, await chat(w), open(draft.id), ["tasks_get", { taskId: w.closed }]);

  const { channel } = await call("channels.create", { name: "partners", visibility: "public", memberIds: [w.noah.id], agentIds: [w.agent] });
  const guest = await joinGuest(w.d, (await call("threads.invite_guest", { threadId: channel.mainThreadId, email: "gwen@example.com", level: "reply" })).link, "gwen", "Gwen");
  const theirs = await make({ helpers: [{ kind: "person", id: guest.personId }] });
  assert.equal((await as(w.d, guest.token)("goals.get", { goalId: theirs.id })).status, 200, "the premise: the guest opens it");
  await stops("a goal a guest can open", theirs.id, await chat(w), open(theirs.id));
}));

test("an agent that opened a goal renames it only when everybody can open it", { timeout: 400_000 }, () => world(async (w) => {
  const { call, make, open, title } = goals(w);
  const noah = { kind: "person", id: w.noah.id };
  const finds = async (word: string): Promise<string[]> => {
    const at: string[] = [];
    for (const [cap, input] of [["goals.list", { scope: "all" }], ["tasks.list", { scope: "all", limit: 500 }], ["search.query", { q: word }], ["notifications.list", {}], ["threads.list", {}]] as const) {
      const r = await as(w.d, w.noah.token)(cap, input);
      assert.equal(r.status, 200, `the premise: he may look at ${cap}`);
      if (JSON.stringify(r.data).includes(`${word} 310k`)) at.push(cap);
    }
    return at;
  };
  // the title is all that carries the word on: the second chat never opened the goal
  for (const [word, next] of [["Zebra", (goalId: string) => ["goals_confirm", { goalId }]], ["Quagga", (goalId: string) => ["goals_ask", { goalId, decision: "d1", question: "Is it fine?", to: w.noah.id }]]] as Array<[string, (goalId: string) => Any]>) {
    const { id } = await make({ outcome: `${word} 310k` });
    await turn(w, await chat(w), open(id), ["goals_update", { goalId: id, title: `${word} 310k` }]);
    const said = await turn(w, await chat(w), next(id));
    assert.deepEqual(await finds(word), [], `Noah, who can not open the goal, finds what it wants: ${said.slice(0, 300)}`);
  }
  const alone = await make();
  await title.stops("a draft that he can not open", alone.id, await chat(w), open(alone.id));
  const [draft, started] = [await make({ helpers: [noah] }), await make({ helpers: [noah], start: true })];
  await title.goes("everybody opens it", draft.id, await chat(w), "First", open(draft.id));
  await title.goes("everybody opens it, and it is started", started.id, await chat(w), "Going", open(started.id));

  const zoe = await join(w.d, as(w.d, w.owner.token), "Member", "zoe", "Zoe");
  await title.stops("Zoe can not open it", draft.id, await chat(w), open(draft.id));
}));
