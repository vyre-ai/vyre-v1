import test from "node:test";
import assert from "node:assert/strict";
import { nameKeys, pastedKeys } from "./pasted-keys.ts";

const GH = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const ANT = "sk-ant-" + "oat01-Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2";
const PEM = ["-----BEGIN PRIVATE", " KEY-----\nMIIEvQabcdefghij0123456789\n-----END PRIVATE", " KEY-----"].join("");

test("finds each key once, with what it is", () => {
  assert.deepEqual(pastedKeys(`use ${GH} and ${ANT}, then ${GH} again`), [
    { label: "Anthropic key", value: ANT },
    { label: "GitHub token", value: GH },
  ]);
  assert.deepEqual(pastedKeys(`my key:\n${PEM}\nthanks`), [{ label: "private key", value: PEM }]);
});
test("a token after Bearer is kept without that word", () => {
  assert.deepEqual(pastedKeys("curl -H Authorization: Bearer abcDEF123456ghiJKL7890mnop"), [{ label: "bearer token", value: "abcDEF123456ghiJKL7890mnop" }]);
});
test("examples, public keys, handles and prose are left alone", () => {
  for (const s of ["sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxx", "pk_" + "live_a1B2c3D4e5F6g7H8i9J0k1L2", "use #GitHub_token", "the password is easy to guess", "apiKey: settings.keys.main", "https://example.com/a/b?c=d"]) assert.deepEqual(pastedKeys(s), [], s);
});
test("every place a key stands in becomes its name, also when the name holds a dollar", () => {
  assert.equal(nameKeys(`a ${GH} b ${GH}`, [{ value: GH, name: "#Git$&Hub" }]), "a #Git$&Hub b #Git$&Hub");
});

const LONG = "sk-ant-oat01-" + "aB3dE5gH7jK9mN1pQ2rS4tU6vW8xY0z".repeat(3) + "AA"; // as long as a real one: 108
test("a Claude token the terminal broke over lines is one key, and none of it stays in the text", () => {
  assert.equal(LONG.length, 108);
  for (const at of [[80], [40, 80], [105], [30, 60, 90]]) {
    const parts = [0, ...at].map((from, i) => LONG.slice(from, at[i]));
    for (const gap of ["\n", "\r\n", "  \n  ", " "]) {
      const text = `here: ${parts.join(gap)}\nThanks for the help`;
      assert.deepEqual(pastedKeys(text), [{ label: "Anthropic key", value: LONG }], JSON.stringify([at, gap]));
      assert.equal(nameKeys(text, [{ value: LONG, name: "#T" }]), "here: #T\nThanks for the help");
    }
  }
});
test("words after a Claude token are not taken for the rest of it", () => {
  for (const [token, after] of [[LONG, "\nBearer2Go is next"], [ANT, "\nplease use it"], [ANT, " tomorrow-morning"], [ANT, "\n2026-12-28"]] as const)
    assert.deepEqual(pastedKeys(token + after).map((k) => k.value), [token], after);
});
