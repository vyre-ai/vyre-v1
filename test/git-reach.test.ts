// Whose words open a private repository through a person's own GitHub sign-in (guard's ruling): only what that person typed, while no other person is in the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { createReach } from "../host/src/seams/git-reach.ts";
import type { SaidMessage } from "../lib/git-scope.ts";

const ME = "usr_me";
const OTHER = "usr_other";
const REPO = "acme/secret";
const typed = (over: Partial<SaidMessage> = {}): SaidMessage => ({ author: { kind: "person", id: ME }, kind: "text", body: `please clone ${REPO}`, ...over });

const reach = (messages: SaidMessage[], people: string[] = [ME]) => {
  const chat = { people, messages };
  const door = createReach({
    upstream: new URL("http://127.0.0.1:1"),
    call: async (cap) =>
      cap === "threads.get"
        ? { thread: { members: [...chat.people.map((id) => ({ kind: "person", id })), { kind: "agent", id: "agt_a" }] } }
        : { messages: chat.messages, hasMore: false },
  });
  return { door, chat, ask: () => door.of(ME, "thr_1", REPO) };
};

test("what the person typed themselves opens it", async () => {
  assert.deepEqual(await reach([typed()]).ask(), { may: "yes" });
});

const NOT_MINE: Array<[string, SaidMessage]> = [
  ["a colleague names it", typed({ author: { kind: "person", id: OTHER } })],
  ["an agent writes it under the person's id", typed({ author: { kind: "agent", id: ME } })],
  ["an automation sends it in the person's name", typed({ via: { automation: "aut_1" } })],
  ["a form is filled in the person's name", typed({ filledBy: "agt_a" })],
  ["it is a job handed over from another chat", typed({ blocks: [{ type: "helper" }] })],
  ["it is a helper team's result", typed({ blocks: [{ type: "crew_result" }] })],
  ["it is not a typed message", typed({ kind: "system" })],
];

for (const [when, message] of NOT_MINE)
  test(`it asks when ${when}`, async () => {
    assert.deepEqual(await reach([message]).ask(), { may: "ask", people: [ME] });
  });

test("it asks when another person is in the chat, though only I named it", async () => {
  assert.deepEqual(await reach([typed()], [ME, OTHER]).ask(), { may: "ask", people: [ME, OTHER] });
});

test("a yes ends when a person who was not there joins the chat", async () => {
  const r = reach([]);
  r.door.allow(ME, "thr_1", REPO, [ME]);
  assert.deepEqual(await r.ask(), { may: "yes" });
  r.chat.people = [ME, OTHER];
  assert.deepEqual(await r.ask(), { may: "ask", people: [ME, OTHER] });
});
