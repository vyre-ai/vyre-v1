// An agent that asks for the same invitation again: the chat never waits on a card nobody can answer. On a running Vyre; the model is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped, req } from "./support/model-space.ts";
import { LINK, ANN, holds, invited, answered, ended, ask, cardOf } from "./support/invite-ask.ts";
import type { Row, Model } from "./support/invite-ask.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

const again = async (d: Daemon, owner: Who, lead: string, model: Model, first: Row, second: Row, press: "approve" | "reject"): Promise<{ threadId: string; seen: Set<string> }> => {
  const threadId = await ask(d, owner, lead, model, first);
  const [card] = await cardOf(d, owner, model);
  await ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: press, ...(press === "reject" ? { note: "Not now." } : {}) });
  await ended(d, threadId);
  await pumped(d, "the agent to go on", async () => (model.script.length === 0 ? true : null));
  model.script.push({ tool: { name: "tool_search", args: { query: "invite somebody to vyre" } } }, { tool: { name: "members_invites_create", args: second } }, { text: "Done what I could." });
  await ok(d, owner.token, "chat.post", { threadId, body: "once more", mentions: [{ kind: "agent", id: lead }] });
  return { threadId, seen: new Set([card!.id]) };
};

test("somebody who has an open invitation already: the press closes the card, and the agent hears why", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    const { threadId, seen } = await again(d, owner, lead, model, ANN, ANN, "approve");
    const [card] = await pumped(d, "the second card", async () => {
      const h = (await holds(d, owner)).filter((x) => !seen.has(x.id));
      return h.length > 0 ? h : null;
    });
    const late = await req(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "approve", idempotencyKey: "late" });
    assert.match(JSON.stringify(late.data), /already has an open invite\. This question is closed\./);
    await ended(d, threadId);
    await pumped(d, "the agent to go on", async () => (model.script.length === 0 ? true : null));
    const told = model.requests.join("\n");
    assert.ok(/already has an open invite/.test(told), `the agent hears why; it was sent last: ${(model.requests.at(-1) ?? "nothing").slice(-3000)}`);
    assert.deepEqual(await holds(d, owner), []);
    assert.equal((await invited(d, owner)).length, 1);
  }),
);

for (const [press, says] of [["approve", /allowed this already/], ["reject", /answered already, and not with a yes/]] as const)
  test(`the same request sent again after the card was answered with ${press}: no waiting on a closed card`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner, lead, model) => {
      const same = { ...ANN, idempotencyKey: "same-key-1" };
      const { threadId } = await again(d, owner, lead, model, same, same, press);
      await pumped(d, "the agent to go on", async () => (model.script.length === 0 ? true : null));
      await ended(d, threadId);
      assert.match(answered(model.requests), says);
      assert.doesNotMatch(model.requests.join("\n"), LINK, "the link never reaches the agent");
      assert.deepEqual(await holds(d, owner), []);
      assert.equal((await invited(d, owner)).length, press === "approve" ? 1 : 0);
    }),
  );
