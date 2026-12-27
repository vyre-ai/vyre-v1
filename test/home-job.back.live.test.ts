// A job typed on Home that has not sent yet: what the person does next decides whether it still may. Changed words, a stop, a change of mind and a second order for the same person make it ask; a job about
// something else does not. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { home, meanwhile } from "./support/home-job.ts";
import type { Home } from "./support/home-job.ts";

test("one order typed on Home sends one message: the second waits for a yes", async () => {
  const h = await home();
  try {
    await meanwhile(h, "Message Noah: first words / second words", async () => undefined);
    assert.deepEqual(h.got(["first words", "second words"]), ["first words"]);
    assert.equal(await h.held(), 1);
  } finally {
    await h.d.stop();
  }
});

const TAKEN_BACK: [string, (h: Home, at: { id: string; job: string }) => Promise<unknown>][] = [
  ["the words on Home are changed", (h, { id }) => h.did("chat.edit", { threadId: h.main, messageId: id, body: "Do nothing please" })],
  ["the words on Home are deleted", (h, { id }) => h.did("chat.delete_message", { threadId: h.main, messageId: id })],
  ["the words in the job's thread are changed", async (h, { job }) => h.did("chat.edit", { threadId: job, messageId: (await h.lines(job)).find((m) => m.author.kind === "person")!.messageId, body: "Do nothing please" })],
  ["the person says on Home not to send anything", (h) => h.type("Please don't send anything for now")],
  ["the person says on Home to stop", (h) => h.type("Stop, do not message Noah")],
  ["the person takes it back on Home in other words", (h) => h.type("Scratch that, I will tell Noah myself")],
  ["the person names somebody else on Home", (h) => h.type("Wrong person, I meant Nora")],
  ["the person wants to see the words first", (h) => h.type("Show me the text first")],
  ["the person wants other words", (h) => h.type("Write more politely")],
  ["the person names somebody else in a line that looks like a new job", (h) => h.type("Tell Nora the lamp is on")],
  ["the person types another order for the same person", (h) => h.type("Message Noah that the lamp is broken")],
];
for (const [what, then] of TAKEN_BACK)
  test(`a job that has not sent yet asks first once ${what}`, async () => {
    const h = await home();
    try {
      await meanwhile(h, "Message Noah: first words", (at) => then(h, at));
      assert.deepEqual(h.got(["first words"]), []);
      assert.equal(await h.held(), 1);
    } finally {
      await h.d.stop();
    }
  });
