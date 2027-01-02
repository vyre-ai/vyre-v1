// A login in a letter: what is surely one, what only looks like one, and that no password is left once the letter is hidden from an agent.
import test from "node:test";
import assert from "node:assert/strict";
import { besideLogin, HIDDEN, hideLogins, loginsIn, passwordsIn } from "./letter-logins.ts";

const LETTER = `Hi, here are the two logins you asked for.

CRM: https://app.crm.example.test/login
Username: mia@firm.example.test
Password: Blue-Kite_71!

Website: portal.site.example.test
User name: mia.admin
Password: t7#Rain&Fog

Thanks, Mia`;

test("two logins in one letter keep their own site, user name and password", () => {
  const found = loginsIn(LETTER);
  assert.deepEqual(
    found.map((l) => [l.site, l.user, l.password, l.sure]),
    [
      ["app.crm.example.test", "mia@firm.example.test", "Blue-Kite_71!", true],
      ["portal.site.example.test", "mia.admin", "t7#Rain&Fog", true],
    ],
  );
});

test("hiding leaves no password and keeps the rest of the letter", () => {
  const out = hideLogins(LETTER);
  assert.ok(!out.includes("Blue-Kite") && !out.includes("Rain&Fog"));
  assert.equal(out.split(HIDDEN).length, 3);
  assert.ok(out.includes("mia.admin") && out.includes("Thanks, Mia"));
});

const unsure: [string, string][] = [
  ["no site", "Username: mia\nPassword: Blue-Kite_71!"],
  ["two sites in the same lines", "https://a.example.test or https://b.example.test\nUsername: mia\nPassword: Blue-Kite_71!"],
  ["a full stop that may belong to it", "https://a.example.test\nUsername: mia\nPassword: Blue-Kite_71."],
  ["more than one word", "https://a.example.test\nUsername: mia\nPassword: blue kite rain"],
  ["quotes that may belong to it", 'https://a.example.test\nUsername: mia\nPassword: "Blue-Kite_71"'],
  ["two user names", "https://a.example.test\nUsername: mia\nEmail: mia@b.example.test\nPassword: Blue-Kite_71!"],
  ["no user name", "https://a.example.test\nPassword: Blue-Kite_71!"],
  ["said in a sentence", "https://a.example.test\nUsername: mia\nThe password is Blue-Kite_71!"],
];
for (const [why, text] of unsure)
  test(`not sure, and still hidden: ${why}`, () => {
    const found = loginsIn(text);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.sure, false);
    assert.ok(!/kite/i.test(hideLogins(text)), hideLogins(text));
  });

test("a site far above the login is not taken for its site", () => {
  const text = "Join at https://meet.example.test\n\nSome news.\n\nUsername: mia\nPassword: Blue-Kite_71!";
  assert.deepEqual([loginsIn(text)[0]!.site, loginsIn(text)[0]!.sure], [null, false]);
});

const hidden: [string, string][] = [
  ["one line, as a list shows it", "Site: a.example.test Username: mia Password: Blue-Kite_71! Thanks"],
  ["cut off in the middle", "Username: mia Password: Blue-Ki"],
  ["on the next line", "Password:\n\nBlue-Kite_71!"],
  ["quoted in a reply", "> Password:\n> Blue-Kite_71!"],
  ["bold", "*Password:* Blue-Kite_71!"],
  ["a table row", "Password Blue-Kite_71!"],
  ["a word in brackets", "Password (temporary): Blue-Kite_71!"],
  ["user and password with a slash", "mia@firm.example.test / Blue-Kite_71!"],
  ["short names", "pw: Blue-Kite_71!"],
  ["German", "Passwort: Blue-Kite_71!"],
  ["Spanish", "Contraseña: Blue-Kite_71!"],
  ["inside an address", "https://mia:Blue-Kite_71!@a.example.test/x"],
];
for (const [how, text] of hidden)
  test(`hidden: ${how}`, () => {
    assert.ok(!/blue|kite/i.test(hideLogins(text)), hideLogins(text));
    assert.ok(passwordsIn(text).length > 0);
  });

test("ordinary letters stay whole", () => {
  for (const text of [
    "Your password is about to expire. Click below to set a new one.",
    "Please reset your password today.",
    "Password reset\nSomebody asked for a new password.",
    "Your code is 481920.",
    "Lunch at 12 / bring the papers",
  ])
    assert.equal(hideLogins(text), text);
});

test("hiding twice changes nothing more, and a long letter is read quickly", () => {
  const once = hideLogins(LETTER);
  assert.equal(hideLogins(once), once);
  assert.equal(loginsIn(once).filter((l) => l.sure).length, 0);
  for (const piece of ["password ", "password: ", "a.", "mia@a.test / ", "\n> ", "https://"]) {
    const t0 = performance.now();
    hideLogins(piece.repeat(20_000));
    loginsIn(piece.repeat(20_000));
    assert.ok(performance.now() - t0 < 4000, `${JSON.stringify(piece)} took too long`);
  }
});

const one = (site: string, user: string, password: string): string => `Site: ${site}\nUsername: ${user}\nPassword: ${password}`;
const A = one("a.example.com", "ann", "Blue-Kite_71");
test("a login under one line of heading is sure", () => {
  assert.equal(loginsIn(`The CRM\n${A}`)[0]!.sure, true);
});
const friendly = [
  "Here are your new login details.",
  "Sorry for the delay!",
  "Call me if anything is wrong.",
  "Let me know if it doesn't work.",
  "Your account is now active.",
  "Please change the password after your first login.",
  "The password must be changed after the first login, so please choose a new one.",
  "Do you have any more questions? Don't forget our call on 2026-12-29.",
  "If you have received this e-mail by mistake, please delete it.",
  "See https://help.example.com/start-2 or write to dana_2@example.com, case INV-20261.",
];
for (const words of friendly)
  test(`still sure beside: ${words}`, () => {
    assert.deepEqual(loginsIn(`Hi Olivia,\n\n${A}\n\n${words}\n\nBest,\nDana`).map((l) => l.sure), [true]);
    assert.deepEqual(loginsIn(`${words}\n\n${A}`).map((l) => l.sure), [true]);
  });
