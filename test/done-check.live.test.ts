// "Done" is checked, in a running Vyre with real projects and agents: a false "I made it" is sent back and never read, one that is said again carries Vyre's line, and a true one goes out untouched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, seededDir, waitFor } from "./support/live.ts";
import { scriptedProvider } from "../agent/src/turn-engine/scripted-session.ts";

type Json = any;

test("what an agent says it made is looked up in the real lists before the answer is posted", { timeout: 200_000 }, async () => {
  let says = "";
  let then = "";
  const model = scriptedProvider({ script: () => [{ type: "text", text: says }, { type: "done" }], onFinish: () => [{ type: "text", text: then }, { type: "done" }] });
  const dir = seededDir();
  const d = await boot(dir, (o) => model.openSession(o));
  let n = 0;
  const ok = async (c: string, i: Json = {}): Promise<Json> => {
    const r = await call(d, c, { ...i, idempotencyKey: `done-${n++}` });
    assert.equal(r.status, 200, `${c}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Mila");
    await makeAgent(d, "Quill");
    await ok("projects.create", { type: "project", title: "Garden" });
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    const answers = async (): Promise<Json[]> => (await ok("chat.messages.list", { threadId })).messages.filter((m: Json) => m.author.kind === "agent" && m.body !== "");
    const ask = async (words: string, first: string, second = "never"): Promise<{ body: string; line: string[]; sentBack: number }> => {
      [says, then] = [first, second];
      const had = (await answers()).length;
      const notes = (): number => model.sessions.flatMap((s) => s.injected).length;
      const before = notes();
      await ok("chat.post", { threadId, body: words, mentions: [{ kind: "agent", id: agentId }] });
      await waitFor(async () => {
        await d.hooks?.pump?.();
        return (await answers()).length > had ? true : null;
      });
      const all = await answers();
      assert.equal(all.length, had + 1, "one answer");
      const m = all.find((x) => x.body === first || x.body === second)!;
      const last = all.sort((a, b) => a.threadSeq - b.threadSeq).at(-1) ?? m;
      return { body: last.body, line: last.blocks.map((b: Json) => b.data?.text).filter((t: unknown) => String(t).startsWith("Not found")), sentBack: notes() - before };
    };
    assert.deepEqual(await ask("Create the project Garden", "I created the project **Garden**."), { body: "I created the project **Garden**.", line: [], sentBack: 0 });
    assert.deepEqual(await ask("Create the agent Quill", "I created the agent **Quill**."), { body: "I created the agent **Quill**.", line: [], sentBack: 0 });
    assert.deepEqual(await ask("Please create the project Harbor.", "I created the project **Harbor**.", "I did not make Harbor."), { body: "I did not make Harbor.", line: [], sentBack: 1 });
    assert.deepEqual(await ask("Make an agent called Zephyr", "I created the agent **Zephyr**.", "I created the agent **Zephyr**, done."), { body: "I created the agent **Zephyr**, done.", line: ['Not found in Vyre: the agent "Zephyr".'], sentBack: 1 });
    assert.deepEqual(await ask("Add Quill to the project Garden", "I added **Quill** to the project **Garden**.", "Quill is not on Garden."), { body: "Quill is not on Garden.", line: [], sentBack: 1 });
    // a story about last week, true or not, is not what the person asked for: it goes out as it is
    const story = "On Monday I created the project **Pier**. On Tuesday you closed it.";
    assert.deepEqual(await ask("What did you do this week?", story), { body: story, line: [], sentBack: 0 });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
