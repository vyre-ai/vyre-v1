// On a booted server: the general access check (access.check) and the chat itself give one answer to who may read a chat. Somebody never let in, or removed, gets a no from both.
import test from "node:test";
import assert from "node:assert/strict";
import { newAgent } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this
const PEOPLE = ["usr_mia", "usr_noah", "usr_sana", "usr_tess"];

test("the access check says yes to a chat exactly for the people who can read it", async () => {
  const w = await world();
  const d = w.d;
  try {
    const mira = await newAgent(d, "Mira");
    const check = async (principal: { kind: string; id: string }, resource: { type: string; id: string }, more = {}) =>
      (await ok(d, "access.check", { principal, action: { level: "use" }, resource, ...more })).decision as {
        effect: string;
        steps: Array<{ ok: boolean; text: string }>;
      };
    const may = async (who: string, threadId: string) =>
      (await check({ kind: "person", id: who }, { type: "thread", id: threadId })).effect === "allow";
    const reads = (who: string, threadId: string) =>
      okAs(d, who, "chat.messages.list", { threadId }).then(
        () => true,
        () => false,
      );
    const agree = async (threadId: string, what: string) => {
      for (const who of PEOPLE) {
        const opens = await reads(who, threadId);
        if (!opens) assert.equal(await may(who, threadId), false, `${what}: ${who} can not read it, so the check says no`);
        else assert.equal(await may(who, threadId), true, `${what}: ${who} reads it, so the check says yes`);
      }
    };

    const { thread } = await ok(d, "threads.start", { kind: "chat", agentIds: [mira.id], title: "Pay" });
    const pay = String(thread.threadId);
    await ok(d, "chat.post", { threadId: pay, body: "salary is 90" });
    assert.equal(await may("usr_mia", pay), false, "Mia never joined");
    await agree(pay, "never joined");

    await ok(d, "threads.members.add", { threadId: pay, personId: "usr_mia" });
    assert.equal(await may("usr_mia", pay), true, "Mia is in it");
    await agree(pay, "Mia joined");

    await ok(d, "threads.members.remove", { threadId: pay, personId: "usr_mia" });
    assert.equal(await may("usr_mia", pay), false, "Mia was removed");
    await agree(pay, "Mia removed");
    const no = await check({ kind: "person", id: "usr_mia" }, { type: "thread", id: pay });
    assert.equal(no.steps.at(-1)?.ok, false, "the last step says why");

    // the agent sits in the chat: it may work there on its own, and acting for Mia it sees no more than she does
    const agent = { kind: "agent", id: mira.id };
    const chat = { type: "thread", id: pay };
    assert.equal((await check(agent, chat, { actingFor: { kind: "person", id: "usr_mia" } })).effect, "deny");
    await ok(d, "threads.members.add", { threadId: pay, personId: "usr_mia" });
    assert.equal((await check(agent, chat, { actingFor: { kind: "person", id: "usr_mia" } })).effect, "allow", "with Mia in it, it does");
    await ok(d, "threads.members.remove", { threadId: pay, personId: "usr_mia" });

    const { projectId } = await ok(d, "projects.create", { type: "project", title: "New website" });
    await ok(d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
    const open = String((await ok(d, "threads.start", { kind: "chat", projectId, agentIds: [mira.id], title: "Form" })).thread.threadId);
    assert.equal(await may("usr_mia", open), true, "a thread open to the project is open to Mia");
    await agree(open, "open to the project");
    const some = String(
      (await ok(d, "threads.start", { kind: "chat", projectId, agentIds: [mira.id], title: "Pay", reach: "people" })).thread.threadId,
    );
    assert.equal(await may("usr_mia", some), false, "one for some people is not");
    await agree(some, "for some people");
  } finally {
    await w.stop();
  }
});
