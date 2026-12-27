// The Space's first channel is gone (Ivan, 25 Dec 2026): an empty one is put away, one with writing in it is left for the move to projects, and joining puts nobody in a channel.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, LEO } from "../fixtures/harness.ts";
import { handlers } from "../handlers/index.ts";
import { putAwayEmptyHome } from "../handlers/home-channel.ts";

type H = ReturnType<typeof harness>;
const make = async (h: H, name: string): Promise<{ channelId: string; mainThreadId: string }> =>
  ((await handlers["channels.create"](h.ctx, { name, visibility: "public" } as never)) as { channel: { channelId: string; mainThreadId: string } }).channel;
const archived = (h: H, id: string): number => (h.rows("SELECT archived FROM chat_channel WHERE id = ?", id)[0] as { archived: number }).archived;
const age = (h: H): void => void h.ctx.db.run("UPDATE chat_channel SET createdAt = createdAt - 90000000");

for (const name of ["vyre", "general"])
  test(`an empty #${name} is put away once, and can be brought back`, async () => {
    const h = harness({});
    const ch = await make(h, name);
    const other = await make(h, "margins");
    assert.equal(putAwayEmptyHome(h.ctx), 0, "one made today is left alone");
    age(h);
    h.clear();
    assert.equal(putAwayEmptyHome(h.ctx), 1);
    assert.equal(archived(h, ch.channelId), 1);
    assert.equal(archived(h, other.channelId), 0, "only the first channel");
    assert.equal(h.named("channel.archived").length, 1);
    assert.equal(putAwayEmptyHome(h.ctx), 0, "a second run changes nothing");
    await handlers["channels.unarchive"](h.ctx, { channelId: ch.channelId } as never);
    assert.equal(archived(h, ch.channelId), 0);
  });

test("a first channel somebody wrote in is left alone", async () => {
  const h = harness({});
  const ch = await make(h, "vyre");
  await handlers["chat.post"](h.ctx, { threadId: ch.mainThreadId, body: "hello" } as never);
  age(h);
  assert.equal(putAwayEmptyHome(h.ctx), 0);
  assert.equal(archived(h, ch.channelId), 0);
});

test("a join from an older release finishes and makes no channel; a person cannot call the step", async () => {
  const h = harness({});
  await make(h, "margins");
  const sys = { ...h.as({ kind: "service", id: "svc_members" }), depth: 1 };
  assert.deepEqual(await handlers["channels.home_join"](sys, { personId: LEO } as never), { channelId: null, added: false });
  assert.equal(h.rows("SELECT id FROM chat_channel").length, 1, "only the one that was there");
  await assert.rejects(handlers["channels.home_join"]({ ...h.person(LEO), depth: 0 }, { personId: LEO } as never), "a direct call is refused");
});

const listed = async (h: H): Promise<string[]> => {
  const r = (await handlers["chat.recent"](h.ctx, {} as never)) as unknown as Record<"starred" | "today" | "yesterday" | "earlier" | "archived", { title: string }[]>;
  return [r.starred, r.today, r.yesterday, r.earlier, r.archived].flat().map((c) => c.title).sort();
};

test("an empty first channel is not in the list of chats, and comes back with its first message", async () => {
  const h = harness({});
  const ch = await make(h, "vyre");
  await make(h, "margins");
  assert.deepEqual(await listed(h), ["margins"], "a channel somebody made by hand stays, the unused first one does not");
  await handlers["chat.post"](h.ctx, { threadId: ch.mainThreadId, body: "hello" } as never);
  assert.deepEqual(await listed(h), ["margins", "vyre"]);
});

test("a first channel that was already put away stays out of the list", async () => {
  const h = harness({});
  await make(h, "general");
  age(h);
  assert.equal(putAwayEmptyHome(h.ctx), 1);
  assert.deepEqual(await listed(h), []);
});
