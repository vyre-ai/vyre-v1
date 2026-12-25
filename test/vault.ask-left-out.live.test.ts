// A missing key asked for in a chat one admin is not in, against a real server: the admin in the chat is asked, the other one hears nothing of it until they are let in, and a reason stays in the chat it was given in.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, hostLog, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { as, join } from "./support/people.ts";
import type { Caller } from "./support/people.ts";

const text = (x: unknown): string => JSON.stringify(x);

test("only the admins who may read the chat are asked, and each chat shows only its own reason", async () => {
  let said: unknown = null;
  const model = scriptedModel(async function* (input, run) {
    const [, number, reason] = /set up fathom (\S+): (.+)/.exec(input.trigger?.body ?? "") ?? [];
    if (number) {
      yield* run("tool_search", { query: "vault request key" });
      const asked = yield* run("vault_request", { name: "Fathom", fields: ["api_key"], reason, idempotencyKey: number });
      if (number.startsWith("plain")) said = [asked];
      else {
        yield* run("tool_search", { query: "list key requests" });
        said = [asked, yield* run("vault_requests_list", {})];
      }
    }
    yield { type: "text", text: "Done." };
  });
  const d = await boot(seededDir(), model, { vault: undefined });
  try {
    await connect(d);
    const agent = await makeAgent(d, "Ops");
    const owner = as(d, d.token);
    const ana = await join(d, owner, "Admin", "ana", "Ana");
    const mia = await join(d, owner, "Member", "mia", "Mia");
    const bo = await join(d, owner, "Member", "bo", "Bo");
    const [asAna, asMia] = [as(d, ana.token), as(d, mia.token)];
    const first = await startChat(d, agent, "k1");
    // with a second person in it: what is said in a chat of one person with an agent is not closed to the admins that person's agent asks
    await ok(d, "threads.members.add", { threadId: first, personId: bo.id, idempotencyKey: "k1-bo" });
    const second = await startChat(d, agent, "k2");
    await ok(d, "threads.members.add", { threadId: second, personId: mia.id, idempotencyKey: "k2-mia" });

    let n = 0;
    const cards = async (who: Caller, threadId: string): Promise<string> => {
      const r = await who("chat.messages.list", { threadId });
      assert.equal(r.status, 200, text(r.data));
      return text((r.data.messages as { blocks: { type: string }[] }[]).flatMap((m) => m.blocks.filter((b) => b.type === "vault_request")));
    };
    const ask = async (threadId: string, number: string, reason: string): Promise<string> => {
      said = null;
      await ok(d, "chat.post", { threadId, body: `set up fathom ${number}: ${reason}`, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `post-${++n}` });
      return waitFor(async () => {
        await d.hooks?.pump?.();
        return said === null ? null : text(said);
      }, 40_000, () => hostLog(d));
    };
    const row = () => {
      const rows = d.db!.all("SELECT * FROM vault_requests_requests") as { id: string; managers_json: string; task_ids_json: string }[];
      assert.equal(rows.length, 1);
      return { id: rows[0]!.id, managers: JSON.parse(rows[0]!.managers_json) as string[], tasks: JSON.parse(rows[0]!.task_ids_json) as string[] };
    };

    const told = await ask(first, "one", "To read the Otter meetings.");
    assert.equal(told.includes(ana.id), false, "the agent is not told who was left out");
    assert.match(await cards(owner, first), /Otter/);
    const asked = row();
    assert.equal(asked.managers.includes(ana.id), false);
    assert.equal((await owner("tasks.get", { taskId: asked.tasks[0]! })).status, 200, "it waits for the owner");
    // Ana is really signed in: her own lists answer, and hold nothing of it
    for (const [cap, input] of [["vault.requests.list", {}], ["tasks.list", { scope: "all" }], ["tasks.needs_you", {}]] as const) {
      const r = await asAna(cap, input);
      assert.equal(r.status, 200, `${cap} ${text(r.data)}`);
      assert.doesNotMatch(text(r.data), /Fathom|Otter/, cap);
    }
    for (const [cap, input] of [["chat.messages.list", { threadId: first }], ["tasks.get", { taskId: asked.tasks[0]! }], ["vault.requests.get", { requestId: asked.id }]] as const) {
      const r = await asAna(cap, input);
      assert.ok([403, 404].includes(r.status), `${cap} ${r.status}`);
    }

    // the same key in a chat with Mia, once with a new number and once with the first one again
    for (const number of ["two", "one"]) {
      assert.doesNotMatch(await ask(second, number, "For the weekly list."), /Otter/, `what the agent reads in the second chat, ${number}`);
      assert.match(await cards(asMia, second), /weekly list/);
      assert.doesNotMatch(await cards(asMia, second), /Otter/);
    }
    assert.match(text((await owner("vault.requests.get", { requestId: asked.id })).data), /Otter/, "who was asked first keeps the first reason");
    assert.equal(row().managers.includes(ana.id), false);

    // let in later, Ana is asked too, with the reason given then. In a chat where the agent did not look up its requests: that list counts as something it read, and may be closed to her
    const third = await startChat(d, agent, "k3");
    await ok(d, "threads.members.add", { threadId: third, personId: mia.id, idempotencyKey: "k3-mia" });
    await ask(third, "plain-1", "For the weekly list.");
    assert.equal(row().managers.includes(ana.id), false);
    await ok(d, "threads.members.add", { threadId: third, personId: ana.id, idempotencyKey: "k3-ana" });
    await ask(third, "plain-2", "The list is due today.");
    assert.equal(row().managers.includes(ana.id), true);
    const hers = [await asAna("vault.requests.get", { requestId: asked.id }), await asAna("tasks.get", { taskId: row().tasks.at(-1)! })];
    for (const r of hers) {
      assert.equal(r.status, 200, text(r.data));
      assert.match(text(r.data), /due today/);
      assert.doesNotMatch(text(r.data), /Otter/);
    }
  } finally {
    await stop(d);
  }
});
