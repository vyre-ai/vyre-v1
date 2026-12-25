// Places: the strings the host puts in the address. No browser.
import assert from "node:assert/strict";
import test from "node:test";
import { placeOf, targetOf } from "./place.ts";
import { paneFor } from "./stage.ts";
import type { Project } from "./types.ts";

const projects = [{ id: "calls" }, { id: "a b" }] as Project[];
const pane = (t: { kind: string; id?: string; view?: string; title?: string }) => paneFor(t, projects);

test("Home is the empty place, a project and a thread have stable addresses", () => {
  assert.equal(placeOf(null), "");
  assert.equal(placeOf(pane({ kind: "project", id: "calls" })), "p/calls");
  assert.equal(placeOf(pane({ kind: "project", id: "calls", view: "t9" })), "p/calls/t/t9");
  assert.equal(placeOf(pane({ kind: "project", id: "a b" })), "p/a%20b");
});

test("tools and chats have places too", () => {
  assert.equal(placeOf(pane({ kind: "mail" })), "w/mail");
  assert.equal(placeOf(pane({ kind: "work", id: "calls" })), "w/work/calls");
  assert.equal(placeOf(pane({ kind: "chat", id: "sam", title: "Sam" })), "c/sam");
});

test("an agent's page keeps that its work is open, also when it was opened from the Team list", () => {
  assert.equal(placeOf(pane({ kind: "team", id: "agt_1", view: "work" })), "w/team/agt_1/on/work");
  assert.deepEqual(targetOf("w/team/agt_1/on/work"), { kind: "team", id: "agt_1", view: "work" });
  assert.deepEqual(targetOf("w/team/at/agt_1/on/work"), { kind: "team", at: "agt_1", view: "work" });
  assert.equal(placeOf(paneFor({ kind: "team", at: "agt_1", view: "work" }, projects)), "w/team/at/agt_1/on/work");
  assert.equal(placeOf(pane({ kind: "team", id: "agt_1" })), "w/team/agt_1");
});

test("a place opens what it names, and a place that names nothing is Home", () => {
  assert.deepEqual(targetOf("p/calls"), { kind: "project", id: "calls" });
  assert.deepEqual(targetOf("/p/calls/t/t9/"), { kind: "project", id: "calls", view: "t9" });
  assert.deepEqual(targetOf("p/a%20b"), { kind: "project", id: "a b" });
  assert.deepEqual(targetOf("w/work/calls"), { kind: "work", id: "calls" });
  assert.deepEqual(targetOf("w/mail"), { kind: "mail" });
  assert.deepEqual(targetOf("c/sam"), { kind: "chat", id: "sam" }, "no title is made up from the id");
  assert.equal(targetOf(""), null);
  assert.equal(targetOf("nonsense/x"), null);
  assert.deepEqual(targetOf("p/%E0%A4%A"), { kind: "project", id: "%E0%A4%A" }, "a broken escape is kept as typed, never thrown on");
});

test("every place the shell makes opens the same window again", () => {
  for (const t of [{ kind: "project", id: "calls", view: "t1" }, { kind: "mail" }, { kind: "work", id: "calls" }, { kind: "chat", id: "sam", title: "sam" }]) {
    const p = pane(t);
    const back = targetOf(placeOf(p));
    assert.equal(back && pane(back)?.key, p?.key);
  }
});
