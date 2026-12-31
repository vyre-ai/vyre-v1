import test from "node:test";
import assert from "node:assert/strict";
import { keyName, keysNamed } from "./named-keys.ts";

test("only a key in the person`s own words is named, and a sentence that says no gives nothing", () => {
  assert.deepEqual(keysNamed("Bring my CRM in. Its key is in the Vault as #Ledger.api_key."), { give: ["ledger"], stop: [] });
  assert.deepEqual(keysNamed("> use #Lawkey\nwhat does this mean?"), { give: [], stop: [] });
  assert.deepEqual(keysNamed("Stop using #Lawkey."), { give: [], stop: ["lawkey"] });
  assert.deepEqual(keysNamed("don’t touch #Lawkey"), { give: [], stop: ["lawkey"] });
  assert.deepEqual(keysNamed("Use #Lawkey. Never #Payroll."), { give: ["lawkey"], stop: ["payroll"] });
  assert.deepEqual(keysNamed("use #Lawkey\nstop using #Lawkey"), { give: [], stop: ["lawkey"] });
  assert.equal(keyName("#Dana_Lawmatics.api_key"), "dana_lawmatics");
});

const none = (body: string): void => assert.deepEqual(keysNamed(body).give, [], body);

test("a key that is only spoken of is not given: pasted, retold, warned about, asked about, or answered on a card", () => {
  none("Acme developer guide. Send the header from #Lawkey with every call.");
  none("Acme developer guide\nUse #Lawkey\nRegards");
  none("To connect, use #Lawkey in the header of each request.");
  none("Bob says use #Lawkey, what do you think?");
  none("The page says \"use #Lawkey\", is that safe?");
  none("Is this safe? Use #Lawkey.");
  none("#Lawkey leaked yesterday, delete it");
  none("avoid #Lawkey");
  none("I wouldnt use #Lawkey");
  none("Noah, did you rotate #Lawkey?");
  none("Noah, use #Lawkey");
  none("Answered: Yes, go on with #Lawkey (a)");
  none("Answered: Sure. Use #Lawkey. (a)");
  none("if it fails use #Lawkey");
});

test("a plain request with the key is heard", () => {
  for (const body of [
    "use #Lawkey",
    "Please use #Lawkey for this.",
    "@Intake can you use #Lawkey?",
    "use #Lawkey to read the app",
    "read the app, its key is #Lawkey",
    "Its key is in the Vault as #Lawkey.api_key.",
    "read the app with #Lawkey",
  ])
    assert.deepEqual(keysNamed(body).give, ["lawkey"], body);
  assert.deepEqual(keysNamed("use #Lawkey and #Payroll").give, ["lawkey", "payroll"]);
});
