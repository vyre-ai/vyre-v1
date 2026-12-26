// A Forum post that names an agent and a person, on a real server that is killed at the worst moments: when the post is saved but nobody was told, when the agent is about to be noted as started, and when the agent is
// done but its answer is not saved. After the restart the agent has worked on it once and the person has one notice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, hostLog, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import { notices, read, scene, settle, worked } from "./support/forum-tags-kit.ts";

for (const [point, what] of [
  ["post", "the post is saved and nobody was told yet"],
  ["post-start", "the agent is about to be noted as started"],
  ["answer", "the agent is done and its answer is not saved yet"],
] as const)
  test(`the server is killed when ${what}: after the restart the agent worked once and the person has one notice`, { timeout: 240_000 }, async (t) => {
    const dir = seededDir();
    const { child, d, gone } = await hold(dir);
    let next: Daemon | undefined;
    t.after(async () => {
      child.kill("SIGKILL");
      await next?.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const { dana, agent, post } = await scene(d);
    fs.writeFileSync(path.join(dir, "kill-at"), point);
    await post("The scaffold firm changed their number.").catch((e: unknown) => assert.match(String(e), /fetch failed|ECONNRESET|ECONNREFUSED|socket|terminated/));
    const late = setTimeout(() => child.kill("SIGTERM"), 30_000);
    assert.equal(await gone, "SIGKILL", "the server was killed at the moment this test is about");
    clearTimeout(late);
    fs.rmSync(path.join(dir, "kill-at"));
    const postId = read(dir, "SELECT * FROM forum_post").find((p) => JSON.stringify(p).includes("scaffold"))?.["id"] as string;
    assert.ok(postId, "the post itself was saved");
    assert.equal(worked(dir, postId, agent.id), 0, "and nothing the agent did");

    // one of the three restarts once more: enough to see that a finished start is not taken up again
    for (const start of point === "answer" ? ["the restart", "one more restart"] : ["the restart"]) {
      await next?.stop();
      const up = (next = await boot(dir, standIn, undefined, { now: () => Date.now() }));
      await waitFor(async () => (await up.hooks?.pump?.(), worked(dir, postId, agent.id) > 0 ? true : null), 30_000, () => hostLog(up));
      await settle(up);
      assert.equal(worked(dir, postId, agent.id), 1, `the agent worked once, after ${start}`);
      assert.equal((await notices(up, dana.token, postId)).length, 1, `one notice, after ${start}`);
    }
  });
