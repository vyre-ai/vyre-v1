import { test } from "node:test";
import assert from "node:assert/strict";
import { carried } from "../host/src/gateway/carried-words.ts";

const defs = { s_ids: { type: "object", properties: { threadId: { type: "string" }, messageId: { type: "string" } } } };

test("a call that only names ids carries no words, also with a shared shape and the door's repeat key", () => {
  const said = carried({ $ref: "#/$defs/s_ids" }, { idempotencyKey: "a-1", threadId: "thr_abc", messageId: "msg_abc" }, defs);
  assert.deepEqual(said, { words: false, where: '{"messageId":"msg_abc","threadId":"thr_abc"}' });
});

test("text, and a key nobody declared, are words", () => {
  assert.equal(carried({ $ref: "#/$defs/s_ids" }, { threadId: "see the salary list" }, defs).words, true);
  assert.equal(carried({ $ref: "#/$defs/s_ids" }, { note: "x" }, defs).words, true);
});

test("an address or a link is part of where the words go, so a yes for one is not a yes for another", () => {
  const where = (input: object): string => carried(undefined, input).where;
  assert.notEqual(where({ to: ["mia@acme.test"] }), where({ to: ["x@stranger.test"] }));
  assert.notEqual(where({ to: ["mia@acme.test"] }), where({ to: ["mia@acme.test", "x@stranger.test"] }));
  assert.notEqual(where({ event: { attendees: [{ email: "mia@acme.test" }] } }), where({ event: { attendees: [{ email: "x@stranger.test" }] } }));
  assert.notEqual(where({ link: "https://a.test/x" }), where({ link: "https://b.test/x" }));
  assert.equal(where({ to: ["mia@acme.test"], body: "one text" }), where({ to: ["mia@acme.test"], body: "another text" }));
});

test("whatever the field is called, a new recipient, number or switch is another place; only the writing itself may change under one yes", () => {
  const where = (input: object): string => carried(undefined, input).where;
  for (const [a, b] of [[{ recipient: "Mia" }, { recipient: "Max" }], [{ channel: "team" }, { channel: "everyone" }], [{ phoneNumber: "+66 1" }, { phoneNumber: "+66 2" }], [{ public: false }, { public: true }], [{ seats: 1 }, { seats: 900 }]])
    assert.notEqual(where(a!), where(b!), JSON.stringify(b));
  for (const field of ["body", "text", "title", "note", "message", "content", "description", "comment", "summary", "subject", "first"])
    assert.equal(where({ [field]: "one text" }), where({ [field]: "another text" }), field);
});

test("in a tool Vyre does not know, no field counts as only text", () => {
  for (const action of ["computers.chrome.api", "computers.chrome.batch", "connectors.define", "connectors.run", "engine.mcp.call", "memory.erase"]) {
    const where = (title: string): string => carried(undefined, { input: { title } }, undefined, action).where;
    assert.notEqual(where("one text"), where("another text"), action);
  }
});

test("where each value sits counts: swapped, hidden instead of shown, and left out instead of empty are all another place", () => {
  const where = (input: object): string => carried(undefined, input).where;
  for (const [a, b] of [
    [{ from: { id: "a" }, to: { id: "b" } }, { from: { id: "b" }, to: { id: "a" } }],
    [{ people: [{ id: "mia", level: "manage" }, { id: "noah", level: "none" }] }, { people: [{ id: "mia", level: "none" }, { id: "noah", level: "manage" }] }],
    [{ hide: ["noah"], show: [] }, { hide: [], show: ["noah"] }],
    [{ body: "x" }, { body: "x", to: [] }],
    [{ to: null }, { to: "" }],
    [{ path: "x&public=true" }, { path: "x", public: true }],
  ])
    assert.notEqual(where(a!), where(b!), JSON.stringify(b));
});
