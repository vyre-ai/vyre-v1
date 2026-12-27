// A job typed on Home that has not sent yet, and a message after it that the person edits: into a stop, and the job asks first; into other words of thanks, and the job keeps its order.
// A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { home, meanwhile } from "./support/home-job.ts";
import type { Home } from "./support/home-job.ts";

/** a thanks on Home that Vyre has read */
async function thanks(h: Home): Promise<string> {
  const id = await h.type("Thanks");
  await h.lines(h.main);
  return id;
}

const TAKEN_BACK: [string, (h: Home, at: { id: string; job: string }) => Promise<unknown>][] = [
  ["the person changes a thanks on Home into a stop", async (h) => h.did("chat.edit", { threadId: h.main, messageId: await thanks(h), body: "Do not send it" })],
  ["the person changes a thanks in the job's thread into a stop", async (h, { job }) => {
    const { messageId } = (await h.did("chat.post", { threadId: job, body: "Thanks" })).message;
    await h.lines(job);
    await h.did("chat.edit", { threadId: job, messageId, body: "Do not send it" });
    await h.lines(job);
  }],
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

const LEFT_ALONE: [string, (h: Home) => Promise<unknown>][] = [
  ["a thanks on Home, changed into other words of thanks,", async (h) => h.did("chat.edit", { threadId: h.main, messageId: await thanks(h), body: "Thank you very much" })],
];
for (const [what, then] of LEFT_ALONE)
  test(`${what} leaves the job its order`, async () => {
    const h = await home();
    try {
      await meanwhile(h, "Message Noah: first words", () => then(h));
      assert.deepEqual(h.got(["first words"]), ["first words"]);
      assert.equal(await h.held(), 0);
    } finally {
      await h.d.stop();
    }
  });
