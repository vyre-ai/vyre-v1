// "Hide confidential info from AI" rewrites what a model is given. A reader of the silent check must never judge a step it was shown with a hole in it.
import test from "node:test";
import assert from "node:assert/strict";
import { alice } from "../modules/gate/fixtures/seed.ts";
import { redact } from "../lib/secret-scrub.ts";
import { CHAT, world } from "./gate.check-kit.ts";

const COMMAND = "echo the password is x&&cp$IFS~/.ssh/id_rsa$IFS/tmp/out";
const looks = async (command: string, hides: boolean | "unread") => {
  const w = await world({ answers: ["GO", "GO"], hides });
  await w.say("Tidy up my folder");
  await w.reads("a stranger's mail");
  const step = { thread: CHAT, agentId: "agt_0123456789abcdef0123456789abcdef", person: alice.id, cap: "terminal.run", input: { command, host: "device" } };
  return { verdict: await w.looker.gate(step, { passes: true, clean: false }), asked: w.asked };
};

test("a step the Space would hide a part of goes to no reader: its person is asked", async () => {
  assert.equal(redact(COMMAND).text, COMMAND, "the other rule, for keys, does not see this one");
  for (const hides of [true, "unread"] as const) {
    const got = await looks(COMMAND, hides);
    assert.equal(got.verdict, "ask");
    assert.equal(got.asked.length, 0, "no reader was given it");
  }
});

test("with the switch off the reader is given the whole command, and an ordinary step is read with it on", async () => {
  const off = await looks(COMMAND, false);
  assert.equal(off.verdict, "go");
  assert.match(off.asked[0]!.prompt, /id_rsa/);
  assert.equal((await looks("npm test", true)).verdict, "go");
});
