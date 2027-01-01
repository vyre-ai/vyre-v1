// The sign-in a chat can read is a stand-in: it works only through that turn's network edge, which puts the real part back on the way to the provider.
import test from "node:test";
import assert from "node:assert/strict";
import { createSecretEdge } from "../../../sandbox/src/egress-secrets.ts";
import { standInSignin } from "../signin-standin.ts";

const SIG = "s".repeat(60);
const jwt = `eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjF9.${SIG}`;
const codex = { ".codex/auth.json": JSON.stringify({ tokens: { id_token: jwt, access_token: jwt, refresh_token: "refresh-me-real", account_id: "a1" } }) };
const grok = { ".grok/auth.json": JSON.stringify({ "https://auth.x.ai::c": { key: jwt, user_id: "u1" } }) };

for (const [name, files, host, path] of [["codex", codex, "chatgpt.com", "/backend-api/codex/responses"], ["grok", grok, "cli-chat-proxy.grok.com", "/x"]] as const) {
  test(`${name}: the chat's file holds no real token, and only the provider gets it back`, () => {
    const out = standInSignin(JSON.stringify(files));
    assert.ok(!out.files.includes(SIG));
    assert.ok(!out.files.includes("refresh-me-real"));
    const edge = createSecretEdge();
    for (const h of out.held) edge.attach(h);
    const shown = `Bearer eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjF9.${out.held[0]!.placeholder}`;
    assert.ok(out.files.includes(shown.slice("Bearer ".length)));
    const sent = (h: string): string => String(edge.fill(h, { authorization: shown }, { method: "POST", path }).headers.authorization);
    assert.equal(sent(host), `Bearer ${jwt}`);
    assert.equal(sent("evil.example.com"), shown);
  });
}

test("codex: the real pass goes only to the addresses the CLI calls, not to the rest of the ChatGPT account", () => {
  const out = standInSignin(JSON.stringify(codex));
  const edge = createSecretEdge();
  for (const h of out.held) edge.attach(h);
  const shown = `Bearer eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjF9.${out.held[0]!.placeholder}`;
  const sent = (path: string): string => String(edge.fill("chatgpt.com", { authorization: shown }, { method: "GET", path }).headers.authorization);
  for (const path of ["/backend-api/codex/responses", "/backend-api/wham/usage", "/backend-api/ps"]) assert.equal(sent(path), `Bearer ${jwt}`, path);
  for (const path of ["/backend-api/conversations", "/backend-api/codexx", "/backend-api/me", "/"]) assert.equal(sent(path), shown, path);
});

test("a sign-in with no token where it is expected is refused, not written as it is", () => {
  assert.throws(() => standInSignin(JSON.stringify({ ".codex/auth.json": JSON.stringify({ secret: "abc" }) })), /not readable/);
});
