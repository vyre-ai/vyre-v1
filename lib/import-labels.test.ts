import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeImportedText as clean } from "./import-text.ts";

const S = "Tulip9River";

test("a password in a table, a code block or beside a plain word is cut, and the words around it stay", () => {
  for (const [text, kept] of [
    [`| User | Password |\n|---|---|\n| admin | ${S} |`, "| User | Password |\n|---|---|\n| admin | [REDACTED] |"],
    ["| User | Password |\n| --- | --- |\n| admin | sunflower |", "| User | Password |\n| --- | --- |\n| admin | [REDACTED] |"],
    [`## Admin password\n\n\`\`\`\n${S}\n\`\`\``, "## Admin password\n\n```\n[REDACTED]\n```"],
    ["**Password:** sunflower", "**Password:** [REDACTED]"],
    ["the password is **sunflower**", "the password is **[REDACTED]**"],
    [`Password for staging: \`${S}\` (ask Dana)`, "Password for staging: `[REDACTED]` (ask Dana)"],
    [`Run STRIPE_KEY=${S} npm start`, "Run STRIPE_KEY=[REDACTED] npm start"],
    [`deploy --token ${S} --now`, "deploy --token [REDACTED] --now"],
    ["Secret: `sunflowerseed`", "Secret: `[REDACTED]`"],
    ["my password is my-secret-word", "my password is [REDACTED]"],
    [`Login: admin / ${S}`, "Login: admin / [REDACTED]"],
  ] as const) {
    assert.equal(clean(text), kept);
    assert.equal(clean(kept), kept, "a second time changes nothing");
  }
});

test("a password with a mark, a bracket or a quote in it is cut whole, also in code marks or bold", () => {
  for (const text of [
    "password for staging is `#`",
    "the pin for the door is **#**",
    "mot de passe: `#`",
    "password: #",
    "password is #",
    "password: `#`",
    "password: '#'",
    "secret: `#`",
    "Password (staging): #",
    "API key (live): #",
    "Passwords: #",
  ])
    for (const secret of [S, "tulip9", "tulip9|River", "Tulip'9River", "[Tulip9]"]) {
      if (secret === "[Tulip9]" && !/[`*]#/.test(text)) continue; // without marks this is how people write "fill this in"
      const out = clean(text.replace("#", () => secret));
      assert.doesNotMatch(out, /tulip|river/i, `${text} with ${secret}`);
      assert.equal(clean(out), out, "a second time changes nothing");
    }
  assert.doesNotMatch(clean("secret: `blue sunflower river`"), /blue|sunflower|river/);
});

test("instructions that talk about passwords, keys and tokens stay as they were written", () => {
  for (const said of [
    "The password is stored in the vault.",
    "**Password:** never write it in a file",
    "The API key is in 1Password, ask Dana.",
    "The token is refreshed every hour.",
    "Use the primary_key of the table and the sort-key column.",
    "Pass the token to the next step.",
    "Log in with password and a code from your phone.",
    "deploy --password-stdin",
    "deploy --token $DEPLOY_TOKEN --region eu",
    "deploy --api-key <your key>",
    "| Field | Type |\n|---|---|\n| password | string |\n| token | string |",
    "## Reset password\n\nSend the person a link.",
    "Fields:\n- password:\n- email",
    "All tests pass - see docs/testing.md",
    "Press the key twice. Login: open the app first.",
  ])
    assert.equal(clean(said), said);
});

test("long odd lines around a label do not hold the server up", () => {
  const long = (unit: string) => unit.repeat(Math.ceil(1_000_000 / unit.length));
  for (const unit of ["token:", "token “", "password - ", "| password ", "password\n", "| password |\n|-|\n", "a_key=", "--a-a-a-token ", "**password:** ", "login: a:", "token `", "|-", "- ", "token for a", "a://token "]) {
    const from = process.hrtime.bigint();
    clean(long(unit));
    const ms = Number(process.hrtime.bigint() - from) / 1e6;
    assert.ok(ms < 5000, `${JSON.stringify(unit)} took ${Math.round(ms)} ms`);
  }
});
