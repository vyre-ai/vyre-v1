// The chat a member has alone with an agent is not "closed words" for what the agent writes for them. Anybody else in the chat, a guest at the other end or not knowing keeps it in.
import assert from "node:assert/strict";
import test from "node:test";
import { pastOwnChat } from "../own-project.ts";
import type { ClosedCtx } from "../closed-words.ts";

const reads = [{ type: "thread", id: "thr_1" }, { type: "file", id: "fil_1" }];
const ctx = (inChat: readonly string[], ever: readonly string[] = inChat): ClosedCtx =>
  ({
    everyone: () => ["usr_ann", "usr_bo", "usr_gia"],
    members: () => ["usr_ann", "usr_bo"],
    aloneIn: (person: string, _home: string, from = "thr_1") => ever.every((p) => p === person) && ["thr_1", "thr_first"].includes(from),
    readsChat: (people: readonly string[]) => people.some((p) => inChat.includes(p)),
  }) as unknown as ClosedCtx;
const left = (inChat: readonly string[], readers: readonly string[] | null, ever?: readonly string[]) => pastOwnChat(ctx(inChat, ever), { home: "thr_1", asker: "usr_ann" }, readers, reads).map((r) => r.id);

test("the asker's own chat is left out, and only that", () => assert.deepEqual(left(["usr_ann"], ["usr_ann", "usr_bo"]), ["fil_1"]));
test("a chat with a second person stays in", () => assert.deepEqual(left(["usr_ann", "usr_bo"], ["usr_ann", "usr_bo"]), ["thr_1", "fil_1"]));
test("a chat the asker is not in stays in", () => assert.deepEqual(left(["usr_bo"], ["usr_ann", "usr_bo"]), ["thr_1", "fil_1"]));
test("a guest who reads where the words land keeps it in", () => assert.deepEqual(left(["usr_ann"], ["usr_ann", "usr_gia"]), ["thr_1", "fil_1"]));
test("readers not known keeps it in", () => assert.deepEqual(left(["usr_ann"], null), ["thr_1", "fil_1"]));
test("somebody who was in the chat and was taken out keeps it in", () => assert.deepEqual(left(["usr_ann"], ["usr_ann", "usr_bo"], ["usr_ann", "usr_bo"]), ["thr_1", "fil_1"]));
test("the chat it was copied from is left out with it, another chat of theirs is not", () => {
  const from = [{ type: "thread", id: "thr_first" }, { type: "thread", id: "thr_other" }, ...reads];
  const kept = (ever: readonly string[]) => pastOwnChat(ctx(["usr_ann"], ever), { home: "thr_1", asker: "usr_ann" }, ["usr_ann", "usr_bo"], from).map((r) => r.id);
  assert.deepEqual(kept(["usr_ann"]), ["thr_other", "fil_1"]);
  assert.deepEqual(kept(["usr_ann", "usr_bo"]), ["thr_first", "thr_other", "thr_1", "fil_1"]);
});
test("a first chat that somebody else reads now stays in", () => {
  const c = { ...ctx(["usr_ann"]), readsChat: (people: readonly string[], chat: { id: string }) => people.some((p) => p === "usr_ann" || (p === "usr_bo" && chat.id === "thr_first")) } as unknown as ClosedCtx;
  assert.deepEqual(pastOwnChat(c, { home: "thr_1", asker: "usr_ann" }, ["usr_ann", "usr_bo"], [{ type: "thread", id: "thr_first" }, ...reads]).map((r) => r.id), ["thr_first", "fil_1"]);
});
