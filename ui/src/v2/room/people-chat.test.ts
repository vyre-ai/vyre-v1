// A chat of people with no agent in it: the writing box names no agent, since nobody answers there unasked.
import test from "node:test";
import assert from "node:assert/strict";
import { plainComposer } from "./project-data.ts";
import { placeholderFor } from "./view.ts";
import type { RoomState } from "./view.ts";

const state = (faces: string[], people: string[]) =>
  ({
    me: "usr_anna",
    project: null,
    threads: [{ id: "th_1", name: "Lunch", status: "active", state: "", faces, people, moved: "" }],
    people: new Map([["agt_own", { id: "agt_own", name: "Assistant", agent: true }]]),
  }) as unknown as RoomState;

const box = (s: RoomState, guest = false): { lead: string; says: string } => {
  const c = plainComposer(s, null, "c:th_1");
  s.guest = guest as RoomState["guest"];
  s.composer = c;
  return { lead: c.lead, says: placeholderFor(s) };
};

test("people only: no agent is named or shown", () => {
  assert.deepEqual(box(state([], ["usr_anna", "usr_ben", "usr_cara"])), { lead: "", says: "Message the team" });
});

test("a chat with an agent in it still names that agent", () => {
  assert.deepEqual(box(state(["agt_own"], ["usr_anna"])), { lead: "agt_own", says: "Message Assistant" });
});

test("somebody else's Assistant is not the one to write to", () => {
  const s = state(["agt_anna"], ["usr_anna"]);
  s.people.set("agt_anna", { id: "agt_anna", name: "Cara\u2019s Assistant", agent: true, closed: true });
  assert.deepEqual(box(s), { lead: "", says: "Message the team" });
});
