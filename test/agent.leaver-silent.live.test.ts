// A person leaves a project, and the job that takes their agent out fails the first time. A message written at that very moment must not wake the agent: on a real server, with a stand-in model.
// Before, the round went on after the failure, and the engine handed the message to an agent whose person was already gone.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, standIn, connect, clock } from "./memory-live-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";
import { consumers as chatConsumers } from "../modules/chat/impl.ts";

const STAYS = "usr_olivia",
  LEAVES = "usr_noah";

/** What the stand-in model was sent, in order. */
const sent: string[] = [];
type Session = { send(input: unknown): unknown };
const engine = (async (...a: unknown[]) => {
  const s = (await (standIn as unknown as (...a: unknown[]) => Promise<Session>)(...a)) as Session;
  const send = s.send.bind(s);
  s.send = (input) => {
    sent.push(JSON.stringify(input));
    return send(input);
  };
  return s;
}) as unknown as Parameters<typeof boot>[1];
const session = (h: Record<string, unknown>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : STAYS }, device: "mac" };
};
// the server takes the job as it is at its start, so it is wrapped before that
let onJob: ((tried: number) => Promise<void>) | undefined;
let tried = 0;
const job = chatConsumers["chat.own_agents_out"] as { run: (...a: never[]) => Promise<void> };
const run = job.run;
job.run = async (...a) => {
  await onJob?.(++tried);
  return run(...a);
};
const told = (word: string): boolean => sent.some((s) => s.includes(word));

test("a message written while a leaver's agent could not be taken out yet does not wake that agent", { timeout: 100_000 }, async () => {
  const d = await boot(seededDir(), engine, undefined, { session } as never);
  const ok = (who: string, cap: string, input: unknown) => okAs(d, who, cap, input);
  const answered = async (word: string): Promise<void> => {
    const end = performance.now() + 20_000;
    while (!told(word) && performance.now() < end) await d.hooks!.pump().then(() => new Promise((r) => setImmediate(r)));
    assert.ok(told(word), `the agent is asked about ${word}`);
  };
  /** A project of the one who stays, led by an agent of the one who leaves. */
  const room = async (name: string): Promise<{ projectId: string; main: string }> => {
    clock.t += 61_000;
    const agentId = (await ok(LEAVES, "agents.create", { name, role: "Help.", sharing: "me" })).agent.agentId;
    await ok(LEAVES, "access.share", { resource: { type: "agent", id: agentId }, subject: { kind: "person", id: STAYS }, level: "use" });
    const { projectId } = await ok(STAYS, "projects.create", { type: "project", title: `Project ${name}` });
    await ok(STAYS, "projects.members.set", { projectId, principal: LEAVES, role: "member" });
    const { project } = await ok(STAYS, "projects.get", { projectId });
    const main = (await ok(STAYS, "channels.get", { channelId: project.channelId })).channel.mainThreadId;
    await ok(STAYS, "threads.add_agent", { threadId: main, agentId, mode: "lead" });
    return { projectId, main };
  };
  try {
    await connect(d);
    const left = await room("Leaver"),
      other = await room("Other");
    await ok(STAYS, "chat.post", { threadId: left.main, body: "BEFORE-LEAVING" });
    await answered("BEFORE-LEAVING");

    onJob = async (n) => {
      if (n > 1) return;
      await ok(STAYS, "chat.post", { threadId: left.main, body: "AFTER-LEAVING" });
      throw new Error("busy for a moment");
    };
    await ok(STAYS, "projects.members.remove", { projectId: left.projectId, principal: LEAVES });
    await d.hooks!.pump();
    // written later in another chat: once that agent is asked, the message before it was dealt with
    await ok(STAYS, "chat.post", { threadId: other.main, body: "IN-ANOTHER-CHAT" });
    await answered("IN-ANOTHER-CHAT");
    assert.ok(tried >= 2, "the job failed once and was tried again");
    assert.equal(told("AFTER-LEAVING"), false, "the agent of the person who left was woken");
  } finally {
    await d.stop();
  }
});
