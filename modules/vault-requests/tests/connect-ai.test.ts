// A Claude account on the connect card, through the real handlers: the token goes to the Vault's own sign-in and nowhere else, only its person may enter it, and a refusal says which kind it was.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

process.env["VYRE_CONNECT_CARD"] = "1";
const TOKEN = "sk-ant-oat01-stubTOKENvalue0123456789abcdef"; // secret-scan: fake
const MINE = { id: "vfd_mine", name: "Mine", scope: "mine" as const };
const room = (over: Parameters<typeof world>[0] = {}) => world({ folders: [MINE], ...over });
const ask = (w: World, service = "Claude") =>
  handlers["vault.connect"]({ ...w.as("agt_dex", "agent", "usr_asker"), thread: "thr_1" } as never, { service, idempotencyKey: "k1" } as never);
const submit = (w: World, requestId: string, value = TOKEN, who = "usr_asker", extra = {}) =>
  handlers["vault.connect_card.submit"](w.as(who, "person") as never, { requestId, hosts: ["api.anthropic.com"], revision: "1", fields: [{ key: "setup_token", value }], ...extra } as never);
const sent = (w: World) => w.calls.filter((c) => JSON.stringify(c).includes("sk-ant-")).map((c) => c.cap);

test("an agent asks for Claude: the card has one box for the setup token and says where it goes", async () => {
  const w = room();
  const said = await ask(w, "Claude Code");
  assert.equal(said.status, "waiting_person");
  const { card } = await handlers["vault.connect_card.get"](w.as("usr_asker", "person") as never, { requestId: said.requestId! } as never);
  assert.deepEqual([card.state, card.mayFill, card.checksWith, card.keptIn, card.fields.map((f) => f.label)], ["ask", true, "api.anthropic.com", "Mine", ["Setup token"]]);
});

test("the right token signs the person in through the Vault's own sign-in, and the agent is told to go on", async () => {
  const w = room();
  const { requestId } = await ask(w);
  const got = await submit(w, requestId!, `${TOKEN.slice(0, 20)}\n${TOKEN.slice(20)}`);
  assert.deepEqual([got.result, got.card.state], ["connected", "connected"]);
  assert.deepEqual(sent(w), ["providers.subscription_complete"], "the token is handed to the sign-in only");
  for (const cap of ["vault.item.put", "connections.create", "connectors.check_key"]) assert.ok(!w.calls.some((c) => c.cap === cap), cap);
  assert.ok(!JSON.stringify([w.events, w.warnings, w.db.all("SELECT * FROM vault_requests_requests")]).includes("sk-ant-"), "in no event, log or row");
  assert.equal(w.events.filter((e) => e.name === "vault.request_fulfilled").length, 1);
  assert.equal((await ask(w)).status, "connected");
});

test("a refused token, a busy Claude and a locked Vault each say so and leave the card open", async () => {
  const cases = [["provider.auth_failed", "wrong"], ["provider.network", "offline"]] as const;
  for (const [answer, result] of cases) {
    const w = room({ claude: { answer } });
    const got = await submit(w, (await ask(w)).requestId!);
    assert.deepEqual([got.result, got.card.state], [result, result]);
  }
  const w = room({ claude: { answer: "auth.unauthenticated" } });
  const { requestId } = await ask(w);
  await assert.rejects(submit(w, requestId!), (e: { error: { code: string } }) => e.error.code === "auth.unauthenticated");
});

test("something that is no setup token is refused and sent nowhere", async () => {
  const w = room();
  const { requestId } = await ask(w);
  assert.equal((await submit(w, requestId!, "sk-ant-api03-stubKEYvalue0123456789")).result, "wrong"); // secret-scan: fake
  assert.equal((await submit(w, requestId!, "a-one-time-code")).result, "wrong");
  assert.ok(!w.calls.some((c) => c.cap.startsWith("providers.subscription_")));
});

test("nobody else may enter it: not an owner, an admin, or the agent, and not for another address", async () => {
  const w = room();
  const { requestId } = await ask(w);
  for (const who of ["usr_owner", "usr_admin", "usr_mira"]) await assert.rejects(submit(w, requestId!, TOKEN, who));
  await assert.rejects(handlers["vault.connect_card.submit"](w.as("agt_dex", "agent", "usr_asker") as never, { requestId, hosts: ["api.anthropic.com"], revision: "1", fields: [{ key: "setup_token", value: TOKEN }] } as never));
  await assert.rejects(submit(w, requestId!, TOKEN, "usr_asker", { hosts: ["evil.example"] }));
  assert.deepEqual(sent(w), []);
});
