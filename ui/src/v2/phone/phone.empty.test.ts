// A chat on the phone nobody has written in says who gets the first message, and names nobody it is not sure of.
import assert from "node:assert/strict";
import test from "node:test";
import { keepNames, viewThread } from "./threads.ts";
import { whoAnswers } from "./answers.ts";
import type { SurfaceData } from "../surface.ts";
import type { Thread } from "./types.ts";

const people = { me: "usr_me", names: { agt_mira: "Mira", agt_hers: "Ana’s Assistant" }, closed: [] as string[] };
const chat = (more: Partial<Thread> = {}, lead?: string): Thread =>
  ({ project: { id: "prj_1", n: "Harbor" }, thread: { id: "thr_1", n: "", who: ["agt_hers"], line: "", st: "active", at: "", q: "", asks: [], live: null, only: null, ...(lead ? { lead } : {}) }, messages: [], ...more });
const line = (t: Thread, p = people): string => /<p class="wempty">(.*?)<\/p>/.exec(viewThread(t, {}, "", p))?.[1] ?? "";

test("the project's lead will answer", () => {
  assert.equal(line(chat({}, "agt_mira")), "Mira will answer. No messages yet. Start with the box below.");
  assert.equal(line(chat({}, "agt_mira"), { ...people, closed: ["agt_mira"] }), "No messages yet. Start with the box below.", "not one this person may not call");
});

test("nobody leads: your own agent is named, never somebody who only listens", () => {
  assert.equal(line(chat({ mine: { name: "Otto" } })), "Otto, your own agent, will answer. No messages yet. Start with the box below.");
  assert.equal(line(chat({ mine: null })), "No messages yet. Write @ and a name to ask someone.");
  assert.equal(line(chat()), "No messages yet. Start with the box below.", "not read: nothing is claimed");
});

test("a paused goal promises no answer", () => assert.equal(line(chat({ paused: true }, "agt_mira")), "No messages yet."));

test("who answers stays when the chat is read again", () => assert.deepEqual(keepNames(chat(), chat({ mine: { name: "Otto" } })).mine, { name: "Otto" }));

const otto = { agentId: "agt_otto", name: "Otto" };
const space = (lead: string, broken = ""): SurfaceData => ({
  get: async (q: string) => {
    if (q === broken) throw new Error("not read");
    return q === "phone.record" ? { channelId: "chn_1" } : q === "phone.channel" ? { thread: "thr_main", lead } : otto;
  },
}) as unknown as SurfaceData;

test("a chat older than the project's lead: that lead is named, not your own agent", async () => {
  const who = await whoAnswers(space("agt_mira"), "prj_1", []);
  assert.deepEqual(who, { comes: "agt_mira" });
  assert.equal(line(chat(who)), "Mira will answer. No messages yet. Start with the box below.");
  assert.equal(line(keepNames(chat(), chat(who))), "Mira will answer. No messages yet. Start with the box below.", "also when the chat is read again");
  assert.equal(line(chat(who), { ...people, closed: ["agt_mira"] }), "No messages yet. Start with the box below.");
});

test("your own agent is claimed only when no other agent is in the chat and every read came back", async () => {
  assert.deepEqual(await whoAnswers(space(""), "prj_1", ["usr_me", "agt_otto"]), { mine: otto });
  assert.deepEqual(await whoAnswers(space(""), "prj_1", ["agt_hers"]), {}, "a shared agent may answer there");
  for (const q of ["phone.record", "phone.channel", "phone.assistant"]) assert.deepEqual(await whoAnswers(space("", q), "prj_1", []), {}, q);
});
