import test from "node:test";
import assert from "node:assert/strict";
import { createSigninRenew } from "./signin-renew.ts";
import type { HeldSignin } from "./signin-renew.ts";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const HOUR = 3_600_000;
const jwt = (exp: number): string => `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(exp / 1000) })).toString("base64url")}.sig`;
const signin = (access: string, refresh: string): string =>
  JSON.stringify({ ".codex/auth.json": JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: "id-1", access_token: access, refresh_token: refresh, account_id: "acct-1" }, last_refresh: "2026-12-01T00:00:00Z" }) });
const tokens = (value: string): Record<string, string> => JSON.parse(JSON.parse(value)[".codex/auth.json"]).tokens;

/** A Vault holding one sign-in, and a sign-in service that accepts each renewing key once. */
function world(o: { left?: number } = {}) {
  const w = {
    value: signin(jwt(NOW + (o.left ?? HOUR)), "rt-1"),
    asked: [] as string[],
    spent: new Set<string>(),
    saves: 0,
    saveFails: false,
    down: false,
    start() {
      return createSigninRenew({
        now: () => NOW,
        fetch: async (url, init) => {
          assert.equal(url, "https://auth.openai.com/oauth/token");
          const sent = JSON.parse(String(init?.body));
          assert.equal(sent.grant_type, "refresh_token");
          if (w.down) throw new Error("ECONNRESET");
          w.asked.push(sent.refresh_token);
          const used = w.spent.has(sent.refresh_token);
          w.spent.add(sent.refresh_token);
          const n = w.asked.length + 1;
          return {
            status: used ? 401 : 200,
            text: async () => (used ? "{}" : JSON.stringify({ access_token: jwt(NOW + 240 * HOUR), refresh_token: `rt-${n}` })),
            arrayBuffer: async () => new ArrayBuffer(0),
          };
        },
        save: async (r) => {
          if (w.saveFails) return { saved: false, reason: "engine.failed" };
          assert.equal(r.asker, "usr_dana");
          assert.equal(r.filled, w.value);
          w.saves++;
          w.value = JSON.stringify(r.files);
          return { saved: true, reason: "refreshed" };
        },
      });
    },
    read: async (): Promise<HeldSignin> => ({ value: w.value, signinNo: "no-1", owner: "usr_dana" }),
  };
  return w;
}

test("a pass with time left is handed over without the renewing key, and nobody is asked", async () => {
  const w = world({ left: 100 * HOUR });
  const got = await w.start().hand("itm_1", w.read);
  assert.equal(tokens(got.value)["refresh_token"], "");
  assert.equal(tokens(w.value)["refresh_token"], "rt-1");
  assert.deepEqual(w.asked, []);
});

test("a pass running out is renewed and saved before it is handed over, and a restart right after uses the saved one", async () => {
  const w = world();
  const got = await w.start().hand("itm_1", w.read);
  assert.deepEqual(w.asked, ["rt-1"]);
  assert.equal(w.saves, 1);
  assert.equal(tokens(w.value)["refresh_token"], "rt-2");
  assert.equal(tokens(got.value)["access_token"], tokens(w.value)["access_token"]);
  assert.equal(tokens(got.value)["refresh_token"], "");
  await w.start().hand("itm_1", w.read);
  assert.deepEqual(w.asked, ["rt-1"]);
});

test("replies that start together renew once: the old renewing key is never sent twice", async () => {
  const w = world();
  const renew = w.start();
  const got = await Promise.all([1, 2, 3].map(() => renew.hand("itm_1", w.read)));
  assert.deepEqual(w.asked, ["rt-1"]);
  assert.equal(new Set(got.map((g) => g.value)).size, 1);
});

test("a refused renewal hands over what there is and does not send that key again", async () => {
  const w = world();
  w.spent.add("rt-1"); // the server stopped after the service answered and before the save: the key is used up
  const renew = w.start();
  const before = w.value;
  await renew.hand("itm_1", w.read);
  await renew.hand("itm_1", w.read);
  assert.deepEqual(w.asked, ["rt-1"]);
  assert.equal(w.value, before);
});

test("a service that cannot be reached is asked again next time", async () => {
  const w = world();
  const renew = w.start();
  w.down = true;
  const got = await renew.hand("itm_1", w.read);
  assert.equal(tokens(got.value)["refresh_token"], "");
  w.down = false;
  await renew.hand("itm_1", w.read);
  assert.equal(tokens(w.value)["refresh_token"], "rt-2");
});

test("a renewal the Vault would not take is saved on the next reply, without renewing again", async () => {
  const w = world();
  const renew = w.start();
  w.saveFails = true;
  const first = await renew.hand("itm_1", w.read);
  assert.equal(tokens(w.value)["refresh_token"], "rt-1");
  const second = await renew.hand("itm_1", w.read);
  assert.equal(second.value, first.value);
  w.saveFails = false;
  await renew.hand("itm_1", w.read);
  assert.equal(tokens(w.value)["refresh_token"], "rt-2");
  assert.deepEqual(w.asked, ["rt-1"]);
});

test("a new sign-in replaces a renewal that was still waiting to be saved", async () => {
  const w = world();
  const renew = w.start();
  w.saveFails = true;
  await renew.hand("itm_1", w.read);
  w.value = signin(jwt(NOW + 100 * HOUR), "rt-new");
  w.saveFails = false;
  const got = await renew.hand("itm_1", w.read);
  assert.equal(tokens(got.value)["access_token"], tokens(w.value)["access_token"]);
  assert.equal(tokens(w.value)["refresh_token"], "rt-new");
});

test("a sign-in that is neither Codexs nor Groks is handed over as it is", async () => {
  const w = world();
  w.value = JSON.stringify({ ".claude/.credentials.json": JSON.stringify({ claudeAiOauth: { refreshToken: "claude-1" } }) });
  const got = await w.start().hand("itm_1", w.read);
  assert.equal(got.value, w.value);
  assert.deepEqual(w.asked, []);
});

test("a refused renewal keeps the sign-in as it was, and once the pass has run out it says to sign in again", async () => {
  for (const left of [HOUR, -HOUR]) {
    const w = world({ left });
    w.spent.add("rt-1"); // the service no longer takes this key
    const renew = w.start(), before = w.value;
    for (let i = 0; i < 2; i++) {
      if (left > 0) assert.equal(tokens((await renew.hand("itm_1", w.read)).value)["refresh_token"], "");
      else await assert.rejects(renew.hand("itm_1", w.read), { code: "engine.signin_missing", message: /Sign in again\.$/ });
    }
    assert.equal(w.value, before, "nothing was written over the sign-in");
    assert.equal(w.saves, 0);
    assert.deepEqual(w.asked, ["rt-1"], "asked once");
  }
});

test("an unreachable sign-in service never asks anyone to sign in again, and the next try renews", async () => {
  const w = world({ left: -HOUR });
  const renew = w.start(), before = w.value;
  w.down = true;
  await assert.rejects(renew.hand("itm_1", w.read), { code: "provider.unavailable" });
  assert.equal(w.value, before);
  w.down = false;
  await renew.hand("itm_1", w.read);
  assert.equal(tokens(w.value)["refresh_token"], "rt-2");
});
