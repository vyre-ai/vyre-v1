// Rewind on a real CLI turn on a booted daemon (chat gap G36, G37): the stand-in CLI engine (host/tests/fixtures/fake-cli-driver) writes files in its work folder across three turns; the person goes back to
// the second; the files match; the agent's next turn does not read the later messages; undoing the rewind brings it all back.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, call, connect, makeAgent, post, seededDir, waitFor } from "./support/live.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const cli = { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

/** The agent's work folder: <data>/work/<person>/<thread>/<agent>. */
const folders = (dir: string): string[] => {
  const out: string[] = [];
  const root = path.join(dir, "work");
  for (const p of fs.existsSync(root) ? fs.readdirSync(root) : [])
    for (const t of fs.readdirSync(path.join(root, p)))
      for (const a of fs.readdirSync(path.join(root, p, t))) out.push(path.join(root, p, t, a));
  return out;
};
/** Ask the stand-in which of the three asks it was given as the thread so far ("a=yes b=no c=no"). */
async function seenBy(d: Parameters<typeof post>[0], threadId: string, agentId: string, key: string): Promise<string> {
  return post(d, threadId, agentId, "histcheck", key);
}
const read = (dir: string, f: string): string | null => {
  const p = path.join(dir, f);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
};

/** How many chats may be tried until the point of the second turn was saved before the agent began. */
const TRIES = 5;
type Listed = { pointId: string; after?: string; files: number; during?: boolean };
/** Three turns that write files in a new chat, and the point of the turn that said "writefile a.txt two". */
async function threeTurns(
  d: Parameters<typeof post>[0],
  dir: string,
  agentId: string,
  key: string,
): Promise<{ threadId: string; work: string; target: Listed }> {
  const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `${key}-start` }))
    .data.thread.threadId as string;
  await post(d, threadId, agentId, "writefile a.txt one", `${key}-1`);
  await post(d, threadId, agentId, "writefile a.txt two", `${key}-2a`);
  await post(d, threadId, agentId, "writefile b.txt bee", `${key}-2b`);
  await post(d, threadId, agentId, "writefile c.txt see", `${key}-3`);
  const all = folders(dir);
  const work = all.find((f) => f.includes(`${path.sep}${threadId}${path.sep}`) && !f.endsWith("shared"));
  assert.ok(work, `the agent has no work folder: ${JSON.stringify(all.map((f) => [f, fs.readdirSync(f)]))}`);
  assert.equal(read(work, "a.txt"), "two\n");
  // the points: one per turn, newest first
  let last = "";
  const listed = await waitFor(
    async () => {
      const r = (await call(d, "engine.rewind.points", { threadId })).data as { available: boolean; points: Listed[] };
      last = JSON.stringify(r);
      return r.available && r.points.length >= 4 ? r : null;
    },
    20_000,
    () => last,
  );
  const target = listed.points.find((p) => p.after === "writefile a.txt two");
  assert.ok(target, JSON.stringify(listed.points.map((p) => p.after)));
  return { threadId, work, target };
}

test(
  "three turns write files; going back to the second puts the first turn's files back, the next turn does not read the later messages, and undoing brings it all back",
  { timeout: 300_000 },
  async () => {
    const dir = seededDir();
    const d = await boot(dir, null, { engineCli: cli });
    try {
      await connect(d);
      const agentId = await makeAgent(d, "Writer");
      // Vyre saves the folder as a turn starts, but waits only a moment for it (modules/engine/checkpoints.ts WAIT_MS). On a busy machine the save can land after the agent has begun; Vyre then marks the point
      // "during", and going back to it may rightly leave that turn's own file. Such a chat can not show an exact way back, so the turns run again in a new one. A point without the mark is held to every check below.
      let ready: Awaited<ReturnType<typeof threeTurns>> | null = null;
      for (let n = 1; n <= TRIES && ready === null; n++) {
        const t = await threeTurns(d, dir, agentId, `rw${n}`);
        if (t.target.during !== true) ready = t;
      }
      assert.ok(ready, `in ${TRIES} chats every point was saved after the agent had begun`);
      const { threadId, work, target } = ready;
      // go back to the start of the turn that said "writefile a.txt two": a.txt is "one" again, b.txt and c.txt are gone
      const back = await call(d, "chat.rewind", { threadId, pointId: target.pointId, idempotencyKey: "rw-back" });
      assert.equal(back.status, 200, JSON.stringify(back.data));
      assert.equal(read(work, "a.txt"), "one\n");
      assert.equal(read(work, "b.txt"), null);
      assert.equal(read(work, "c.txt"), null);
      // the chat keeps every message and says what happened
      const msgs = (await call(d, "chat.messages.list", { threadId })).data.messages as { body: string }[];
      assert.ok(
        msgs.some((m) => m.body === "writefile c.txt see"),
        "the chat still shows the later messages",
      );
      assert.ok(msgs.some((m) => /^Went back/.test(m.body)));
      // the later messages are folded away for the chat (a rewind in force with a range) and still readable; the line names who went back
      const live = (await call(d, "engine.rewind.points", { threadId })).data as {
        active: { afterSeq: number; uptoSeq: number; by: string; undoPointId?: string }[];
      };
      assert.equal(live.active.length, 1, "one rewind in force");
      const range = live.active[0]!;
      assert.ok(range.uptoSeq > range.afterSeq && range.undoPointId, "a range to fold and the point that undoes it");
      const folded = (
        (await call(d, "chat.messages.list", { threadId })).data.messages as { body: string; threadSeq: number }[]
      ).filter((m) => m.threadSeq > range.afterSeq && m.threadSeq <= range.uptoSeq && !/^Went back/.test(m.body));
      assert.ok(
        folded.some((m) => m.body === "writefile b.txt bee") && folded.some((m) => m.body === "writefile c.txt see"),
        "the folded messages are still there to read",
      );
      // the agent's next turn does not read what came after the point: it is given the first ask, and not the later ones
      assert.equal(await seenBy(d, threadId, agentId, "rw-h1"), "a=yes b=no c=no");
      // undo: the point the rewind took first brings the files back and the messages are read again
      const undo = (
        (await call(d, "engine.rewind.points", { threadId })).data as { points: { pointId: string; undo?: boolean }[] }
      ).points.find((p) => p.undo === true);
      assert.ok(undo, "the undo point is offered");
      // the agent's own turn may have written nothing; files are as the rewind left them
      const back2 = await call(d, "chat.rewind", { threadId, pointId: undo!.pointId, idempotencyKey: "rw-undo" });
      assert.equal(back2.status, 200, JSON.stringify(back2.data));
      assert.equal(read(work, "a.txt"), "two\n");
      assert.equal(read(work, "b.txt"), "bee\n");
      assert.equal(read(work, "c.txt"), "see\n");
      assert.equal(await seenBy(d, threadId, agentId, "rw-h2"), "a=yes b=yes c=yes", "the messages are read again");
      const after = (await call(d, "engine.rewind.points", { threadId })).data as { active: unknown[] };
      assert.equal(after.active.length, 0, "after Undo nothing is folded");
    } finally {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
