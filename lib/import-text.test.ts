import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeImportedText as clean } from "./import-text.ts";

test("a password written as a sentence is cut before anything is kept", () => {
  for (const [said, secret] of [
    ["my password is Tulip-9-River, use it", "Tulip-9-River"],
    ["the password for the bank is sunflower", "sunflower"],
    ["mot de passe : Chateau77!", "Chateau77"],
    ["PIN: 4821 for the door", "4821"],
    ["postgres://admin:s3cretpw@db.example.com/shop", "s3cretpw"],
    ["redis://:p@ssw0rd@cache.local:6379", "ssw0rd"],
    ["Authorization: Bearer abcDEF1234567890xyz", "abcDEF1234567890xyz"],
    ["authorization: Basic dXNlcjpodW50ZXIy", "dXNlcjpodW50ZXIy"],
  ] as const)
    assert.ok(!clean(said).includes(secret), `${said} -> ${clean(said)}`);
});

test("ordinary talk about passwords stays readable", () => {
  for (const said of [
    "the password is wrong again",
    "The password for the bank is not in the vault.",
    "ssh://git@github.com/vyre/app.git",
    "pin the message and ping me",
  ])
    assert.equal(clean(said), said);
});

test("a long odd line does not hold the server up", () => {
  const long = (unit: string) => unit.repeat(Math.ceil(1_000_000 / unit.length));
  const query = "https://a.example/?" + Array.from({ length: 60_000 }, (_, i) => `token${i}=x`).join("&");
  for (const unit of ["</system>", query, "a.", "a://", "a://x:", ":", "<system>", "<system ", "eyJ-", "password for ", "token ", "<system x<", "curl -u ", "mysql -p", "set password ", "postgres://a:", "รหัสผ่านของ", "hooks.slack.com/services/"]) {
    const from = process.hrtime.bigint();
    clean(unit === ":" ? "a://" + long(unit) : long(unit));
    const ms = Number(process.hrtime.bigint() - from) / 1e6;
    assert.ok(ms < 5000, `${JSON.stringify(unit.slice(0, 30))} took ${Math.round(ms)} ms`);
  }
});

test("blocks and signed tokens are still cut", () => {
  assert.equal(clean("a <system>secret <system>x</system> b <Instructions x=1>y</instructions> c"), "a  b  c");
  assert.equal(clean("a <system>x</system> b <developer>never closed"), "a  b");
  for (const said of ["see eyJhbGci.eyJzdWIi.c2ln now", "x.eyJhbGci.eyJzdWIi.c2ln.", "t-eyJhbGci.eyJzdWIi.c2ln"])
    assert.ok(!clean(said).includes("c2ln"), clean(said));
});

test("keys and passwords that stand alone, in a command or in another language are cut", () => {
  const key = (head: string, n: number) => head + "a1B2c3D4".repeat(10).slice(0, n);
  for (const [said, secret] of [
    [`use ${key("sk_live_", 24)} now`, "a1B2c3D4"],
    [`hook ${key("whsec_", 32)}`, "a1B2c3D4"],
    [`it is ${key("glpat-", 20)}`, "a1B2c3D4"],
    [`it is ${key("npm_", 36)}`, "a1B2c3D4"],
    [`it is ${key("hf_", 34)}`, "a1B2c3D4"],
    [`it is SG.${key("", 22)}.${key("", 43)}`, "a1B2c3D4"],
    [`post to https://hooks.slack.com/services/T0001/B0002/${key("", 24)}`, "a1B2c3D4"],
    [`bot 123456789:AA${key("", 33)}`, "a1B2c3D4"],
    ["aws_secret_access_key = wJalrXUtnFEMIK7MDENGbPxRfiCY", "wJalrXUtnFEMI"],
    ["curl -s -u admin:Tulip9River https://a.example", "Tulip9River"],
    ["mysql -u root -pTulip9River shop", "Tulip9River"],
    ["sshpass -p Tulip9River ssh root@host", "Tulip9River"],
    [["-----BEGIN PGP PRIVATE", " KEY BLOCK-----\nlQOYBF\n-----END PGP PRIVATE", " KEY BLOCK-----"].join(""), "lQOYBF"],
    ["Authorization: ApiKey Tulip9River", "Tulip9River"],
    ['{"body":"{\\"password\\": \\"Tulip9River\\"}"}', "Tulip9River"],
    ["postgres://admin:Tu/lip#9@db.example.com/shop", "lip#9"],
    ["my password is now Tulip9River", "Tulip9River"],
    ["I changed the password to Tulip9River yesterday", "Tulip9River"],
    ["mein Passwort ist Tulip9River", "Tulip9River"],
    ["la contraseña es Tulip9River", "Tulip9River"],
    ["รหัสผ่านคือ Tulip9River", "Tulip9River"],
  ] as const)
    assert.ok(!clean(said).includes(secret), `${said} -> ${clean(said)}`);
  for (const said of [
    "the password is now required",
    "set the password to something long",
    "das Passwort ist falsch",
    "run mysql -u root -p shop",
    "curl -u admin https://a.example:8080/x",
    "open postgres://localhost:5432/shop",
  ])
    assert.equal(clean(said), said);
});

test("an instruction block is dropped whatever its opening tag holds", () => {
  assert.equal(clean("<system <system>x</system>"), "");
  assert.equal(clean('a <system note="<b>">hidden</system> b'), "a  b");
});

test("a key named the way people name them is cut: a mail key alone, an admin key, a cookie in a table, a setting set to it", () => {
  for (const said of [
    "use re_zzFAKE13_abcdefghij1234567890 for mail",
    "const mail = new Resend(\"re_zzFAKEabc_abcdefghij1234567890\")",
    "The admin key is zzFAKE0009abcdefgh.",
    "the deploy key is zzFAKE0009abcdefgh",
    "| LINKEDIN_COOKIE | zzFAKE0015abcdefgh |",
    "the session cookie is zzFAKE0015abcdefgh",
    "set CRON_SECRET to `zzFAKE0016abcdefgh`",
    "change the API key to zzFAKE0016abcdefgh and deploy",
  ])
    assert.ok(!clean(said).includes("zzFAKE"), `${said} -> ${clean(said)}`);
  for (const said of [
    "the admin key is missing",
    "the session cookie is set by the server",
    "set the token to something new",
    "add the secret to the vault",
    "see re_export_handlers_for_the_new_screen",
  ])
    assert.equal(clean(said), said);
});
