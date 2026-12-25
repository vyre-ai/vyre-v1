// The everyday ways a password or key is written in an instructions file. Each must be cut, and ordinary sentences about passwords must stay as they are.
import test from "node:test";
import assert from "node:assert/strict";
import { cutSecrets } from "./import-text.ts";

const S = "Tulip9River";
const FORMS: Array<[string, string]> = [
  ["plain", `Password: ${S}`],
  ["bold label", `**Password:** ${S}`],
  ["bold label 2", `**Password**: ${S}`],
  ["code value", `Password: \`${S}\``],
  ["bold list", `- **Password:** \`${S}\``],
  ["code label", `\`password\`: ${S}`],
  ["table", `| Password | ${S} |`],
  ["dash", `Password - ${S}`],
  ["next line", `Password:\n${S}`],
  ["heading", `## Password\n${S}`],
  ["is colon", `The password is: ${S}`],
  ["is code", `the password is \`${S}\``],
  ["use", `Log in with password ${S}`],
  ["user/pass", `Login: admin / ${S}`],
  ["two words", `Password: blue ${S}`],
  ["api key space", `API key: ${S}`],
  ["api key bold", `**API key:** ${S}`],
  ["api key is", `The API key is ${S}`],
  ["token is", `the token is ${S}`],
  ["access token space", `Access token: ${S}`],
  ["client secret space", `Client secret: ${S}`],
  ["private key", `private_key: ${S}`],
  ["env line", `STRIPE_KEY=${S}`],
  ["env in list", `- STRIPE_KEY=${S}`],
  ["env in code", `Run \`STRIPE_KEY=${S} npm start\``],
  ["env inline", `Run STRIPE_KEY=${S} npm start`],
  ["env quote", `> STRIPE_KEY=${S}`],
  ["list password env", `- DB_PASSWORD=${S}`],
  ["lower env", `db_pass=${S}`],
  ["pass", `pass: ${S}`],
  ["pwd", `pwd: ${S}`],
  ["yaml key", `stripe_key: ${S}`],
  ["header", `X-Api-Key: ${S}`],
  ["flag", `deploy --password ${S}`],
  ["flag token", `deploy --token ${S}`],
  ["flag eq", `deploy --api-key=${S}`],
];
for (const [name, text] of FORMS)
  test(`cut: ${name}`, () => {
    const out = cutSecrets(text);
    assert.ok(!out.includes(S), `${text} -> ${out}`);
  });

for (const said of [
  "**Password:** never write it in a file",
  "The password is wrong",
  "## Password\nAsk Dana for it.",
  "| Password | Token |",
  "Log in with password and code",
  "The token is expired",
  "API key: see the Vault",
  "Run `NODE_ENV=test npm start`",
])
  test(`stays: ${JSON.stringify(said)}`, () => assert.equal(cutSecrets(said), said));
