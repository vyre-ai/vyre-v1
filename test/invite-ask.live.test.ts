// "Invite ann@example.com" in a normal chat, on a running Vyre: one card asks the person the agent works for, and nobody is invited before the press. The model is a stand-in, everything else is real.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped, me } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";
import { LINK, ANN, rowsOf, holds, invited, answered, ended, ask, cardOf } from "./support/invite-ask.ts";
import type { Row } from "./support/invite-ask.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

/** Somebody in the Space with an agent they may use. */
const withDesk = async (d: Daemon, owner: Who, role: string, key: string, name: string): Promise<{ who: Who; agent: string }> => {
  const who = await me(d, `${role} ${key}`, (await join(d, as(d, owner.token), role, key, name)).token);
  const agent = (await ok(d, owner.token, "agents.create", { name: "Front desk", role: "Helps." })).agent.agentId;
  await ok(d, owner.token, "access.share", { resource: { type: "agent", id: agent }, subject: { kind: "person", id: who.id }, level: "use" });
  return { who, agent };
};

for (const mode of ["ask", "auto"])
  test(`a chat set to ${mode}: one card names the address and the role, and the press invites them as the person`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner, lead, model) => {
      const threadId = await ask(d, owner, lead, model, ANN, mode);
      const [card, ...more] = await cardOf(d, owner, model);
      assert.equal(more.length, 0, "one card");
      const { task } = (await ok(d, owner.token, "tasks.get", { taskId: card!.taskId })) as unknown as { task: { title: string; blocks: { data: Row }[] } };
      assert.match(task.title, /wants to invite ann@example\.com to the Space as a Member$/);
      assert.equal(task.blocks[0]!.data["wants"], "invite ann@example.com to the Space as a Member");
      assert.deepEqual(await invited(d, owner), [], "nobody is invited before the press");
      const pressed = (await ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "approve" })) as unknown as { result: { sent: { link: string } } };
      await ended(d, threadId);
      assert.match(pressed.result.sent.link, LINK, "the person who pressed gets the link");
      await pumped(d, "the agent to go on", async () => (model.script.length === 0 ? true : null));
      const told = model.requests.find((r) => r.includes("members_invites_create was approved")) ?? "nothing";
      assert.doesNotMatch(model.requests.join("\n"), LINK, "the link never reaches the agent");
      assert.match(told, /ann@example\.com/, "the agent hears who is invited");
      assert.match(told, /only the person who allowed this/i, "and where the link is");
      const kept = rowsOf(d, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r["name"])).filter((n) => /^(chat|threads|engine|gate|tasks)_/.test(n) && LINK.test(JSON.stringify(rowsOf(d, `SELECT * FROM "${n}"`))));
      assert.deepEqual(kept, [], "and is kept nowhere in the chat, the turn or the card");
      assert.deepEqual((await invited(d, owner)).map((i) => [i["email"], i["role"], i["createdBy"]]), [[ANN.email, "rol_member", owner.id]]);
    }),
  );

test("a card that is dismissed invites nobody", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    const threadId = await ask(d, owner, lead, model);
    const [card] = await cardOf(d, owner, model);
    await ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "reject", note: "Not now." });
    await ended(d, threadId);
    assert.deepEqual(await holds(d, owner), []);
    assert.deepEqual(await invited(d, owner), []);
  }),
);

test("a member who may not invite gets no card, and neither does the owner", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, _lead, model) => {
    const { who, agent } = await withDesk(d, owner, "Member", "mia", "Mia");
    const threadId = await ask(d, who, agent, model);
    await ended(d, threadId);
    assert.equal(model.script.length, 0, "the agent did try");
    assert.match(answered(model.requests), /permission\./);
    assert.deepEqual([...(await holds(d, owner)), ...(await holds(d, who))], []);
    assert.deepEqual(await invited(d, owner), []);
  }),
);

test("where a rule wants the owner to say who comes in, an admin is not asked in the owner place", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, _lead, model) => {
    const { who, agent } = await withDesk(d, owner, "Admin", "ana", "Ana");
    await ok(d, owner.token, "gate.rules.set", { act: "admit", scope: "space", mode: "hold", approvers: "owner" });
    const threadId = await ask(d, who, agent, model);
    await ended(d, threadId);
    assert.match(answered(model.requests), /The owner approves this here/);
    assert.deepEqual([...(await holds(d, owner)), ...(await holds(d, who))], []);
    assert.deepEqual(await invited(d, owner), []);
  }),
);

test("an invitation as Admin, into a group, for no address or for longer than a week is not asked, and the agent hears what it can ask for", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    for (const args of [{ ...ANN, role: "rol_admin" }, { ...ANN, groups: ["grp_everyone"] }, { role: "rol_member" }, { ...ANN, expiresInDays: 90 }]) {
      const threadId = await ask(d, owner, lead, model, args);
      await ended(d, threadId);
      assert.match(answered(model.requests), /as a Member or a Guest/, JSON.stringify(args));
      assert.deepEqual(await holds(d, owner), []);
    }
    assert.deepEqual(await invited(d, owner), []);
  }),
);
