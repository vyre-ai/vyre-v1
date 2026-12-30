// The main chat knows what was decided in a thread of the same person: a thread is started from it, something is decided there, and the agent in the main chat is given it afterwards. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { home, meanwhile } from "./support/home-job.ts";

test("after a thread is decided, the main chat is given what was said there, and what came out once it is done", async () => {
  const h = await home();
  try {
    // the person has a memory of their own, which no colleague can see: the main chat already has it, so it holds no line back
    await h.did("memory.remember", { text: "I drink tea without sugar", layer: "person" });
    let job = "";
    await meanwhile(h, "Message Noah: the lamp is blue", async (at) => void (job = at.job));
    const ask = async (body: string): Promise<string> => {
      h.read.delete(h.main);
      await h.type(body);
      await h.lines(h.main);
      await h.quiet();
      return h.read.get(h.main) ?? "";
    };
    assert.match(await ask("What did the thread say?"), /Last said there: [^\n]*Finished\./);
    await h.did("threads.close", { threadId: job, result: "Blue lamp chosen" });
    assert.match(await ask("What was decided?"), /Came out: [^\n]*Blue lamp chosen/);
    h.mark(job);
    assert.doesNotMatch(await ask("And now?"), /Blue lamp chosen/);
  } finally {
    await h.d.stop();
  }
});
