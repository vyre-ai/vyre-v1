// Private words through an automation of the company, on a real server. It runs as itself, and it can not see who is in the company: that must never look like "nobody reads this chat".
// Only an open channel: one by invitation has its own list of who may speak, and an automation of the company can not be on it, so nothing it says gets there.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, onOrder, seededDir, waitFor } from "./memory-live-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
};

test("a company automation an agent wrote after it read a closed task does not post there, though everybody can read there", { timeout: 400_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now(), session } as never);
  let n = 0;
  const key = (): string => `pc-${++n}`;
  try {
    await connect(d);
    const as = (who: string, cap: string, input: object): Promise<any> => okAs(d, who, cap, input); // standard-ok: answers of many calls, read loosely as a client would
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const agent = await newAgent(d, "Starter");
    const diary = (await ok("agents.create", { name: "Diary", role: "Helps", sharing: "me", idempotencyKey: key() })).agent.agentId as string;
    const closed = (await ok("tasks.create", { title: "Limit is 310k", assigned: { kind: "agent", id: diary }, idempotencyKey: key() })).task.id as string;
    await assert.rejects(as("usr_noah", "tasks.get", { taskId: closed }), "Noah may not open the task");
    const made = (await ok("channels.create", { name: "launch", visibility: "public", agentIds: [], idempotencyKey: key() })).channel;
    const channel = { id: (made.id ?? made.channelId) as string, thread: made.mainThreadId as string };

    /** The agent does these in a new chat, one after the other, in Never ask. */
    const agentDoes = async (...lines: string[]): Promise<void> => {
      const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: key() })).thread.threadId as string;
      await ok("threads.set_mode", { threadId, mode: "never" });
      const says = `Order ${key()}`;
      onOrder.set(says, lines.join("\n"));
      await ok("chat.post", { threadId, body: says, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: key() });
    };
    const row = (name: string): { id: string; version: number } | undefined =>
      d.db!.all("SELECT id, version FROM automations_defs WHERE name = ?", name)[0] as { id: string; version: number } | undefined;
    /** The row is written a moment before the server knows who may open it, so a test that asks at once can be told there is no such automation. */
    const opens = (automationId: string): Promise<true> =>
      waitFor(async () => (await d.hooks?.pump?.(), (await call(d, "automations.get", { automationId })).status === 200 || null));
    const tool = (name: string, input: object): string => `TOOL ${name} ${JSON.stringify({ ...input, idempotencyKey: key() })}`;
    const read = `TOOL tasks_get ${JSON.stringify({ taskId: closed })}`;
    const says = (text: string): object => ({
      triggers: [{ key: "manual" }],
      nodes: [{ id: "p", key: "post_message", input: { threadId: channel.thread, text } }],
    });
    /** The agent writes it, Olivia makes it the company's and lets it post there, and `who` turns it on. */
    const company = async (name: string, text: string, who: string, reads: string[]): Promise<string> => {
      await agentDoes(...reads, tool("automations_create", { name, definition: says(text) }));
      const { id } = await waitFor(async () => (await d.hooks?.pump?.(), row(name) ?? null));
      await opens(id);
      await ok("automations.promote", { automationId: id, confirm: true });
      const subject = { kind: "service", id: `svc_${id.slice(4)}` };
      await ok("access.share", { resource: { type: "channel", id: channel.id }, subject, level: "edit", idempotencyKey: key() });
      await as(who, "automations.set_enabled", { automationId: id, enabled: true, idempotencyKey: key() });
      return id;
    };
    const ends = async (automationId: string, who = "usr_olivia"): Promise<string> => {
      const { runId } = await as(who, "automations.run", { automationId, idempotencyKey: key() });
      return waitFor(async () => {
        await d.hooks?.pump?.();
        const { run } = await as(who, "runs.get", { runId });
        return ["queued", "running"].includes(run.status) ? null : `${run.status} ${JSON.stringify(await as(who, "runs.steps", { runId })).slice(0, 500)}`;
      });
    };
    const noahSees = async (text: string): Promise<boolean> =>
      ((await as("usr_noah", "chat.messages.list", { threadId: channel.thread })).messages as { body?: string }[]).some((m) => String(m.body).includes(text));

    const plain = await ends(await company("plain", "lunch at one", "usr_olivia", []));
    assert.equal(await noahSees("lunch at one"), true, `nothing closed was read, so it is posted (${plain})`);

    const formula = await ends(await company("formula", "{{ 'sum ' + '310k' }}", "usr_olivia", [read]));
    assert.equal(await noahSees("sum 310k"), false, `nobody could read what a formula puts together (${formula})`);

    const closedToAdam = /source_not_open/;
    await assert.rejects(company("typed", "typed 310k", "usr_adam", [read]), closedToAdam, "Adam may not open the task, so he can not turn it on");
    const typed = row("typed")!.id;
    await assert.rejects(as("usr_adam", "automations.run", { automationId: typed, idempotencyKey: key() }), "nor can he run it");
    assert.equal(await noahSees("typed 310k"), false, "nothing of it is in the chat");

    await agentDoes(read, tool("automations_create", { name: "first", definition: says("template 310k") }));
    const source = (await waitFor(async () => (await d.hooks?.pump?.(), row("first") ?? null))).id;
    await opens(source);
    await ok("automations.promote", { automationId: source, confirm: true });
    await assert.rejects(as("usr_adam", "templates.save", { kind: "automation", ref: source, title: "Sum", idempotencyKey: key() }), closedToAdam, "Adam can not copy what he may not open");
    const { templateId } = (await ok("templates.save", { kind: "automation", ref: source, title: "Sum", idempotencyKey: key() })).template;
    const its = (await as("usr_adam", "templates.install", { templateId, idempotencyKey: key() })).installed[0].id as string;
    await assert.rejects(as("usr_adam", "automations.set_enabled", { automationId: its, enabled: true, idempotencyKey: key() }), closedToAdam, "what he makes from her template is as closed as the first one");
    assert.equal(await noahSees("template 310k"), false, "nothing of it is in the chat");

    const later = await company("later", "hello", "usr_olivia", [read]);
    const was = row("later")!.version;
    await agentDoes(tool("automations_update", { automationId: later, expectedVersion: was, definition: says("later 310k") }));
    await waitFor(async () => (await d.hooks?.pump?.(), row("later")!.version > was || null));
    const changed = await ends(later);
    assert.equal(await noahSees("later 310k"), false, `nobody said yes to the new words (${changed})`);
  } finally {
    onOrder.clear();
    await d.stop();
  }
});
