// b3 P-2: the preauth capabilities are authority acts that prove themselves by their own credential, and the pipeline skips authorize for them. So a handler must make no nested call (devices.register
// opens the session) before the credential is checked: a bad credential makes no call and no session. One case for each of the ten authority handlers that anyone can reach before signing in.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { configureSessionTokens } from "../projections.ts";
import type { IdentityCtx } from "../projections.ts";
import { provisionAccount } from "../projections.ts";
import { DEVICE, harness, KEYS } from "./wire.ts";

afterEach(() => configureSessionTokens(null));

const BAD = "not-a-real-credential";
const cases: [string, Record<string, unknown>][] = [
  ["identity.claim_owner", { code: BAD, spaceId: "spc_other", username: "newowner", password: "pw-pw-pw-pw", ...DEVICE, keys: KEYS }],
  ["identity.github_sign_in", { code: BAD, ...DEVICE }],
  ["identity.pair_redeem", { code: BAD, ...DEVICE }],
  ["identity.recovery_fetch", { username: "maya" }],
  ["identity.recovery_restore", { username: "maya", recoveryProof: BAD, newPassword: "pw-pw-pw-pw", keys: KEYS, ...DEVICE }],
  ["identity.reset_complete", { resetCode: BAD, newPassword: "pw-pw-pw-pw", keys: KEYS, ...DEVICE }],
  ["identity.sign_in", { username: "maya", password: BAD, ...DEVICE }],
  ["identity.sign_in", { username: "nobody", password: BAD, ...DEVICE }],
  ["identity.sso_join_start", { code: BAD, provider: "google" }],
  ["identity.sso_sign_in", { provider: "google", code: BAD, state: BAD, ...DEVICE }],
  ["identity.verify_second_factor", { challengeId: "chl_bad", code: "123456", ...DEVICE }],
];

for (const [name, input] of cases) {
  test(`${name} with a bad credential makes no nested call and opens no session (${(input as { username?: string }).username ?? "-"})`, async () => {
    const h = harness();
    await provisionAccount(h.anon, { personId: "usr_maya", username: "maya", name: "Maya", secret: "correct horse battery staple" });
    const calls: string[] = [];
    const ctx: IdentityCtx = {
      ...h.anon,
      call: async (cap: string, i: unknown) => {
        calls.push(cap);
        return (h.anon as unknown as { call: (c: string, i: unknown) => Promise<unknown> }).call(cap, i);
      },
    } as IdentityCtx;
    const handler = (handlers as Record<string, (c: IdentityCtx, i: never) => Promise<unknown>>)[name]!;
    const before = (h.db.all("SELECT id FROM identity_sessions") as unknown[]).length;
    let answer: unknown;
    let refused: { error?: { code?: string } } | undefined;
    try {
      answer = await handler(ctx, input as never);
    } catch (e) {
      refused = e as { error?: { code?: string } };
    }
    if (name !== "identity.recovery_fetch") {
      assert.ok(refused, `${name} answered a bad credential`);
      console.log(name, refused.error?.code);
      assert.notEqual(refused.error?.code, "validation.bad_input", "it must be refused for the credential, not for the shape of the input");
    }
    assert.deepEqual(calls, [], `${name} called ${calls.join(", ")} before the credential was proved`);
    assert.equal(h.registered.length, 0);
    assert.equal((h.db.all("SELECT id FROM identity_sessions") as unknown[]).length, before);
    assert.ok(!(answer as { session?: unknown } | undefined)?.session, "no session in the answer");
  });
}
