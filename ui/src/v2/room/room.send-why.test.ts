// Why a message did not send, in plain words: one reason a person can act on, Try again, and the words still there after a reload.
import assert from "node:assert/strict";
import test from "node:test";
import { keepDraftsIn } from "../kept-words.ts";
import { keepIn } from "../outbox.ts";
import { NOT_REACHED } from "../provider/types.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";
import { acts, boot, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";

const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const WORDS = "Call them on Monday";

const REASONS = [
  { name: "no connection", error: { code: "network", sentence: "Failed to fetch" }, words: NOT_REACHED, raw: "Failed to fetch" },
  { name: "signed out", error: { code: "auth.unauthenticated", sentence: "auth.unauthenticated" }, words: "You are signed out. Sign in again to go on.", raw: "auth.unauthenticated" },
  { name: "not allowed here", error: { code: "permission.no_grant", sentence: "permission.no_grant" }, words: "You do not have access to that. Ask the owner to share it with you.", raw: "permission.no_grant" },
  { name: "too long", error: { code: "validation.bad_input", sentence: "A message can hold at most 100000 characters." }, words: "A message can hold at most 100000 characters.", raw: "validation.bad_input" },
  { name: "something on our side", error: { code: "internal.unexpected", sentence: "SQLITE_BUSY: database is locked" }, words: "Something went wrong on our side. Try again. If it keeps happening, report a problem.", raw: "SQLITE_BUSY: database is locked" },
] as const;

async function failing(d: ReturnType<typeof disk>, err: object) {
  keepIn(d);
  keepDraftsIn(d);
  const sample = createSampleData();
  let no = 1;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    act: (a, i) => {
      if (a === "room.send" && no > 0) {
        no -= 1;
        return Promise.reject(Object.assign(new Error("failed"), err));
      }
      return sample.data.act(a, i);
    },
  };
  const { room } = await boot({ data });
  room.input("field", WORDS);
  return room;
}

const tries = (room: Awaited<ReturnType<typeof boot>>["room"]) => acts(room, "send").filter((v) => textOf(v) === "Try again");

for (const reason of REASONS) {
  test(`${reason.name}: says why in plain words, keeps the words, and Try again sends them`, async () => {
    const room = await failing(disk(), reason.error);
    void room.act("send");
    await settle();
    assert.equal(room.state.draft, WORDS);
    const shown = textOf(room.tree());
    assert.ok(shown.includes(reason.words), shown);
    assert.ok(!shown.includes(reason.raw), shown);
    assert.equal(tries(room).length, 1);
    void room.act("send");
    await settle();
    assert.equal(room.state.draft, "");
    assert.ok(!textOf(room.tree()).includes(reason.words));
    assert.equal(tries(room).length, 0);
  });
}

for (const reason of REASONS) {
  test(`${reason.name}: the words are still in the box after a reload, and send then`, async () => {
    const d = disk();
    const room = await failing(d, reason.error);
    void room.act("send");
    await settle();
    assert.equal(room.state.draft, WORDS);
    room.destroy();
    keepIn(d);
    keepDraftsIn(d);
    const fresh = createSampleData();
    const { room: again } = await boot({ data: fresh.data });
    assert.equal(again.state.draft, WORDS);
    void again.act("send");
    await settle();
    assert.equal(again.state.draft, "");
  });
}

for (const [name, code, sentence, reason] of [
  ["a call past its deadline", "timeout.deadline", "The call took longer than its deadline.", "That took too long and stopped. Try again."],
  ["a provider timeout", "timeout.provider", "The provider did not answer in time.", "The service did not answer in time. Try again."],
] as const) {
  test(`${name} says it took too long, not that the connection failed`, async () => {
    const room = await failing(disk(), { code, sentence });
    void room.act("send");
    await settle();
    assert.equal(room.state.draft, WORDS);
    const shown = textOf(room.tree());
    assert.ok(shown.includes(reason), shown);
    assert.ok(!shown.includes(NOT_REACHED), shown);
  });
}

test("Try again goes when the next send shows another notice", async () => {
  const room = await failing(disk(), REASONS[2].error);
  void room.act("send");
  await settle();
  assert.equal(tries(room).length, 1);
  room.input("field", "/btw");
  void room.key("field", "Enter");
  await settle();
  assert.equal(room.state.notice, "Write your question after /btw.");
  assert.equal(room.state.sendFailed, false);
  assert.equal(tries(room).length, 0);
});

test.after(() => {
  keepDraftsIn(null);
  keepIn(null);
});
