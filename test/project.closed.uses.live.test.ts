// What somebody outside a closed project can do with an id from it: wait for something to happen there, or hang its file on a task of their own. Neither may tell them anything.
import assert from "node:assert/strict";
import { test } from "node:test";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { goesOn, session } from "./private-answers-kit.ts";
import { closedProject } from "./project-closed-answers.kit.ts";
import { okAs, providerFetch } from "./vault-turn-asker-kit.ts";

test("a wait ends for who is in the project and not for who is outside, and its file stays shut on a task of theirs", { timeout: 200_000 }, async () => {
  const d = await boot(seededDir(), goesOn, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const { targets, who } = await closedProject(d);
    const id = (kind: keyof typeof targets): string => targets[kind]![0]![1];
    const [file, record] = [id("file"), id("record")];
    const own = (await okAs(d, "usr_noah", "tasks.create", { title: "Mine", assigned: { kind: "person", id: "usr_noah" }, fileIds: [file] })).task.id as string;
    await okAs(d, "usr_noah", "tasks.get", { taskId: own });
    const read = await fetch(`${d.url}/v1/files/read`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer usr_noah" }, body: JSON.stringify({ fileId: file }) });
    assert.equal(read.status, 404, "the file opened through the task");

    // the waits of who is inside end after about a second, and each look meanwhile moves the clock on 30 seconds: on a fast machine that is over an hour, and a wait that runs out also ends as succeeded
    const events = ["record.updated", "file.renamed", "channel.updated", "automation.updated"];
    const waits: { asks: string; owner: string; event: string; runId: string }[] = [];
    for (const [asks, owner] of [["usr_olivia", "usr_olivia"], ["usr_noah", "usr_noah"], [who[1]!, "usr_noah"]] as const)
      for (const event of events) waits.push({ asks, owner, event, runId: (await okAs(d, asks, "runs.wait_for", { on: { event }, timeout: "24h" })).runId });
    await okAs(d, "usr_olivia", "records.update", { type: "project", recordId: record, patch: { title: "Zanzibar two" } });
    await okAs(d, "usr_olivia", "files.rename", { fileId: file, name: "Zanzibar two.md" });
    await okAs(d, "usr_olivia", "channels.update", { channelId: id("channel"), topic: "Zanzibar topic" });
    await okAs(d, "usr_olivia", "automations.update", { automationId: id("automation"), name: "Zanzibar letters two" });

    const state = async (w: (typeof waits)[number]): Promise<string> => (await okAs(d, w.owner, "runs.get", { runId: w.runId })).run.status;
    const inside = waits.filter((w) => w.owner === "usr_olivia");
    const end = Date.now() + 60_000;
    // the waits of Olivia are the clock: when all of hers have ended, the others have been looked at as well
    while ((await Promise.all(inside.map(state))).some((s) => s !== "succeeded")) {
      assert.ok(Date.now() < end, "the waits of who is inside never ended");
      clock.t += 30_000;
      await d.hooks?.pump?.();
    }
    clock.t += 30_000;
    await d.hooks?.pump?.();
    for (const w of waits.filter((x) => x.owner !== "usr_olivia")) {
      const run = (await okAs(d, w.owner, "runs.get", { runId: w.runId })).run;
      assert.equal(run.status, "waiting", `${w.asks} learned of ${w.event}: ${run.summary}`);
    }
  } finally {
    await d.stop();
  }
});
