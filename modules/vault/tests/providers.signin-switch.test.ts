// A person who signs in again, with another account or the same, is never put back on the old one by a reply that was still running: what it renewed is not saved. A pasted sign-in does not stay
// behind one taken from the computer.
// @reads /modules/vault/handlers/providers.ts
import test from "node:test";
import assert from "node:assert/strict";
import { setKeyPort } from "../handlers/crypto.ts";
import { createSigninRefresh } from "../../../host/src/seams/signin-refresh.ts";
import * as u from "../handlers/use.ts";
import * as p from "../handlers/providers.ts";
import { registry } from "../../../generated/registry.ts";
import { MAYA, contractErrors, harness, keyOfPerson } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `s-${++seq}`;
type Step = {
  state: "done";
  fields: { key: string; value: string; secret: boolean }[];
  identity?: { id: string; label?: string };
};

/** A host sign-in port that finishes each flow with the next scripted answer. */
function port(script: Step[]) {
  const live = new Set<string>();
  const done = new Map<string, Step>();
  return {
    has: (k: string) => k === "claude-code" || k === "codex",
    active: (id: string) => live.has(id),
    async start({ id }: { id: string }) {
      live.add(id);
      return { url: "https://claude.ai/oauth/authorize?state=s", needsCode: true, expiresInSec: 900 };
    },
    async step({ id }: { id: string }) {
      const held = done.get(id);
      if (held) return held;
      const next = script.shift()!;
      done.set(id, next);
      return next;
    },
    cancel: (id: string) => {
      live.delete(id);
      done.delete(id);
    },
  };
}
async function signIn(h: Harness, providerKey = "claude-code"): Promise<Json> {
  const started = out(await p.subscriptionStart(h.ctx, { providerKey, idempotencyKey: key() }));
  const done = out(await p.subscriptionComplete(h.ctx, { flowId: String(started.flowId), code: "CODE#STATE" }));
  assert.deepEqual(contractErrors("providers.subscription_complete", "out", done), []);
  return out(done.provider);
}
const claude = (token: string, who?: { id: string; label?: string }): Step => ({
  state: "done",
  fields: [{ key: "setup_token", value: token, secret: true }],
  ...(who ? { identity: who } : {}),
});
const live = (h: Harness, sql = `SELECT * FROM vault_provider`) => h.rows(sql).filter((r) => r["deleted_at"] == null);
const secretOf = (h: Harness, handle: string): Promise<string> => u.secretPort(h.ctx.db).secret(handle, "", MAYA);

const file = (who: string, n: number, expiresAt: number): string =>
  JSON.stringify({
    ".claude/.credentials.json": JSON.stringify({
      claudeAiOauth: { accessToken: `access-${who}-${n}`, refreshToken: `refresh-${who}-${n}`, expiresAt },
    }),
  });
const local = (value: string): Step => ({ state: "done", fields: [{ key: "credentials", value, secret: true }] });

function rig(h: Harness, script: Step[]) {
  const refresh = createSigninRefresh({
    call: async (_name, input) => {
      h.actAs("service", "svc_host");
      try {
        return await p.signinRefreshed(h.ctx, input as never);
      } finally {
        h.actAs("person", MAYA);
      }
    },
  });
  u.configureVault({ sinks: {}, signin: port(script), refreshed: { take: (t, i) => refresh.take(t, i) } });
  setKeyPort({
    async personKey(id) {
      return id === MAYA ? keyOfPerson(MAYA) : null;
    },
  });
  return (itemId: string, filled: string, back: string) =>
    refresh.save({ itemId, asker: MAYA, filled, files: JSON.parse(back) as Record<string, string> });
}

test("a reply that began before another sign-in cannot bring the old account back, even when its file lasts longer", async () => {
  const h = harness();
  const A1 = file("a", 1, 2_000_000_005_000),
    A2 = file("a", 2, 2_000_000_009_000),
    B1 = file("b", 1, 2_000_000_000_000),
    B2 = file("b", 2, 2_000_000_001_000),
    B3 = file("b", 3, 2_000_000_002_000);
  const save = rig(h, [local(A1), local(B1)]);
  try {
    const one = await signIn(h);
    h.advance(1000);
    const two = await signIn(h);
    assert.equal(two.itemId, one.itemId, "Claude names no account, so it is the same row");
    assert.equal((await save(String(one.itemId), A1, A2)).saved, false);
    assert.equal(await secretOf(h, `${String(one.handle)}.credentials`), B1, "the new account stays");
    // two replies of the new sign-in side by side may each renew it
    assert.equal((await save(String(one.itemId), B1, B2)).saved, true);
    assert.equal((await save(String(one.itemId), B1, B3)).saved, true);
    assert.equal(await secretOf(h, `${String(one.handle)}.credentials`), B3);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("signing in one way takes away what the other way left behind", async () => {
  const h = harness();
  const pasted = "sk-ant-oat01-pasted-0123456789"; // secret-scan: fake
  const A = file("a", 1, 2_000_000_000_000);
  rig(h, [claude(pasted), local(A), claude(pasted)]);
  try {
    const one = await signIn(h);
    h.advance(1000);
    await signIn(h);
    await assert.rejects(() => secretOf(h, `${String(one.handle)}.setup_token`), "the old pasted token is gone");
    assert.equal(await secretOf(h, `${String(one.handle)}.credentials`), A);
    h.advance(1000);
    await signIn(h);
    await assert.rejects(() => secretOf(h, `${String(one.handle)}.credentials`), "and the other way round");
    assert.equal(await secretOf(h, `${String(one.handle)}.setup_token`), pasted);
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});
