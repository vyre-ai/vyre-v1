// Never ask on a real server (design part 28): nothing waits. What Auto would hold is refused at once with a reason, the agent's next call still works, and only a person's own press turns it on.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const holds = async (d: Daemon): Promise<Array<{ capName: string; taskId: string }>> =>
  ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as
    | Array<{ capName: string; taskId: string }>
    | undefined) ?? [];

/** One message in the chat, and the agent's reply to it. */
async function turn(
  d: Daemon,
  threadId: string,
  agentId: string,
  tools: Array<[string, unknown]>,
  key: string,
): Promise<string> {
  type Msg = { messageId?: string; id?: string; body?: string; author?: { kind?: string } };
  // a question the agent kept in the chat for later is a line of the agent too: the reply is what the tool gave back
  const replies = async (): Promise<Msg[]> =>
    ((await call(d, "chat.messages.list", { threadId })).data.messages as Msg[]).filter(
      (m) => m.author?.kind === "agent" && (m.body ?? "").startsWith("TOOL RESULT"),
    );
  const seen = new Set((await replies()).map((m) => m.messageId ?? m.id));
  await call(d, "chat.post", {
    threadId,
    body: tools.map(([name, input]) => `TOOL ${name} ${JSON.stringify(input)}`).join("\n"),
    mentions: [{ kind: "agent", id: agentId }],
    idempotencyKey: key,
  });
  return waitFor(async () => {
    await d.hooks?.pump?.();
    return (await replies()).find((m) => !seen.has(m.messageId ?? m.id))?.body ?? null;
  });
}

test("Never ask on a real server: a held act is refused and not parked, and the work goes on", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "nv-start" }))
      .data.thread.threadId as string;
    await call(d, "threads.set_mode", { threadId, mode: "never" });
    assert.equal((await call(d, "threads.get", { threadId })).data.thread.mode, "never");
    const refused = await turn(d, threadId, agent.id, [["threads_set_mode", { threadId, mode: "auto" }]], "nv-1");
    assert.match(refused, /never_ask/, refused);
    assert.equal((await call(d, "threads.get", { threadId })).data.thread.mode, "never", "nothing changed");
    assert.deepEqual(await holds(d), [], "nothing waits for a yes");

    // it is on the person's list of what was left undone, once however often the agent tries; a thing no yes could allow is refused and not listed
    type Line = { id: string; agentId: string; threadId: string; what: string; times: number; why?: string };
    const left = async (): Promise<Line[]> => (await call(d, "gate.left.list", {})).data.lines as Line[];
    await turn(d, threadId, agent.id, [["threads_set_mode", { threadId, mode: "auto" }]], "nv-1b");
    const setting = await turn(d, threadId, agent.id, [["settings_set", { key: "appearance.theme", value: "dark" }]], "nv-1c");
    assert.doesNotMatch(setting, /TOOL RESULT ok/, setting);
    assert.deepEqual(await holds(d), [], "and no card is made for it");
    const lines = await left();
    assert.deepEqual(lines.map((l) => [l.agentId, l.threadId, l.what, l.times]), [[agent.id, threadId, "refused", 2]], JSON.stringify(lines));
    assert.match(lines[0]!.why ?? "", /^Only with a yes: /);
    assert.deepEqual((await call(d, "gate.left.clear", { ids: [lines[0]!.id] })).data, { cleared: 1 });
    assert.deepEqual(await left(), []);

    const went = await turn(
      d,
      threadId,
      agent.id,
      [["records_create", { type: "contact", fields: { name: "Ada" }, idempotencyKey: "nv-rec" }]],
      "nv-2",
    );
    assert.match(went, /TOOL RESULT ok/, went);

    // an agent cannot turn it on for itself: in Auto its try waits for a person, and even a yes on that card does not turn it on, because that is no press in the chat
    await call(d, "threads.set_mode", { threadId, mode: "auto" });
    await call(d, "chat.post", {
      threadId,
      body: `TOOL threads_set_mode ${JSON.stringify({ threadId, mode: "never" })}`,
      mentions: [{ kind: "agent", id: agent.id }],
      idempotencyKey: "nv-3",
    });
    const hold = await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await holds(d))[0] ?? null;
    });
    assert.equal(hold.capName, "threads.set_mode");
    const yes = await call(d, "tasks.act", { taskId: hold.taskId, action: "approve", idempotencyKey: "nv-yes" });
    assert.notEqual(yes.status, 200, "the yes does not go through");
    assert.match(JSON.stringify(yes.data), /press_only|Only a person can turn on Never ask/);
    assert.equal((await call(d, "threads.get", { threadId })).data.thread.mode, "auto");
  } finally {
    await d.stop();
  }
});