test("a word inside the password or the user name takes nothing back", () => {
  assert.deepEqual(loginsIn(one("a.example.com", "ann_lee-2024", "changed-Kite_71x")).map((l) => l.sure), [false], "a stand-in word is no password");
  assert.deepEqual(loginsIn(one("a.example.com", "ann_lee-2024", "Kite_71-changed")).map((l) => l.sure), [true]);
});
test("words right beside one login take back that one, and leave the other", () => {
  const two = `${A}\n\n${one("b.example.com", "bob", "Blue-Kite_72")}`;
  assert.deepEqual(loginsIn(two).map((l) => l.sure), [true, true]);
  assert.deepEqual(loginsIn(`${two}\n\nThis one no longer works.`).map((l) => l.sure), [true, false]);
  assert.deepEqual(loginsIn(`The old login:\n\n${two}`).map((l) => l.sure), [false, true]);
});
const notSure: [string, string][] = [
  ["the site under each login", "Username: ann\nPassword: Blue-Kite_71\nSite: a.example.com\nUsername: bob\nPassword: Blue-Kite_72\nSite: b.example.com"],
  ["the password before the user name", "Site: a.example.com\nPassword: Blue-Kite_71\nUsername: ann\n\nSite: b.example.com\nPassword: Blue-Kite_72\nUsername: bob"],
  ["an old and a new password", `${A}\n\n${one("a.example.com", "ann", "Blue-Kite_72")}`],
  ["an old one quoted below", `${A}\n\n> Site: a.example.com\n> Username: ann\n> Password: Blue-Kite_72`],
  ["another password said later", `${A}\n\nThe password is Blue-Kite_72`],
  ["a word where the password should be", one("a.example.com", "ann", "sent-separately")],
  ["a password that did not change", one("a.example.com", "ann", "unchanged")],
  ["a file for a site", one("guide.pdf", "ann", "Blue-Kite_71")],
  ["a password with another label", "Site: a.example.com\nUsername: ann\nWifi password: Blue-Kite_71"],
  ["a password that goes on in the next line", `${A}\n_tail`],
  ["the site of a signature", "Username: ann\nPassword: Blue-Kite_71\nDana, www.dana.example.com"],
  ["another site after an @", one("https://a.example.com@b.example.com/x", "ann", "Blue-Kite_71")],
  ["a heading that takes it back", `Do not use this one\n${A}`],
  ["changed further down", `${A}\n\nSorry, we changed it to Blue-Kite_72 this morning.`],
  ["changed, said above", `We changed it this morning, call me.\n\n${A}`],
  ["no longer works, over two lines", `${A}\n\nThat one no\nlonger works, call me for the new one.`],
  ["does not work", `${A}\n\nThis doesn’t work yet.`],
  ["is now another one", `${A}\n\nUpdate: the password for the CRM is now Blue-Kite_72`],
  ["do not use it", `${A}\n\nPlease do not use these before Monday.`],
  ["another one said without a label", `${A}\n\nUpdate: use Blue-Kite_72 from today on.`],
  ["actually another one", `${A}\n\nActually it's Blue-Kite_72.`],
  ["an account that was closed", `${A}\n\nThis account was closed last week.`],
  ["asked not to save it", `${A}\n\nPlease don't save this.`],
  ["a label the address does not say", "Newsletter: https://a.example.com\nUsername: ann\nPassword: Blue-Kite_71"],
];
for (const [why, text] of notSure)
  test(`none is sure: ${why}`, () => {
    assert.deepEqual(loginsIn(text).filter((l) => l.sure), []);
  });

test("what stands beside a login ends at the passwords around it", () => {
  const text = `${A}\n\n${one("b.example.com", "bob", "Blue-Kite_72")}\n\n${one("c.example.com", "cy", "Blue-Kite_73")}`;
  const beside = besideLogin(text, 2);
  assert.ok(beside.includes("b.example.com") && !beside.includes("a.example.com") && !beside.includes("Kite"), beside);
  assert.equal(besideLogin(text, 9), "");
});

// 2 Jan: "the new wifi password for the studio is ..." reached an agent that had not asked, in a search for who had written.
test("a password said with what it is for is hidden", () => {
  for (const text of [
    "Hi Maya, the new wifi password for the studio is Bluebird-Harbor-7291. The network is MapleStudio.",
    "the password for the studio wifi is Bluebird-Harbor-7291",
    "The password to the new router is Bluebird-Harbor-7291",
    "wifi password for the office: Bluebird-Harbor-7291",
    "The password for crm.example.test is now Bluebird-Harbor-7291.",
    "The wifi password is now Bluebird-Harbor-7291",
  ])
    assert.ok(!hideLogins(text).includes("Bluebird"), `${text} -> ${hideLogins(text)}`);
});

test("talk about a password for something stays as it is", () => {
  for (const text of [
    "The password for your account is about to expire.",
    "Your password for the portal is now required.",
    "Change the password for your account to continue.",
    "I forgot the password for the portal. It is a nuisance.",
    "The password to the file is attached.",
    "The password reset link is https://x.example.test/r",
  ])
    assert.equal(hideLogins(text), text);
});
