// The turn's own AI key held for a person's approval reaches the turn as its own failure (engine.key_held, with the Gate task), not as a key that does not work: no request is sent, and nothing says "sign in again".
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createFillAuthorizer } from "../src/drivers/open/fill-authorizer.ts";
import { createApiDriver, DriverError } from "../src/drivers/api/driver.ts";
import { ACCOUNT_FAILURE_CODES } from "../src/accounts/fallback.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { DriverEvent } from "../src/turn-engine/types.ts";
import { FAILURE_WORDS } from "../../lib/words/failure.ts";

async function turnWith(authorize: () => Promise<Record<string, string>>): Promise<{ events: DriverEvent[]; sent: number }> {
  const f = fakeFetch(() => {
    throw new Error("nothing may be sent");
  });
  const clock = fakeClock();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#K" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now() }, spec(MODELS.anthropic));
  const events: DriverEvent[] = [];
  for await (const e of session.send(turnInput(MODELS.anthropic, [msg(1, "ana", "Hello")]))) events.push(e);
  return { events, sent: f.requests.length };
}

test("a key held for approval is the turn's own failure with its task, and a key that cannot be had is still a sign-in problem", async () => {
  const held = await turnWith(async () => {
    throw new DriverError("engine.key_held", "Waiting for approval.", "tsk_hold");
  });
  const err = held.events.find((e) => e.type === "error") as { code?: string; taskId?: string; message?: string } | undefined;
  assert.deepEqual([err?.code, err?.taskId, held.sent], ["engine.key_held", "tsk_hold", 0]);
  const gone = await turnWith(async () => {
    throw new DriverError("engine.account_unavailable", "The account's key is not in the Vault.");
  });
  assert.equal((gone.events.find((e) => e.type === "error") as { code?: string } | undefined)?.code, "provider.auth_failed");
});

test("the fill authorizer turns a held account key into engine.key_held with the task, and any other refusal stays as it was", async () => {
  const who = { agentId: "agt_a", asker: "usr_dana", where: "host" as const, traceId: "t" };
  const authorizer = (lookup: () => unknown) =>
    createFillAuthorizer({ source: { lookup: async () => lookup() } as never, reportMiss: () => {}, who });
  await assert.rejects(
    () => authorizer(() => ({ kind: "denied", reason: "needs_approval", taskId: "tsk_hold" }))({ ref: "#space_key.api_key" }, "anthropic"),
    (e: unknown) => e instanceof DriverError && e.code === "engine.key_held" && e.taskId === "tsk_hold",
  );
  await assert.rejects(
    () => authorizer(() => ({ kind: "denied", reason: "no_access" }))({ ref: "#space_key.api_key" }, "anthropic"),
    (e: unknown) => e instanceof DriverError && e.code === "permission.no_grant" && e.taskId === undefined,
  );
});

test("a held key is said as waiting for the person's OK, not as a sign-in that is gone", () => {
  assert.equal(FAILURE_WORDS["engine.key_held"]?.what, "Waiting for your OK to use the Space's AI key.");
  assert.notEqual(FAILURE_WORDS["engine.key_held"]?.what, FAILURE_WORDS["provider.auth_failed"]?.what);
});

test("a refusal of Vyre's own keeps its code and does not read as a bad key; a key that cannot be had at all still does", async () => {
  const locked = await turnWith(async () => {
    throw new DriverError("engine.vault_locked", "Your Vault key is not on this server.");
  });
  assert.equal((locked.events.find((e) => e.type === "error") as { code?: string } | undefined)?.code, "engine.vault_locked");
  const odd = await turnWith(async () => {
    throw new Error("socket closed");
  });
  assert.equal((odd.events.find((e) => e.type === "error") as { code?: string } | undefined)?.code, "provider.auth_failed");
});

const reset = (): Error => Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
const codeOfTurn = (events: DriverEvent[]): string | undefined => (events.find((e) => e.type === "error") as { code?: string } | undefined)?.code;

test("a key lookup that keeps failing for a moment's reason is tried again and does not read as a refused account", async () => {
  for (const failure of [new Error("the lookup took too long"), reset()]) {
    let asked = 0;
    const { events, sent } = await turnWith(async () => {
      asked += 1;
      throw failure;
    });
    const code = codeOfTurn(events);
    assert.deepEqual([code, asked, sent], ["engine.vault_unreadable", 3, 0], "the first try and two retries, nothing sent");
    assert.ok(!ACCOUNT_FAILURE_CODES.has(code as string), "nothing marks or leaves the account");
  }
});

test("a lookup that fails once goes on to the provider", async () => {
  let asked = 0;
  const { events, sent } = await turnWith(async () => {
    asked += 1;
    if (asked === 1) throw reset();
    return { "x-api-key": "k" };
  });
  assert.deepEqual([asked, sent], [3, 2], "one failed lookup and one failed request spend the same two retries");
  assert.equal(codeOfTurn(events), "provider.unavailable"); // the fake provider cannot be reached
});

test("the model list reads a failed lookup the same way, and a key that is gone is still a sign-in problem", async () => {
  const probe = async (failure: Error): Promise<string | undefined> => {
    const driver = createApiDriver(anthropic, {
      authorize: async () => {
        throw failure;
      },
      context: () => ctx(),
    });
    return (await driver.probe({ ref: "#K" })).error?.code;
  };
  assert.equal(await probe(reset()), "engine.vault_unreadable");
  assert.equal(await probe(new DriverError("engine.vault_locked", "Locked.")), "engine.vault_locked");
  assert.equal(await probe(new DriverError("engine.account_unavailable", "The account's key is not in the Vault.")), "provider.auth_failed");
});
