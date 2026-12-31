// What "Hide confidential info from AI" hides in words people write. It hides too much rather than too little, and still leaves plain talk about passwords readable.
import test from "node:test";
import assert from "node:assert/strict";
import { hideSaid } from "./hide-said.ts";

const P = "Blue-Harbor-42";

test("a password is hidden however it is written", () => {
  for (const line of [
    `my pw is ${P}`,
    `pwd is ${P}`,
    `the password for the CRM is ${P}`,
    `my password for the server is ${P}`,
    `the password is: ${P}`,
    `the password is still ${P}`,
    `the password's ${P}`,
    `here is the password ${P}`,
    `CRM password ${P}`,
    `${P} is the password`,
    `"password": "${P}",`,
    `DB_PASSWORD=${P}`,
    `password: ${P}`,
    `Maya: my pw is ${P}`,
    `รหัสผ่านคือ ${P}`,
    `รหัสผ่าน ${P}`,
    `пароль ${P}`,
    `мой пароль: ${P}`,
    `密码是${P}`,
    `密码 ${P}`,
    `the password is sunshine`,
    `here is the password sunshine`,
    `CRM password sunshine`,
    `sunshine is the password`,
    `пароль — солнышко`,
  ]) {
    const out = hideSaid(line);
    assert.doesNotMatch(out, /Harbor|sunshine|солнышко/, line);
    assert.match(out, /\[password hidden\]/, line);
  }
});

test("talk about passwords, and lines with no password, stay as written", () => {
  for (const line of ["the password is wrong", "I reset my password yesterday.", "Please change your password before Friday.", "The password is required", "Passwords are in the Vault", "Order 4471-B ships to bob@acme.com on 3 January", "your sign-in code is 481923"]) assert.equal(hideSaid(line), line);
});

test("hiding twice changes nothing", () => {
  const once = hideSaid(`the password is ${P}`);
  assert.equal(hideSaid(once), once);
});
