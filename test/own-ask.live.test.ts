// An automation asks, and the server stops while the yes is being carried out. After the start the question is written again and waits: opened from Home, its chat shows it with Allow, on a computer and on a
// phone. That chat has no message, and it once opened empty.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, connect, newAgent, say, seededDir, waitFor } from "./memory-live-kit.ts";
import { ok } from "./member-key-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";
import { asksOf } from "../ui/src/v2/shell/live.ts";
import type { Message, ThreadView } from "../ui/src/v2/room/queries.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** The files of a stopped server, as they are when it stopped while the call was running. */
function stoppedWhileSending(dir: string, taskId: string): void {
  let hit = 0;
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (!f.endsWith(".db")) continue;
    const db = new DatabaseSync(path.join(dir, f));
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gate_holds'").get())
        hit += Number(db.prepare("UPDATE gate_holds SET sending_at = ? WHERE task_id = ? AND state = 'held'").run(Date.now(), taskId).changes);
    } finally {
      db.close();
    }
  }
  assert.equal(hit, 1, "the held call is in the files");
}

test("a question an automation asked, written again after a stop, opens with its Allow", { timeout: 180_000 }, async (t) => {
  const dir = seededDir();
  let d: Daemon = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const agent = await newAgent(d, "Starry");
  const go = (cap: string, input: object) => ok(d, d.token, cap, input);
  const post = (url: string) => ({ triggers: [{ key: "manual" }], nodes: [{ id: "post", key: "http_request", input: { method: "POST", url, body: "Hi" } }] });
  const id = (await go("automations.create", { name: "Order news", definition: post("https://api.acme.test/x") })).automation.id as string;
  await go("access.share", { resource: { type: "automation", id }, subject: { kind: "agent", id: agent.id }, level: "edit" });
  await say(d, agent.id, `TOOL automations_draft_propose ${JSON.stringify({ automationId: id, definition: post("https://api.acme.test/{{ trigger.input.n }}/send"), summary: "x" })}`, "own-ask");
  await go("automations.proposal.accept", { automationId: id });
  await go("automations.set_enabled", { automationId: id, enabled: true });
  await go("automations.run", { automationId: id, payload: { n: "1", input: { n: "1" } } });
  const held = async () => {
    const items = (await go("tasks.needs_you", {})).items as { task: Record<string, unknown> & { source?: { kind?: string } } }[];
    return items.find((x) => x.task["kind"] === "approve" && x.task.source?.kind === "gate") ?? null;
  };
  const first = (await waitFor(async () => {
    await d.hooks?.pump?.();
    return held();
  }))!;
  const task = first.task["id"] as string;

  await d.stop();
  stoppedWhileSending(dir, task);
  d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  const again = (await waitFor(held))!;
  t.diagnostic("TASK " + JSON.stringify(again.task).slice(0, 2500));
  assert.equal(again.task["id"], task);
  assert.ok(again.task["digest"], "the question was written again");

  const home = asksOf({ items: [again] })[0]!;
  t.diagnostic("HOME " + JSON.stringify(home));
  assert.equal(home.action, "Open", "Home sends the person to the chat to read it");
  const threadId = home.readIn!.threadId!;
  assert.deepEqual((await go("chat.messages.list", { threadId })).messages, [], "the chat has no message that could carry the card");

  const client = { call: (cap: string, input: unknown) => ok(d, d.token, cap, input as object) };
  const computer = createLiveProvider(client, roomMaps, createTestClock());
  const phone = createLiveProvider(client, phoneMaps, createTestClock());
  const card = ((await computer.get("room.thread", { thread: threadId })) as ThreadView).messages.filter((m): m is Ask => m.k === "ask");
  t.diagnostic("CARD " + JSON.stringify(card));
  assert.deepEqual(card.map((m) => [m.task, m.yes, m.no]), [[task, "Allow", "Don't allow"]]);
  assert.equal(card[0]!.by, (again.task["assigned"] as { id: string }).id, "the person whose automation it is asks, and nobody else is named");
  const small = (await phone.get("phone.thread", { id: ":" + threadId })) as { messages: { k: string; ask?: Ask }[] };
  assert.deepEqual(small.messages.flatMap((m) => (m.k === "ask" ? [m.ask?.task] : [])), [task]);

  const raw = (await computer.get("room.hold", { task })) as { digest?: string };
  assert.equal(raw.digest, again.task["digest"], "the card reads the words as they are now");
  await computer.act("room.answer", { thread: threadId, ask: card[0]!.id, answer: "no" });
  assert.equal(await held(), null, "the answer reached the question");
  const after = (await createLiveProvider(client, roomMaps, createTestClock()).get("room.thread", { thread: threadId })) as ThreadView;
  assert.deepEqual(after.messages.filter((m) => m.k === "ask"), [], "an answered question asks nothing more");
});
