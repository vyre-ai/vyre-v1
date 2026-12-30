import test from "node:test";
import assert from "node:assert/strict";
import { createSigninRenew } from "./signin-renew.ts";
import type { HeldSignin } from "./signin-renew.ts";
import type { SeamFetch } from "./ports.ts";
import { withoutRenewingKey } from "./signin-shapes.ts";

// What reaches an agent's folder, and when a key counts as refused.

const NOW = Date.parse("2026-12-30T12:00:00Z");
const files = (value: string): Record<string, string> => JSON.parse(value) as Record<string, string>;

test("only the sign-in file itself is handed over, never a copy beside it", () => {
  const auth = JSON.stringify({ x: { key: "p", refresh_token: "rt-1" } });
  for (const main of [".grok/auth.json", ".codex/auth.json"]) {
    const dir = main.slice(0, main.indexOf("/"));
    const got = withoutRenewingKey(JSON.stringify({ [main]: auth, [`${main}.bak`]: auth, [`${dir}/history`]: "rt-1" }));
    assert.deepEqual(Object.keys(files(got)), [main]);
    assert.doesNotMatch(got, /rt-1/);
  }
});

test("a second provider's sign-in never rides along", () => {
  const auth = JSON.stringify({ refresh_token: "rt-1" });
  for (const first of [".codex/auth.json", ".claude/.credentials.json"]) {
    const got = withoutRenewingKey(JSON.stringify({ [first]: "{}", ".grok/auth.json": auth }));
    assert.deepEqual(Object.keys(files(got)), [first]);
  }
});

test("a Codex file in any layout, or one that does not parse, loses its renewing key", () => {
  for (const auth of [
    JSON.stringify({ refresh_token: "rt-9" }),
    JSON.stringify({ tokens: { access_token: "a", refreshToken: "rt-9" } }),
    JSON.stringify({ tokens: { access_token: "a" }, older: [{ refresh_token: "rt-9" }] }),
    JSON.stringify({ saved: JSON.stringify({ refreshToken: "rt-9" }) }),
    "not json rt-9",
  ]) assert.doesNotMatch(withoutRenewingKey(JSON.stringify({ ".codex/auth.json": auth })), /rt-9/, auth);
});

test("Codex keeps its field, empty, and an API key file keeps its API key", () => {
  const got = (auth: unknown): unknown => JSON.parse(files(withoutRenewingKey(JSON.stringify({ ".codex/auth.json": JSON.stringify(auth) })))[".codex/auth.json"]!);
  assert.deepEqual(got({ tokens: { access_token: "a", refresh_token: "rt" } }), { tokens: { access_token: "a", refresh_token: "" } });
  assert.deepEqual(got({ OPENAI_API_KEY: "sk-1" }), { OPENAI_API_KEY: "sk-1" });
});

/** A Codex sign-in whose pass has run out, and a service that answers as told. */
function world() {
  const exp = Buffer.from(JSON.stringify({ exp: NOW / 1000 - 60 })).toString("base64url");
  const value = JSON.stringify({ ".codex/auth.json": JSON.stringify({ tokens: { access_token: `h.${exp}.s`, refresh_token: "rt-1" } }) });
  const w = {
    answer: { status: 403, body: "<html>Blocked by your company</html>" },
    asked: 0,
    renew: createSigninRenew({
      now: () => NOW,
      fetch: async (): ReturnType<SeamFetch> => {
        w.asked++;
        return { status: w.answer.status, text: async () => w.answer.body, arrayBuffer: async () => new ArrayBuffer(0) };
      },
      save: async () => ({ saved: true, reason: "refreshed" }),
    }),
    hand: () => w.renew.hand("itm_1", async (): Promise<HeldSignin> => ({ value, signinNo: "no-1", owner: "usr_dana" })),
  };
  return w;
}

test("a network that blocks the renewal does not mark the key refused, and nobody is told to sign in again", async () => {
  const w = world();
  await assert.rejects(w.hand(), { code: "provider.unavailable" });
  w.answer = { status: 200, body: JSON.stringify({ access_token: "pass-2", refresh_token: "rt-2" }) };
  assert.match((await w.hand()).value, /pass-2/);
  assert.equal(w.asked, 2);
});

test("a 403 that says the key is no good is a refusal", async () => {
  const w = world();
  w.answer = { status: 403, body: JSON.stringify({ error: "invalid_grant" }) };
  await assert.rejects(w.hand(), { code: "engine.signin_missing" });
  await assert.rejects(w.hand(), { code: "engine.signin_missing" });
  assert.equal(w.asked, 1);
});

for (const status of [400, 401]) {
  test(`a web page marked ${status}, from a network in the way, does not mark the key refused`, async () => {
    const w = world();
    w.answer = { status, body: "<html>Blocked by your company</html>" };
    await assert.rejects(w.hand(), { code: "provider.unavailable" });
    w.answer = { status: 200, body: JSON.stringify({ access_token: "pass-2", refresh_token: "rt-2" }) };
    assert.match((await w.hand()).value, /pass-2/);
  });
}

test("a sign-in saved on a later try, or still not saved, is handed over without its renewing key", async () => {
  const exp = Buffer.from(JSON.stringify({ exp: 1 })).toString("base64url");
  for (const second of [true, false]) {
    let stored = JSON.stringify({ ".codex/auth.json": JSON.stringify({ tokens: { access_token: `h.${exp}.s`, refresh_token: "rt-1" } }) });
    let tries = 0;
    const renew = createSigninRenew({
      now: () => NOW,
      fetch: async () => ({ status: 200, text: async () => JSON.stringify({ access_token: "pass-2", refresh_token: "rt-2" }), arrayBuffer: async () => new ArrayBuffer(0) }),
      save: async (r) => {
        if (++tries === 1 || !second) return { saved: false, reason: "locked" };
        stored = JSON.stringify(r.files);
        return { saved: true, reason: "refreshed" };
      },
    });
    const hand = (): Promise<HeldSignin> => renew.hand("itm_1", async () => ({ value: stored, signinNo: "no-1", owner: "usr_dana" }));
    await hand();
    const got = (await hand()).value;
    assert.match(got, /pass-2/);
    assert.doesNotMatch(got, /rt-[12]/);
  }
});
