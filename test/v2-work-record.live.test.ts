// The record of what agents did, on a booted daemon with only the model scripted: the screen itself, over the live provider, reads finished and running work.
// Before, it asked only for unfinished work and said "Nothing has run yet" in a company where a lot had run.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { FakeEl } from "../ui/src/v2/ledger/fakedom.ts";
import { mount } from "../ui/src/v2/ledger/index.ts";
import { maps } from "../ui/src/v2/ledger/live.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import type { LiveClient } from "../ui/src/v2/provider/types.ts";

type Live = Awaited<ReturnType<typeof boot>>;

/** The screen as a person has it open, until its words match. */
async function shows(d: Live, where: { view: string; id?: string }, want: RegExp): Promise<string> {
  const client: LiveClient = {
    call: async (cap, input) => {
      const r = await call(d, cap, input);
      if (r.status === 200) return r.data;
      const e = (r.data as { error?: { code?: string; message?: string } }).error;
      throw Object.assign(new Error(e?.message ?? "refused"), { code: e?.code });
    },
  };
  const el = new FakeEl();
  const data = createLiveProvider(client, maps, createTestClock(Date.now()));
  const page = mount(el as unknown as HTMLElement, { theme: "light", data, now: () => Date.now(), later: () => () => {}, onAction: () => {}, onOpen: () => {}, ...where });
  try {
    return await waitFor(async () => (want.test(el.text) ? el.text : null), 15_000, () => el.text);
  } finally {
    page.unmount();
  }
}

test("finished work is in the record with its steps, running work says so, and a task that is not there says nothing", async () => {
  let held = 0;
  const model = scriptedModel(async function* (input, run) {
    const said = String(input.trigger?.body ?? "");
    if (/HOLD/.test(said)) {
      held += 1;
      await new Promise<void>(() => undefined);
    }
    yield* run("records_query", { type: "contact" });
    yield { type: "text", text: "All read." };
    yield { type: "done" };
  });
  const dir = seededDir();
  const d = await boot(dir, model);
  try {
    await connect(d);
    const agent = await makeAgent(d, "Worker");
    await shows(d, { view: "ledger" }, /Nothing has run yet\./);

    const post = async (chat: string, body: string): Promise<void> => {
      await ok(d, "threads.set_mode", { threadId: chat, mode: "auto", idempotencyKey: `mode-${chat}` });
      await ok(d, "chat.post", { threadId: chat, body, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `post-${chat}` });
    };
    await post(await startChat(d, agent, "rec-1"), "Read the contacts");
    type Row = { runId: string; kind: string; status: string };
    const turn = (status: string) => async (): Promise<Row | null> =>
      ((await ok(d, "runs.activity.list", { scope: "mine", finished: true })).rows as Row[]).find((r) => r.kind === "turn" && r.status === status) ?? null;
    const done = (await waitFor(turn("succeeded"))) as Row;
    const page = await shows(d, { view: "ledger" }, /Worker Done/);
    assert.match(page, /Today: 1 task\. 1 done\./);
    assert.doesNotMatch(page, /Nothing has run|calls|tried again/);

    const task = await shows(d, { view: "task", id: done.runId }, /How it turned out/);
    assert.match(task, /Done\./);
    const events = (await ok(d, "runs.events.list", { runId: done.runId })).events as Array<{ type: string; payload: { text?: string } }>;
    const step = events.find((e) => e.type === "step")?.payload.text;
    assert.ok(step, "the server noted the step");
    assert.ok(task.includes(step), `the step is on the page: ${task}`);
    assert.doesNotMatch(task, /Worked|Undone/);

    await post(await startChat(d, agent, "rec-2"), "HOLD this");
    await waitFor(async () => (held > 0 ? true : null), 20_000);
    const going = (await waitFor(turn("running"))) as Row;
    assert.match(await shows(d, { view: "ledger" }, /Still going/), /Today: 2 tasks\. 1 done, 1 still going\./);
    assert.match(await shows(d, { view: "task", id: going.runId }, /Where it stands/), /Still going\./);

    await shows(d, { view: "task", id: `run_${"0".repeat(24)}` }, /Nothing here/);
    await shows(d, { view: "task", id: "hist-1" }, /Nothing here|Try again/);
  } finally {
    await stop(d);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
