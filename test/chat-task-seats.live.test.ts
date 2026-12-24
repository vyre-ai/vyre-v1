// Somebody who is given only the task sees the task, not the chat: a task that sits in a chat it did not make never changes who is in it, and the answer still arrives.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type J = Record<string, unknown>;
const [noah, owner] = ["usr_noah", "usr_olivia"] as const;
const engine = (async () => ({ warm: true, async *send() { yield { type: "text", text: "Fine." }; yield { type: "done" }; }, sendToolResult() {}, inject() {}, async cancel() {}, async close() {} })) as never;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
const start = (dir: string): Promise<Daemon> => boot(dir, engine, undefined, { providerFetch, session } as never);
let n = 0;
const key = (): string => `cts${++n}`;
const raw = async (d: Daemon, who: string, cap: string, input: J): Promise<{ status: number; text: string }> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify(input) });
  return { status: r.status, text: await r.text() };
};
const settle = async (d: Daemon): Promise<void> => {
  for (let k = 0; k < 8; k++) {
    clock.t += 1000;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
};

test("a task that sits in a chat never changes who is in that chat", { timeout: 300_000 }, async () => {
  const dir = seededDir();
  let d = await start(dir);
  try {
    await connect(d);
    const ears = (await okAs(d, owner, "agents.create", { name: "Ears", role: "Listens", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    const other = (await okAs(d, owner, "agents.create", { name: "Other", role: "Helps", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    const newChat = async (): Promise<string> => (await okAs(d, owner, "chat.start", { kind: "chat", agentIds: [ears], idempotencyKey: key() })).thread.threadId as string;
    const quiet = (await okAs(d, owner, "channels.create", { name: "quiet", visibility: "invite" })).channel;
    const taskOf = (word: string): string => {
      const made = d.db!.all("SELECT id FROM tasks_core WHERE title LIKE ?", `%${word}%`) as { id: string }[];
      assert.equal(made.length, 1, `${word} became one task`);
      return made[0]!.id;
    };
    const ask = async (threadId: string, word: string): Promise<string> => {
      await okAs(d, `${ears}+${owner}`, "chat.question.ask", { threadId, prompt: `Raise ${word}?`, mode: "single", options: [{ key: "a", label: "Yes" }, { key: "b", label: "No" }] });
      await settle(d);
      return taskOf(word);
    };
    const peopleIn = (threadId: string): string[] => (d.db!.all("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL AND principal LIKE ?", threadId, "usr_%") as { principal: string }[]).map((r) => r.principal).sort();
    const agentsIn = (threadId: string): string[] => (d.db!.all("SELECT agentId AS agent FROM chat_thread_agent WHERE thread = ? AND deleted_at IS NULL", threadId) as { agent: string }[]).map((r) => r.agent).sort();
    const who = (threadId: string): J => ({ people: peopleIn(threadId), agents: agentsIn(threadId) });
    const give = async (by: string, taskId: string, to: J, slot = "assigned"): Promise<void> => {
      await okAs(d, by, "tasks.assign", { taskId, slot, to, idempotencyKey: key() });
      await settle(d);
    };
    const person = (id: string): J => ({ kind: "person", id });
    const stillHers = async (threadId: string, when: string): Promise<void> => {
      assert.equal((await raw(d, owner, "threads.get", { threadId })).status, 200, `${when}: the owner still has the chat`);
      assert.equal((await raw(d, noah, "threads.get", { threadId })).status, 404, `${when}: the colleague does not`);
    };

    // a question in a private chat, given away, taken back and given again
    const own = await newChat();
    const mine = await ask(own, "Quollamine");
    const before = who(own);
    await give(owner, mine, person(noah));
    assert.deepEqual(who(own), before, "given to a colleague");
    await stillHers(own, "given");
    await give(owner, mine, person(owner));
    await give(owner, mine, person(noah));
    assert.deepEqual(who(own), before, "taken back and given again");

    // the colleague answers from the task, and the agent hears it in her chat
    await okAs(d, noah, "tasks.act", { taskId: mine, action: "answer", note: "Yes", idempotencyKey: key() });
    await settle(d);
    const block = d.db!.all("SELECT state, answeredBy FROM chat_block WHERE thread = ?", own) as { state: string; answeredBy: string }[];
    assert.deepEqual(block.map((r) => ({ ...r })), [{ state: "done", answeredBy: noah }], "the question is answered, by the one who had the task");
    const read = await raw(d, owner, "chat.messages.list", { threadId: own, limit: 50 });
    assert.ok(read.text.includes("Answered: Yes (a)"), `she reads the answer in her chat: ${read.text.slice(0, 300)}`);
    await stillHers(own, "answered");

    // a plan instead of a question
    const planned = await newChat();
    await okAs(d, `${ears}+${owner}`, "chat.plan.propose", { threadId: planned, title: "Quollaplan", steps: [{ text: "Count them" }] });
    await settle(d);
    const plan = taskOf("Quollaplan");
    await give(owner, plan, person(noah), "approver");
    const beforePlan = who(planned);
    await stillHers(planned, "a plan given");
    await okAs(d, noah, "tasks.act", { taskId: plan, action: "approve", idempotencyKey: key() });
    await settle(d);
    assert.deepEqual(d.db!.all("SELECT state FROM chat_plan WHERE thread = ?", planned).map((r) => ({ ...(r as J) })), [{ state: "approved" }], "approved from outside the chat");
    assert.deepEqual(who(planned), beforePlan, "and nobody moved");

    // given to an agent that is not in the chat: it works in a chat of the task, not in hers
    const third = await newChat();
    const forAgent = await ask(third, "Quollaagent");
    const beforeAgent = who(third);
    await give(owner, forAgent, { kind: "agent", id: other });
    assert.deepEqual(who(third), beforeAgent, "an agent is not let in either");
    await give(owner, forAgent, person(owner));
    assert.deepEqual(who(third), beforeAgent);

    // an invite-only channel
    const inChannel = await ask(quiet.mainThreadId, "Quollaquiet");
    const beforeChannel = who(quiet.mainThreadId);
    await give(owner, inChannel, person(noah));
    await give(owner, inChannel, person(owner));
    assert.deepEqual(who(quiet.mainThreadId), beforeChannel, "an invite-only channel");
    assert.equal((await raw(d, owner, "threads.get", { threadId: quiet.mainThreadId })).status, 200);
    assert.equal((await raw(d, noah, "threads.get", { threadId: quiet.mainThreadId })).status, 404);

    // nobody but the chat ties a task to a question: an answer from outside the chat rests on that tie
    const last = await newChat();
    const blocks = (): J[] => d.db!.all("SELECT id, state FROM chat_block WHERE thread = ?", last).map((r) => ({ ...(r as J) }));
    const given = await ask(last, "Quollakept");
    const firstBlock = blocks()[0]!.id as string;
    await ask(last, "Quollaother");
    const otherBlock = blocks().find((x) => x.id !== firstBlock)!.id as string;
    await give(owner, given, person(noah));
    // the one who has a task cannot point it at another question of that chat
    const note = async (op: string, k: string, value?: string): Promise<number> => (await raw(d, noah, `tasks.working_notes.${op}`, { taskId: given, key: k, ...(value === undefined ? {} : { value }), idempotencyKey: key() })).status;
    assert.equal(await note("set", "brief", "Read this"), 200, "they may write a note of their own");
    assert.notEqual(await note("set", "chat.block", otherBlock), 200, "but not the tie");
    assert.notEqual(await note("delete", "chat.block"), 200, "nor take it off");
    await okAs(d, noah, "tasks.act", { taskId: given, action: "answer", note: "Yes", idempotencyKey: key() });
    await settle(d);
    assert.equal(blocks().find((x) => x.id === otherBlock)!.state, "waiting", "the other question was not answered");
    // nor does a task made by hand start with the tie, even from somebody who is in the chat
    const made = await raw(d, owner, "tasks.create", { kind: "answer", title: "Mine now", assigned: person(owner), source: { kind: "chat", id: last }, notes: { "chat.block": otherBlock, brief: "Kept" }, idempotencyKey: key() });
    assert.equal(made.status, 200, made.text.slice(0, 300));
    assert.ok(made.text.includes("Kept") && !made.text.includes("chat.block"), `the tie is left off: ${made.text.slice(0, 600)}`);

    // what already happened: an owner who was taken out by giving a task gets back in at the next start
    const locked = await newChat();
    const moved = await ask(locked, "Quollalocked");
    await give(owner, moved, person(noah));
    const rows = d.db!.all("SELECT at FROM tasks_history WHERE task_id = ? AND type = ?", moved, "assigned") as { at: number }[];
    d.db!.run("UPDATE chat_thread_member SET deleted_at = ? WHERE thread = ? AND principal = ?", rows[0]!.at, locked, owner);
    d.db!.run("DELETE FROM chat_cleanup_done WHERE name LIKE ?", "task_lockout%");
    // somebody who left their own chat by themselves stays out
    const left = await newChat();
    await okAs(d, owner, "threads.members.add", { threadId: left, personId: noah });
    await ask(left, "Quollaleft");
    clock.t += 600_000;
    await okAs(d, owner, "threads.members.remove", { threadId: left, personId: owner });
    await d.stop();
    d = await start(dir);
    await settle(d);
    assert.ok(peopleIn(locked).includes(owner), "the locked out owner is back");
    assert.equal((await raw(d, owner, "threads.get", { threadId: locked })).status, 200);
    assert.ok(!peopleIn(left).includes(owner), "who left stays out");
  } finally {
    await d.stop();
  }
});
