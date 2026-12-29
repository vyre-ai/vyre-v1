import test from "node:test";
import assert from "node:assert/strict";
import { createSigninRenew } from "./signin-renew.ts";
import type { HeldSignin } from "./signin-renew.ts";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const HOUR = 3_600_000;
const MINUTE = 60_000;
const SCOPE = "https://auth.x.ai::b1a00492-073a-47ea-816f-4c329264a828";
const at = (ms: number): string => new Date(ms).toISOString();

interface Opts {
  left?: number;
  life?: number;
  scope?: string;
  extra?: Record<string, unknown>;
}

/** What `grok login` leaves: auth.json by scope, beside files that are not the sign-in. */
function signin(o: Opts = {}): string {
  const left = o.left ?? HOUR, life = o.life ?? 30 * 24 * HOUR;
  const entry = { key: "pass-1", auth_mode: "oidc", create_time: at(NOW + left - life), user_id: "u-1", email: "a@example.test", refresh_token: "rt-1", expires_at: at(NOW + left), oidc_issuer: "https://elsewhere.example", oidc_client_id: "other-client", ...o.extra };
  return JSON.stringify({ ".grok/auth.json": JSON.stringify({ [o.scope ?? SCOPE]: entry }), ".grok/auth.json.lock": "", ".grok/agent_id": "agent-1" });
}
const entryOf = (value: string, scope = SCOPE): Record<string, string> => JSON.parse(JSON.parse(value)[".grok/auth.json"])[scope];

function world(o: Opts & { status?: number; noExpiry?: boolean } = {}) {
  const w = {
    value: signin(o),
    sent: [] as { url: string; form: Record<string, string>; type: string }[],
    saves: 0,
    start() {
      return createSigninRenew({
        now: () => NOW,
        fetch: async (url, init) => {
          w.sent.push({ url, form: Object.fromEntries(new URLSearchParams(String(init?.body))), type: String((init?.headers as Record<string, string>)["content-type"]) });
          return {
            status: o.status ?? 200,
            text: async () => (o.status ? `{"error":"invalid_grant"}` : JSON.stringify({ access_token: "pass-2", refresh_token: "rt-2", ...(o.noExpiry ? {} : { expires_in: 3600 }) })),
            arrayBuffer: async () => new ArrayBuffer(0),
          };
        },
        save: async (r) => {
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

test("a Grok pass with time left is handed over with no renewing key anywhere in it, and nobody is asked", async () => {
  const w = world({ left: 100 * HOUR });
  const got = await w.start().hand("itm_1", w.read);
  assert.doesNotMatch(got.value, /rt-1|refresh_token/);
  assert.equal(entryOf(got.value)["key"], "pass-1");
  assert.equal(entryOf(w.value)["refresh_token"], "rt-1");
  assert.deepEqual(w.sent, []);
});

test("a renewing key is taken out of every entry, whatever its name, and out of a layout Vyre does not know", async () => {
  for (const auth of [{ "https://idp.example::x": { key: "p", refresh_token: "rt-9" }, "xai::api_key": { key: "k" } }, { refresh_token: "rt-9", nested: [{ refresh_token: "rt-9" }] }]) {
    const w = world();
    w.value = JSON.stringify({ ".grok/auth.json": JSON.stringify(auth) });
    const got = await w.start().hand("itm_1", w.read);
    assert.doesNotMatch(got.value, /rt-9/);
  }
  const w = world();
  w.value = JSON.stringify({ ".grok/auth.json": "not json rt-9" });
  assert.doesNotMatch((await w.start().hand("itm_1", w.read)).value, /rt-9/);
});

test("a Grok pass running out is renewed at xAI, saved, and handed over without the new renewing key", async () => {
  const w = world();
  const got = await w.start().hand("itm_1", w.read);
  assert.deepEqual(w.sent, [{ url: "https://auth.x.ai/oauth2/token", type: "application/x-www-form-urlencoded", form: { grant_type: "refresh_token", refresh_token: "rt-1", client_id: "b1a00492-073a-47ea-816f-4c329264a828" } }]);
  assert.equal(w.saves, 1);
  const saved = entryOf(w.value);
  assert.deepEqual([saved["key"], saved["refresh_token"], saved["expires_at"], saved["create_time"], saved["user_id"]], ["pass-2", "rt-2", at(NOW + HOUR), at(NOW), "u-1"]);
  assert.equal(JSON.parse(w.value)[".grok/agent_id"], "agent-1");
  assert.equal(entryOf(got.value)["key"], "pass-2");
  assert.doesNotMatch(got.value, /rt-/);
});

test("a team sign-in sends who the team is, and a reply with no expiry leaves none behind", async () => {
  const w = world({ noExpiry: true, extra: { principal_type: "Team", principal_id: "team-7" } });
  await w.start().hand("itm_1", w.read);
  assert.deepEqual([w.sent[0]!.form["principal_type"], w.sent[0]!.form["principal_id"]], ["Team", "team-7"]);
  assert.equal(entryOf(w.value)["expires_at"], undefined);
});

test("a short-lived pass is renewed at half its life, not on every reply", async () => {
  const fresh = world({ left: 50 * MINUTE, life: HOUR });
  await fresh.start().hand("itm_1", fresh.read);
  assert.deepEqual(fresh.sent, []);
  const old = world({ left: 20 * MINUTE, life: HOUR });
  await old.start().hand("itm_1", old.read);
  assert.equal(old.sent.length, 1);
});

test("a sign-in from somewhere other than xAI is never sent to xAI", async () => {
  const scope = "https://idp.example::x";
  const w = world({ scope });
  const got = await w.start().hand("itm_1", w.read);
  assert.deepEqual(w.sent, []);
  assert.equal(entryOf(got.value, scope)["refresh_token"], undefined);
});

test("a refused Grok renewal keeps the sign-in, and once Grok would no longer take the pass it says to sign in again", async () => {
  const working = world({ status: 400 });
  assert.equal(entryOf((await working.start().hand("itm_1", working.read)).value)["key"], "pass-1");
  // Grok counts a pass as run out in its last five minutes
  for (const left of [4 * MINUTE, -HOUR]) {
    const w = world({ status: 400, left });
    const before = w.value;
    await assert.rejects(w.start().hand("itm_1", w.read), { code: "engine.signin_missing", message: "Your Grok sign-in ran out and could not be renewed. Sign in again." });
    assert.equal(w.value, before);
    assert.equal(w.saves, 0);
  }
});
