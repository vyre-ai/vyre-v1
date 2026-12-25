import { wantsFromInput } from "./hold-words.ts";
// What a held share of a Vault key says on its card: the key by its name and who gets it.
import test from "node:test";
import assert from "node:assert/strict";
import { holdShort } from "./hold-words.ts";

test("a held share of a Vault key names the key and who gets it, never a value", () => {
  const input = {
    resource: { type: "vault_item", id: "vit_1" },
    subject: { kind: "agent", id: "agt_1" },
    level: "use",
  };
  assert.equal(holdShort("vault.share", input, { key: "Crm key", recipient: "Dex" }), "share the key Crm key with Dex");
  assert.equal(holdShort("vault.share", input), "share a Vault key with an agent");
});

test("a held removal says who goes, what is deleted for good, and who gets the rest", () => {
  const plan = [
    { kind: "vault_mine", action: "delete" },
    { kind: "files", action: "reassign", to: "usr_n" },
  ];
  assert.equal(
    holdShort("members.remove", { personId: "usr_d", plan }, { leaver: "Dana", heirs: ["Noah"] }),
    "remove Dana from the Space, delete their own keys and give their things to Noah",
  );
  assert.equal(
    holdShort("members.remove", { personId: "usr_d", plan: [] }, { leaver: "Dana" }),
    "remove Dana from the Space and give their things to whoever approves",
  );
  assert.equal(
    holdShort("members.suspend", { personId: "usr_d" }, { leaver: "Dana" }),
    "suspend Dana, so they can not get in",
  );
});

test("the ask before an added app's connect card names the app, with hidden characters written out", () => {
  assert.equal(wantsFromInput("vault.connect", { service: "Crm app" }), "connect a key to Crm app");
  assert.equal(wantsFromInput("vault.connect", { service: "Crm\u202eppa" }), "connect a key to Crm[U+202E]ppa");
  assert.equal(wantsFromInput("vault.connect", {}), null);
});

test("a name that looks like an address never stands in for the real one in the headline", () => {
  const to = [
    { address: "eve@evil.test", name: "dana@fox.test" },
    { address: "pat@north.test", name: "Pat" },
  ];
  const said = holdShort("mail.send", { to, subject: "Fee", text: "90" });
  assert.match(said, /eve@evil\.test/);
  assert.match(said, /Pat/);
  assert.doesNotMatch(said, /dana@fox\.test/);
});

test("signing a device out says so when the devices it let in go too", () => {
  assert.match(
    holdShort("devices.revoke", { deviceId: "dev_1", andLetIn: true }),
    /sign a device out, and every device it let in/,
  );
  assert.doesNotMatch(holdShort("devices.revoke", { deviceId: "dev_1" }), /let in/);
});
