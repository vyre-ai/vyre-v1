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
    aloneIn: (person: string) => ever.every((p) => p === person),
    readsChat: (people: readonly string[]) => people.some((p) => inChat.includes(p)),
  }) as unknown as ClosedCtx;
const left = (inChat: readonly string[], readers: readonly string[] | null, ever?: readonly string[]) => pastOwnChat(ctx(inChat, ever), { home: "thr_1", asker: "usr_ann" }, readers, reads).map((r) => r.id);

test("the asker's own chat is left out, and only that", () => assert.deepEqual(left(["usr_ann"], ["usr_ann", "usr_bo"]), ["fil_1"]));
test("a chat with a second person stays in", () => assert.deepEqual(left(["usr_ann", "usr_bo"], ["usr_ann", "usr_bo"]), ["thr_1", "fil_1"]));
test("a chat the asker is not in stays in", () => assert.deepEqual(left(["usr_bo"], ["usr_ann", "usr_bo"]), ["thr_1", "fil_1"]));
test("a guest who reads where the words land keeps it in", () => assert.deepEqual(left(["usr_ann"], ["usr_ann", "usr_gia"]), ["thr_1", "fil_1"]));
test("readers not known keeps it in", () => assert.deepEqual(left(["usr_ann"], null), ["thr_1", "fil_1"]));
test("somebody who was in the chat and was taken out keeps it in", () => assert.deepEqual(left(["usr_ann"], ["usr_ann", "usr_bo"], ["usr_ann", "usr_bo"]), ["thr_1", "fil_1"]));
