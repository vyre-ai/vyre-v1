// A helper an agent starts in a chat is made for that job, so making it does not wait for a person. Every other way an agent makes an agent still does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { moduleWhens } from "../host/src/daemon/gate-hook.ts";

const held = moduleWhens(new Map(), () => null, async () => null)["gate.by_actor"]!;
const agent = { principal: { kind: "agent" as const, id: "agt_lead" }, thread: "thr_a" };
const from = (callerCap?: string, callerModule?: string) => held({}, { ...agent, callerCap, callerModule } as typeof agent);

test("starting a helper makes its teammate without an approval", () => {
  assert.equal(from("engine.crew.start", "engine"), false);
  // in a project: the helper start asks for a teammate, and the teammate call makes the agent
  assert.equal(from("projects.teammates.create", "projects"), false);
});

test("an agent making an agent any other way still waits for a person", () => {
  assert.equal(from(), true);
  assert.equal(from("engine.thread.create", "engine"), true);
  // an installed app can name a capability like ours, never the module
  assert.equal(from("engine.crew.start", "app.someone"), true);
  assert.equal(from("projects.teammates.create", "app.someone"), true);
});