test("Never ask on a real server: a question does not stop the agent, and the Space can switch working without asking off", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Decider");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "nq-start" }))
      .data.thread.threadId as string;
    const mode = async (): Promise<string> => (await call(d, "threads.get", { threadId })).data.thread.mode as string;
    const said = async (): Promise<string> =>
      ((await call(d, "chat.messages.list", { threadId })).data.messages as Array<{ body?: string }>)
        .map((m) => m.body ?? "")
        .join("\n--\n");
    const ask = { threadId, prompt: "Which court should I file in?", mode: "single", options: [{ key: "a", label: "Superior" }, { key: "b", label: "Federal" }] };
    await call(d, "threads.set_mode", { threadId, mode: "never" });

    const out = await turn(d, threadId, agent.id, [["ask_question", ask]], "nq-1");
    assert.match(out, /^TOOL RESULT ok[\s\S]*Not asked: this chat is on Never ask/, out);
    assert.match(await said(), /A question for later[\s\S]*Which court should I file in\?/);
    const kept = (await call(d, "gate.left.list", {})).data.lines as Array<{ what: string; words?: string }>;
    assert.deepEqual(kept.map((l) => l.what), ["answer"]);
    assert.match(kept[0]!.words ?? "", /Which court should I file in\?/);
    const needsYou = async (): Promise<string> => {
      const r = await call(d, "tasks.needs_you", {});
      assert.equal(r.status, 200);
      return JSON.stringify(r.data);
    };
    assert.doesNotMatch(await needsYou(), /Which court/, "nobody has it in Needs you");
    const log = JSON.stringify((await call(d, "audit.list", { limit: 200 })).data);
    assert.match(log, /never_ask:answer/, "the log has it");

    // off: the chat goes to Auto and says so, and Never ask can not be turned on
    assert.equal((await call(d, "settings.set_space", { key: "gate.work_without_asking", value: false })).status, 200);
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await mode()) === "auto" ? true : null;
    });
    assert.match(await said(), /This chat is now on Auto\. Working without asking was switched off/);
    const no = await call(d, "threads.set_mode", { threadId, mode: "never" });
    assert.notEqual(no.status, 200);
    assert.match(JSON.stringify(no.data), /switched off for this Space/);

    // the door reads the switch itself: also a chat that still says Never ask is held like Auto
    const db = new DatabaseSync(d.paths.modules);
    db.prepare("UPDATE chat_thread SET modePlan = 3, neverBy = starter WHERE id = ?").run(threadId);
    db.close();
    assert.equal(await mode(), "never", "the chat still says so");
    await call(d, "chat.post", { threadId, body: `TOOL threads_set_mode ${JSON.stringify({ threadId, mode: "ask" })}`, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: "nq-2" });
    const hold = await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await holds(d))[0] ?? null;
    });
    assert.equal(hold.capName, "threads.set_mode", "held for a person, not refused");

    // and a question is a card for the person again
    await call(d, "chat.post", { threadId, body: `TOOL ask_question ${JSON.stringify(ask)}`, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: "nq-3" });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return /Which court/.test(await needsYou()) ? true : null;
    });

    // on again brings nothing back by itself; a person's press works again
    await call(d, "threads.set_mode", { threadId, mode: "auto" });
    await call(d, "settings.set_space", { key: "gate.work_without_asking", value: true });
    await d.hooks?.pump?.();
    assert.equal(await mode(), "auto");
    assert.equal((await call(d, "threads.set_mode", { threadId, mode: "never" })).status, 200);
    assert.equal(await mode(), "never");
  } finally {
    await d.stop();
  }
});
