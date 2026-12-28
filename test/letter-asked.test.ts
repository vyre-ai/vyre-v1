// The words with which a person asks for the logins of a letter to be saved. A miss is safe: the agent asks first. A wrong hit is not.
import test from "node:test";
import assert from "node:assert/strict";
import { lettersAsked } from "../lib/letter-asked.ts";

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
