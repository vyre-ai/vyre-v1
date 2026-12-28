// Activity on a real server: work on a job that is still open is not called done. The shapes come from the server, so a field read under the wrong name fails here.
// @reads /ui/src/v2/ledger/live.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLiveProvider } from "../ui/src/v2/provider/index.ts";
import type { LiveClient } from "../ui/src/v2/provider/types.ts";
import { maps } from "../ui/src/v2/ledger/live.ts";
import type { LedgerPage, TaskView } from "../ui/src/v2/ledger/queries.ts";
import { boot, call, connect, makeAgent, scriptedModel, waitFor } from "./support/live.ts";

test("an agent answers and stops with the job open: Activity says Waiting, on the list and the page, until the job is closed", { timeout: 120_000 }, async (t) => {
  const model = scriptedModel(async function* () {
    yield { type: "text", text: "I looked at it." } as never;
  });
  const d = await boot(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-activity-")), model, { args: ["--space", "spc_act", "--space-kind", "team"] });
  t.after(() => d.stop());
  await connect(d);
  const agentId = await makeAgent(d, "Dex");
  const made = await call(d, "tasks.create", { kind: "work", title: "Check the florist bill", assigned: { kind: "agent", id: agentId }, idempotencyKey: "act-1" });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const client = { call: async (cap: string, input: unknown) => {
    const got = await call(d, cap, input);
    if (got.status !== 200) throw new Error(cap + " " + JSON.stringify(got.data));
    return got.data;
  } } as unknown as LiveClient;
  const data = createLiveProvider(client, maps);
  const page = async (): Promise<LedgerPage> => (await data.get("ledger.page", {})) as LedgerPage;
  // the newest work by the agent: it may answer more than once before it goes quiet, and only the last one is still waiting
  const run = await waitFor(async () => {
    const first = (await page()).tasks[0];
    return first?.state === "waiting" ? { runId: first.id } : null;
  });
  const state = async (): Promise<string | undefined> => (await page()).tasks.find((x) => x.id === run.runId)?.state;
  const outcome = async (): Promise<string> => ((await data.get("ledger.task", { id: run.runId })) as TaskView).outcome;
  assert.equal(await state(), "waiting");
  assert.equal(await outcome(), "Waiting.");
  const job = (await call(d, "tasks.list", { scope: "all", limit: 50 })).data.tasks.find((x: { title: string }) => x.title === "Check the florist bill");
  const done = await call(d, "tasks.transition", { taskId: job.id, to: "canceled", expectedFrom: job.state });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(await state(), "done");
  assert.equal(await outcome(), "Done.");
});
