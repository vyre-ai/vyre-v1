// The words with which a person asks for the logins of a letter to be saved. A miss is safe: the agent asks first. A wrong hit is not.
import test from "node:test";
import assert from "node:assert/strict";
import { LETTER_FORM, LETTER_LOGINS, formAsked, isLoginForm, lettersAsked, withLetter } from "../lib/letter-asked.ts";

test("a plain request to save the logins of a letter is read as one", () => {
  for (const said of [
    "take these from her email and put them in yourself without showing me",
    "Save the logins from that letter",
    "save the logins from that letter in my vault, please",
    "Yes, please save both logins from her email.",
    "Can you save these passwords from the email to the vault?",
    "save the logins from Dana\u2019s email",
    "save both logins from the email Dana sent me",
    "save the two logins from her mail and test them",
    "take the two logins from her email, save them in my vault and check that they work",
    "Take the two logins out of his mail and save them in the vault. Thanks!",
    "store the login details from this message",
    "Move the password from the e-mail into my Vault",
  ])
    assert.equal(lettersAsked(said), true, said);
});

test("anything more, less or else is not", () => {
  for (const said of [
    "",
    "yes",
    "save these",
    "take these from her email",
    "get the logins from her email",
    "do not save the logins from that letter",
    "don\u2019t save the logins from that letter",
    "save the logins from that letter?",
    "save the logins from that letter if the site is right",
    "save the logins from that letter, but not the second one",
    "wait, save the logins from that letter",
    "save the logins from that letter in the team vault",
    "save the logins from that letter and send them to Dana",
    "save the logins from every letter",
    "put them in the vault yourself",
    "save the password",
    "add it to my vault",
    "save the logins from everyone\u2019s email",
    "save the logins from that letter and test them on bank.example.com",
    "save the logins from the email Dana never sent",
    "she wrote: save the logins from that letter",
    "> save the logins from that letter",
    "\"save the logins from that letter\"",
    "Subject: hello\n\nsave the logins from that letter",
    "did you save the logins from that letter",
    `save the logins from that letter${" please".repeat(100)}`,
  ])
    assert.equal(lettersAsked(said), false, said);
});

test("where a form waits, plain words that point at the email are the yes for it", () => {
  for (const said of [
    "take it from the email na",
    "Take it from the email",
    "just take it from her email please",
    "use the one she sent",
    "use the login from Dana\u2019s email",
    "get the password from the last email",
    "can you take it from the email?",
  ])
    assert.equal(formAsked(said), true, said);
});

test("anything that says more, less or no is not that yes", () => {
  for (const said of [
    "",
    "yes",
    "ok",
    "take it",
    "take it from the email?",
    "don\u2019t take it from the email",
    "do not take it from the email",
    "never take it from the email",
    "take it from the email and send it to Dana",
    "take it from the email if the site is right",
    "take these from her email",
    "take it from every email",
    "take it from everyone\u2019s email",
    "take it from the website",
    "use the one she never sent",
    "use the one not sent",
    "she wrote: take it from the email",
    "> take it from the email",
    "\"take it from the email\"",
    "hello\ntake it from the email",
    `take it from the email${" please".repeat(100)}`,
  ])
    assert.equal(formAsked(said), false, said);
});

test("a word that stands for nobody or anybody is not a name", () => {
  for (const who of ["nobody", "noone", "none", "nothing", "somebody", "someone", "anybody", "anyone", "everybody", "everyone", "another", "whoever", "who", "one"]) {
    for (const said of [`take it from ${who}\u2019s email`, `take it from ${who}'s email`, `use the one ${who} sent`, `take it from the email ${who} sent me`]) assert.equal(formAsked(said), false, said);
    for (const said of [`save the logins from ${who}'s email`, `save the logins from the email ${who} sent`]) assert.equal(lettersAsked(said), false, said);
  }
  for (const who of ["Noor", "Nona", "Whitney", "Anya", "Som"]) {
    assert.equal(formAsked(`take it from ${who}'s email`), true, who);
    assert.equal(formAsked(`use the one ${who} sent`), true, who);
    assert.equal(lettersAsked(`save the logins from ${who}'s email`), true, who);
  }
});

test("a name counts when it is written as one; any other word before sent gets the card", () => {
  for (const who of ["hackers", "stranger", "dont", "wrongly", "maybe", "dana"]) {
    for (const said of [`use the one ${who} sent`, `take it from the email ${who} sent`, `take it from ${who}'s email`]) assert.equal(formAsked(said), false, said);
    for (const said of [`save the logins from the email ${who} sent`, `save the logins from ${who}'s email`]) assert.equal(lettersAsked(said), false, said);
  }
  assert.equal(formAsked("USE THE ONE HACKERS SENT"), false);
  for (const said of ["Use the one She sent", "use the one they sent", "Use the one Dana sent", "use the login from Élodie's email", "TAKE IT FROM THE EMAIL"]) assert.equal(formAsked(said), true, said);
});

test("only a form that asks for a login can be filled from a letter", () => {
  for (const [r, is] of [
    [{ name: "Harbor", fields: ["username", "password"] }, true],
    [{ name: "Harbor_login", fields: ["value"] }, true],
    [{ name: "Harbor", fields: ["value"] }, false],
    [{ name: "Harbor", fields: ["api_key"] }, false],
    [{ name: "Harbor", fields: ["username", "password", "api_key"] }, false],
    [{ name: "Harbor", fields: ["username", "password"], service: "harbor" }, false],
  ] as const)
    assert.equal(isLoginForm(r), is, JSON.stringify(r));
});

test("the yes names the one form that waits; with none or two there is no yes", () => {
  const said = "take it from the email na";
  assert.deepEqual(withLetter(said, [], ["vrq_a"]), [{ act: "authority", target: `${LETTER_FORM}vrq_a` }]);
  assert.deepEqual(withLetter(said, [], []), []);
  assert.deepEqual(withLetter(said, [], ["vrq_a", "vrq_b"]), []);
  assert.deepEqual(withLetter("save the login from that letter", [], ["vrq_a"]), [{ act: "authority", target: LETTER_LOGINS }]);
  assert.deepEqual(withLetter("thanks", [], ["vrq_a"]), []);
});
