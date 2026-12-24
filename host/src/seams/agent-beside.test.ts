import test from "node:test";
import assert from "node:assert/strict";
import { agentPersonIn } from "./agent-beside.ts";

const AGENT = "agt_diary";
function find(o: { people?: string[]; may?: string[]; open?: boolean; sitsIn?: string; ask?: string }): string | undefined {
  return agentPersonIn(
    {
      parentOf: (id) => (id === "thr_reply" ? "thr_chat" : null),
      sits: (id, agent) => id === (o.sitsIn ?? "thr_chat") && agent === AGENT,
      people: (id) => (id === "thr_chat" ? (o.people ?? []) : []),
      ownerOf: () => "usr_olivia",
      mayUse: (p) => (o.may ?? []).includes(p),
      inOpenChannel: () => o.open === true,
    },
    o.ask ?? "thr_chat",
    AGENT,
  );
}

test("the person in the chat who may use the agent is found, in a reply too", () => {
  const o = { people: ["usr_noah", "usr_olivia"], may: ["usr_olivia"] };
  assert.equal(find(o), "usr_olivia");
  assert.equal(find({ ...o, ask: "thr_reply" }), "usr_olivia");
  assert.equal(find({ people: ["usr_noah", "usr_kim"], may: ["usr_kim", "usr_olivia"] }), "usr_kim", "somebody it was shared with brought it");
});
test("nobody is found once everybody who may use it has gone, or when it does not sit there", () => {
  assert.equal(find({ people: ["usr_noah"], may: ["usr_olivia"] }), undefined);
  assert.equal(find({ people: ["usr_olivia"], may: [] }), undefined);
  assert.equal(find({ people: ["usr_olivia"], may: ["usr_olivia"], sitsIn: "thr_other" }), undefined);
});
test("in an open channel, which lists nobody, it is the agent's own person", () => {
  assert.equal(find({ may: ["usr_olivia"], open: true }), "usr_olivia");
  assert.equal(find({ may: [], open: true }), undefined, "stopped or removed");
});
