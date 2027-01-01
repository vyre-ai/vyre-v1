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

test("a PIN, a door code and a pass for the wifi are hidden", () => {
  for (const line of [
    "PIN for the door is 4821",
    "Your PIN: 481923",
    "my pin is 4821",
    "PIN 4821",
    "the PIN code is still 4821.",
    "4821 is the PIN",
    "Maya: the door code is 4821#",
    "alarm code: 4821",
    `"pin": "4821",`,
    "the pass for the wifi is sunflower42",
    "Maya: the pass for the office printer is Blue-Harbor-42.",
    "wifi pass: sunflower",
    "the pass for the guest wifi is sunflower",
  ]) {
    const out = hideSaid(line);
    assert.doesNotMatch(out, /4821|481923|sunflower|Harbor/, line);
    assert.match(out, /\[password hidden\]/, line);
  }
});

test("talk about PINs and passes, and one-time codes, stay as written", () => {
  for (const line of ["I forgot my PIN.", "Pin the message for 3 January", "the PIN changed on 3 January", "your one-time PIN is 481923", "verification code: 481923", "the pass for the museum is on the desk", "the boarding pass is ready", "Order 4471 is pinned", "map pin: 13.7563"]) assert.equal(hideSaid(line), line);
});

test("a door code said as 'the code for the door', or written under its label, is hidden", () => {
  for (const line of [
    "The code for the door is 4821",
    "the code to the front gate is 4821#",
    "Maya: the code for our office alarm is 4821.",
    "The combination for the safe: 4821",
    "Door code:\n4821",
    "PIN:\n\n4821",
    "PIN\n4821",
    "Your door code is:\r\n**4821**\r\nSee you.",
    "> Gate code:\n> 4821",
    "The code for the door:\n4821",
  ]) {
    const out = hideSaid(line);
    assert.doesNotMatch(out, /\b4821\b/, JSON.stringify(line));
    assert.match(out, /\[password hidden\]/, JSON.stringify(line));
  }
});

test("order and invoice numbers, and one-time codes, stay readable beside a PIN or a door", () => {
  for (const line of [
    "The code for the door is on order 4471",
    "Door code:\nOrder 4471",
    "PIN:\nInvoice 20931 is attached",
    "Change your PIN\n4471 orders shipped",
    "The invoice for the door is 4821",
    "The code for the product is 4821",
    "Order number:\n4471",
    "Your one-time PIN:\n481923",
  ]) assert.equal(hideSaid(line), line, JSON.stringify(line));
});
