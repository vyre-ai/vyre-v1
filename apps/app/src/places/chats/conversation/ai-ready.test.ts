// The composer's warning before sending: from engine.account.resolve in dry mode, with the Space AI key offered to an owner or admin; an error never warns.
import test from "node:test";
import assert from "node:assert/strict";
import { ASK_NAME, aiHelp, aiReady, askForAi } from "./ai-ready.ts";

const asked: Array<{ cap: string; input: unknown }> = [];
const call =
  (resolve: unknown, mayManage = false) =>
  async (cap: string, input: unknown): Promise<unknown> => {
    asked.push({ cap, input });
    if (cap === "engine.account.resolve") {
      if (resolve instanceof Error) throw resolve;
      return resolve;
    }
    if (cap === "providers.space_key.get") return { set: false, models: [], mayManage };
    throw new Error(cap);
  };

test("no account that can pay: not ready; an admin is offered the Space AI key; a member is not", async () => {
  assert.deepEqual(await aiReady(call({ accountRef: null, allowed: false, why: "no_account" }), "thr_1", "agt_1"), {
    ready: false,
    admin: false,
  });
  assert.deepEqual(
    await aiReady(call({ accountRef: null, allowed: false, why: "no_account" }, true), "thr_1", "agt_1"),
    { ready: false, admin: true },
  );
  assert.deepEqual(
    asked[0],
    { cap: "engine.account.resolve", input: { threadId: "thr_1", agentId: "agt_1", dry: true } },
    "the dry check: the caller is the asker",
  );
});

test("an account can pay, or the check cannot answer: no line", async () => {
  assert.deepEqual(await aiReady(call({ accountRef: "#Mine", allowed: true }), "thr_1", "agt_1"), {
    ready: true,
    admin: false,
  });
  assert.deepEqual(await aiReady(call(new Error("offline")), "thr_1", "agt_1"), { ready: true, admin: false });
});

const person = (id: string, name: string, roles: string[]) => ({ id, kind: "person", name, status: "active", roles });
const space =
  (people: unknown[], requests: unknown[] = []) =>
  async (cap: string, input: unknown): Promise<unknown> => {
    asked.push({ cap, input });
    if (cap === "access.principals.list") return { principals: people };
    if (cap === "vault.requests.list") return { requests };
    if (cap === "vault.request") return { request: { id: "vrq_1" } };
    throw new Error(cap);
  };
const PEOPLE = [person("usr_me", "Lee Park", ["rol_member"]), person("usr_o", "Ilian Ibarra", ["rol_owner"])];

test("who can add one: the owner by name, else an admin, never the person asking; nobody else means no offer", async () => {
  assert.deepEqual(await aiHelp(space(PEOPLE), "usr_me"), {
    name: "Ilian Ibarra",
    role: "owner",
    asked: false,
  });
  assert.deepEqual(await aiHelp(space([person("usr_a", "Dana Reyes", ["rol_admin"])]), "usr_me"), {
    name: "Dana Reyes",
    role: "admin",
    asked: false,
  });
  assert.equal(await aiHelp(space([PEOPLE[0]]), "usr_me"), null);
  assert.equal(await aiHelp(async () => Promise.reject(new Error("offline")), "usr_me"), null);
});

test("a request of mine still waiting reads as asked; the ask is a Vault request to the admins with no value in it", async () => {
  assert.equal((await aiHelp(space(PEOPLE, [{ name: ASK_NAME, state: "waiting" }]), "usr_me"))?.asked, true);
  assert.equal((await aiHelp(space(PEOPLE, [{ name: "Notion_key", state: "waiting" }]), "usr_me"))?.asked, false);
  asked.length = 0;
  await askForAi(space(PEOPLE));
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.cap, "vault.request");
  const input = asked[0]!.input as Record<string, unknown>;
  assert.equal(input["name"], ASK_NAME);
  assert.deepEqual(input["fields"], ["api_key"]);
  assert.match(String(input["reason"]), /AI accounts/);
  assert.ok(typeof input["idempotencyKey"] === "string");
});
