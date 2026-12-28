// An agent that joins a thread that is already open (a task's reviewer) can be woken, and a thread opened for one person can be worked for another (a task thread is worked for whoever asked for the task).
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider } from "../src/turn-engine/index.ts";

const say = [{ type: "text" as const, text: "On it." }, { type: "done" as const }];

test("engage adds an agent once, as a listener beside a lead, and a wake then runs it", async () => {
  const p = scriptedProvider({ script: () => say });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread({ id: "T", kind: "thread", starter: "svc", agents: [{ id: "doer", mode: "lead" }] });
  engine.engage("T", { id: "checker", mode: "lead" });
  engine.engage("T", { id: "checker", mode: "lead" });
  assert.deepEqual(
    engine.agents("T").map((a) => [a.id, a.mode]),
    [
      ["doer", "lead"],
      ["checker", "listen"],
    ],
    "one lead per thread, and joining twice changes nothing",
  );
  engine.wake("T", "checker", { about: "test", from: "usr_dana" });
  await engine.idle("T");
  assert.equal(
    p.specs[0]!.agent.id,
    "checker",
    "the wake runs the engaged agent first (its plain reply then goes to the lead, as in any chat)",
  );
});

test("a wake runs for the person it names, whoever the chat belongs to, and one that names nobody does not run", async () => {
  const p = scriptedProvider({ script: () => say });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread({ id: "T", kind: "thread", starter: "svc_host", agents: [{ id: "doer", mode: "listen" }] });
  engine.setStarter("T", "usr_owner");
  engine.wake("T", "doer", { about: "test", from: "usr_mia" });
  await engine.idle("T");
  assert.equal(p.specs[0]!.asker, "usr_mia");
  engine.wake("T", "doer", { about: "other", from: "" });
  await engine.idle("T");
  assert.equal(p.specs.length, 1, "nothing was opened for the owner of the chat");
  assert.deepEqual([engine.turns("T").at(-1)!.error?.code, engine.turns("T").at(-1)!.asker], ["no_asker", ""]);
  assert.throws(() => engine.setStarter("nope", "x"), RangeError);
});
