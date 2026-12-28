// Saving the logins of a letter: which ones, what the card says about them, and what comes back. No password is in the card, the answer or an error.
import test from "node:test";
import assert from "node:assert/strict";
import { letterLoginsSave, mayLetterLogins } from "../handlers/letter-logins.ts";
import { raise } from "../projections.ts";
import type { VaultReqCtx } from "../projections.ts";

const block = (site: string, user: string, password: string): string => `Site: ${site}\nUsername: ${user}\nPassword: ${password}`;
interface Put {
  name: string;
  allowedHosts: string[];
  fields: { key: string; value: string }[];
}
function world(text: string, o: { kind?: string; taken?: string[]; subject?: string } = {}) {
  const puts: Put[] = [];
  const ctx = {
    principal: { kind: o.kind ?? "person", id: o.kind === "agent" ? "agt_a" : "usr_a" },
    trace: { traceId: "a".repeat(32) },
    call: async (cap: string, input: unknown): Promise<unknown> => {
      if (cap === "mail.message.get") return { message: { subject: o.subject ?? "Your logins", from: { address: "dana@client.example.com" } }, text };
      if (cap === "vault.folders.list") return { folders: [{ id: "vfd_mine" }] };
      assert.equal(cap, "vault.item.put");
      const put = input as Put;
      if (o.taken?.includes(put.name)) raise("a".repeat(32), "validation.duplicate", "taken");
      puts.push(put);
      return { item: { id: `vit_${puts.length}`, handle: `#h${puts.length}`, fieldKeys: ["username", "password"] } };
    },
  } as unknown as VaultReqCtx;
  return { ctx, puts };
}
const saidNo = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(() => assert.fail("it went through"), (x: unknown) => x as { error: { message: string } });
  return e.error.message;
};
const TWO = `Hi\n\n${block("crm.harborfirm.io", "ann", "Maple-Tiger_41")}\n\n${block("portal.harborfirm.io", "bob", "Maple-Tiger_42")}`;

test("each plain login is saved for its own site, and the answer has no password", async () => {
  const w = world(TWO);
  const out = await letterLoginsSave(w.ctx, { messageId: "eml_1" });
  assert.deepEqual(w.puts.map((p) => [p.allowedHosts, p.fields.map((f) => f.value)]), [
    [["crm.harborfirm.io"], ["ann", "Maple-Tiger_41"]],
    [["portal.harborfirm.io"], ["bob", "Maple-Tiger_42"]],
  ]);
  assert.equal(out.saved.length, 2);
  assert.ok(!JSON.stringify(out).includes("Tiger"));
});

test("the card names every site and user name and whose letter it is, and no password", async () => {
  const { says } = await mayLetterLogins(world(TWO, { subject: "Logins \u202e Maple-Tiger_41" }).ctx, { messageId: "eml_1" });
  for (const part of ["these 2 logins", "crm.harborfirm.io (ann)", "portal.harborfirm.io (bob)", "dana@client.example.com", "Logins"]) assert.ok(says.includes(part), `${part}: ${says}`);
  assert.ok(!says.includes("Tiger") && !says.includes("\u202e"), says);
});

test("an agent is told that only its person can say yes", async () => {
  assert.match(await saidNo(mayLetterLogins(world(TWO, { kind: "agent" }).ctx, { messageId: "eml_1" })), /Only the person/);
  assert.match(await saidNo(letterLoginsSave(world(TWO, { kind: "agent" }).ctx, { messageId: "eml_1" })), /Only the person/);
});

test("a site the Vault can not take is unclear, and the others are still saved", async () => {
  const w = world(`${block("crm.harborfirm.io", "ann", "Maple-Tiger_41")}\n\n${block("co.uk", "ann", "Maple-Tiger_42")}\n\n${block("portal.harborfirm.io", "ann", "Maple-Tiger_43")}`);
  const out = await letterLoginsSave(w.ctx, { messageId: "eml_1" });
  assert.deepEqual(out.saved.map((s) => s.site), ["crm.harborfirm.io", "portal.harborfirm.io"]);
  assert.deepEqual(out.unclear.map((u) => u.n), [2]);
});

test("a login the Vault has one of already is not called saved", async () => {
  const out = await letterLoginsSave(world(TWO, { taken: ["crm.harborfirm.io ann"] }).ctx, { messageId: "eml_1" });
  assert.deepEqual([out.saved.map((s) => s.site), out.already], [["portal.harborfirm.io"], [{ site: "crm.harborfirm.io", user: "ann" }]]);
});

test("nothing plain in it: refused before anybody is asked, without a password in the words", async () => {
  const why = await saidNo(mayLetterLogins(world("Username: ann\nPassword: Maple-Tiger_41").ctx, { messageId: "eml_1" }));
  assert.match(why, /call again with login/);
  assert.ok(!why.includes("Tiger"));
});

const LOOSE = `See https://crm.harborfirm.io\nUsername: ann\nPassword: Maple-Tiger_41\n\n${block("portal.harborfirm.io", "bob", "Maple-Tiger_42")}\n\nMore at https://news.harborfirm.io`;
test("a login the agent worked out is saved with the site and user name beside it", async () => {
  const w = world(LOOSE);
  const input = { messageId: "eml_1", login: { n: 1, site: "crm.harborfirm.io", user: "ann" } };
  assert.match((await mayLetterLogins(w.ctx, input)).says, /this login in your own Vault: crm\.harborfirm\.io \(ann\)/);
  assert.equal((await letterLoginsSave(w.ctx, input)).saved.length, 1);
});
for (const [what, login] of [
  ["a site that is not in the letter", { n: 1, site: "bank.example.com", user: "ann" }],
  ["a site from elsewhere in the letter", { n: 1, site: "news.harborfirm.io", user: "ann" }],
  ["a user name that is not in the letter", { n: 1, site: "crm.harborfirm.io", user: "eve" }],
  ["a part of a user name", { n: 1, site: "crm.harborfirm.io", user: "an" }],
  ["the site and user name of another login", { n: 1, site: "portal.harborfirm.io", user: "bob" }],
  ["a login that is plain already", { n: 2, site: "crm.harborfirm.io", user: "ann" }],
  ["a number that is not there", { n: 9, site: "crm.harborfirm.io", user: "ann" }],
] as const)
  test(`refused before the card, and again at the saving: ${what}`, async () => {
    const w = world(LOOSE);
    await saidNo(mayLetterLogins(w.ctx, { messageId: "eml_1", login }));
    await saidNo(letterLoginsSave(w.ctx, { messageId: "eml_1", login }));
    assert.equal(w.puts.length, 0);
  });
