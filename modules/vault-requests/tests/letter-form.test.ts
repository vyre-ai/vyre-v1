// A login from a letter fills the form that waits for it: only that person's, only in that chat, only when it is plain which login it is.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { letterLoginsSave, mayLetterLogins } from "../handlers/letter-logins.ts";
import { FOLDER, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";
import { raise } from "../projections.ts";
import type { VaultReqCtx } from "../projections.ts";

const block = (site: string, user: string): string => `Site: ${site}\nUsername: ${user}\nPassword: Maple-Tiger_41`;
const ONE = block("crm.harborfirm.io", "ann");
const TWO = `${ONE}\n\n${block("portal.harborfirm.io", "bob")}`;

const space = (): World => world({ managers: { [FOLDER]: ["usr_mira"] }, folders: [{ id: "vfd_mine", name: "Mine", scope: "mine", owner: "usr_dana" }] });
async function form(w: World, thread = "thr_1", over: object = {}): Promise<string> {
  const { request } = await handlers["vault.request"]({ ...w.as("agt_helper", "agent", "usr_dana"), thread } as never, { name: "Harbor", fields: ["username", "password"], reason: "To sign in", idempotencyKey: `k${thread}`, ...over } as never);
  return request.id;
}
/** The person, in a chat, with this letter in their mail. */
function me(w: World, text: string, o: { who?: string; thread?: string; taken?: boolean } = {}): VaultReqCtx {
  const ctx = w.as(o.who ?? "usr_dana");
  return {
    ...ctx,
    thread: o.thread ?? "thr_1",
    call: async (cap, input) => {
      if (cap === "mail.message.get") return { message: { id: "eml_1", subject: "Your login", from: { address: "dana@client.example.com" } }, text };
      if (cap === "vault.item.put" && o.taken) raise("a".repeat(32), "validation.duplicate", "taken");
      const out = await ctx.call(cap, input);
      if (cap !== "vault.item.put") return out;
      const { item } = out as { item: object };
      return { item: { handle: "#h1", ...item } };
    },
  };
}
const stateOf = async (w: World, requestId: string): Promise<string> => (await handlers["vault.requests.get"](w.as("agt_helper", "agent", "usr_dana") as never, { requestId } as never)).request.state;
const saidNo = async (p: Promise<unknown>): Promise<string> =>
  (await p.then(() => assert.fail("it went through"), (x: unknown) => x as { error: { message: string } })).error.message;
const fill = (id: string) => ({ messageId: "eml_1", form: id });

test("the login is saved, the form closes, and nobody is told to carry on twice", async () => {
  const w = space();
  const id = await form(w);
  assert.match((await mayLetterLogins(me(w, ONE), fill(id))).says, /crm\.harborfirm\.io \(ann\).*closes the form "Harbor"/);
  const out = await letterLoginsSave(me(w, ONE), fill(id));
  assert.equal(out.saved.length, 1);
  assert.equal((out as { closedForm?: boolean }).closedForm, true);
  assert.equal(await stateOf(w, id), "fulfilled");
  const told = w.events.filter((e) => e.name === "vault.request_fulfilled");
  assert.equal(told.length, 1);
  assert.equal((told[0]!.payload as { threadId?: string }).threadId, undefined, "the agent is in its turn, so no second one starts");
  assert.ok(!JSON.stringify([out, w.events]).includes("Tiger"));
});

test("a letter with two logins is no answer to a form", async () => {
  const w = space();
  const id = await form(w);
  assert.match(await saidNo(mayLetterLogins(me(w, TWO), fill(id))), /more than one login/);
  assert.match(await saidNo(letterLoginsSave(me(w, TWO), fill(id))), /more than one login/);
  assert.equal(w.called("vault.item.put").length, 0);
  assert.equal(await stateOf(w, id), "waiting");
});

test("a letter with one plain login and one that is not plain is no answer to a form", async () => {
  const w = space();
  const id = await form(w);
  const text = `${ONE}\n\n${block("co.uk", "bob")}`;
  assert.match(await saidNo(mayLetterLogins(me(w, text), fill(id))), /more than one login/);
  assert.match(await saidNo(letterLoginsSave(me(w, text), fill(id))), /more than one login/);
  assert.equal(w.called("vault.item.put").length, 0);
  assert.equal(await stateOf(w, id), "waiting");
});

test("a login the Vault has already leaves the form open", async () => {
  const w = space();
  const id = await form(w);
  const out = await letterLoginsSave(me(w, ONE, { taken: true }), fill(id));
  assert.equal(out.already.length, 1);
  assert.equal(await stateOf(w, id), "waiting");
});

test("a call that names no form is told which one waits", async () => {
  const w = space();
  const id = await form(w);
  assert.ok((await saidNo(mayLetterLogins(me(w, ONE), { messageId: "eml_1" }))).includes(id));
});

for (const [what, asked, by] of [
  ["a form in another chat", {}, { thread: "thr_2" }],
  ["somebody else's form", {}, { who: "usr_noah" }],
  ["a form for an API key", { fields: ["api_key"] }, {}],
] as const)
  test(`not filled: ${what}`, async () => {
    const w = space();
    const id = await form(w, "thr_1", asked);
    assert.match(await saidNo(mayLetterLogins(me(w, ONE, by), fill(id))), /No form with that id/);
    assert.match(await saidNo(letterLoginsSave(me(w, ONE, by), fill(id))), /No form with that id/);
    assert.equal(w.called("vault.item.put").length, 0);
    assert.equal(await stateOf(w, id), "waiting");
  });

test("a mail of a connected account is read there, with the account it was read with", async () => {
  const seen: unknown[] = [];
  const base = me(space(), ONE);
  const ctx = { ...base, call: async (cap: string, input: unknown) => (cap === "google.gmail.get_message" ? (seen.push(input), { message: { id: "18c", payload: { mimeType: "text/plain", headers: [], body: { data: Buffer.from(ONE).toString("base64url") } } } }) : base.call(cap, input)) };
  assert.match((await mayLetterLogins(ctx, { messageId: "18c", app: "google", connectionId: "con_a", as: "ann@x.test" })).says, /crm\.harborfirm\.io/);
  assert.deepEqual(seen, [{ messageId: "18c", connectionId: "con_a", as: "ann@x.test" }]);
  assert.match(await saidNo(mayLetterLogins(ctx, { messageId: "18c" })), /connected account/);
  assert.match(await saidNo(mayLetterLogins(ctx, { messageId: "18c", app: "google" })), /connected account/);
});

test("the server, reading as the person, names the chat: only their own login form there", async () => {
  const w = space();
  const id = await form(w);
  await form(w, "thr_2");
  const here = async (who: string, threadId: string) =>
    (await handlers["vault.requests.list"](w.as(who) as never, { state: "waiting", threadId } as never)).requests.filter((r: { loginHere?: boolean }) => r.loginHere).map((r: { id: string }) => r.id);
  assert.deepEqual(await here("usr_dana", "thr_1"), [id]);
  assert.deepEqual(await here("usr_dana", "thr_9"), []);
  assert.deepEqual(await here("usr_noah", "thr_1"), []);
});

test("a login that cannot be kept: the refusal says why, and that the person must hear it", async () => {
  const w = space();
  const http = "Site: http://10.0.0.7/admin\nUsername: ann\nPassword: Maple-Tiger_41";
  const no = await saidNo(mayLetterLogins(me(w, http), { messageId: "eml_1", login: { n: 1, site: "10.0.0.7", user: "ann" } }));
  assert.match(no, /number address/);
  assert.match(no, /tell the person in one line/);
  assert.match(await saidNo(mayLetterLogins(me(w, "Hello"), { messageId: "eml_1" })), /No login was found.*tell the person/);
  assert.equal(w.called("vault.item.put").length, 0);
});
