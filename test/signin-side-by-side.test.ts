// A person who signs in again, with another account or the same, is never put back on the old one by a reply that was still running: what it renewed is not saved. A pasted sign-in does not stay
// behind one taken from the computer.
// Two replies of one person share the sign-in files: a renewal is kept, another sign-in's files are never carried over. Cases from tester.
// @reads /modules/vault/handlers/providers.ts
// @reads /modules/engine/credential-files.ts
import test from "node:test";
import assert from "node:assert/strict";
import { setKeyPort } from "../modules/vault/handlers/crypto.ts";
import { createSigninRefresh } from "../host/src/seams/signin-refresh.ts";
import * as u from "../modules/vault/handlers/use.ts";
import * as p from "../modules/vault/handlers/providers.ts";
import { registry } from "../generated/registry.ts";
import { MAYA, contractErrors, harness, keyOfPerson } from "../modules/vault/fixtures/harness.ts";
import type { Harness } from "../modules/vault/fixtures/harness.ts";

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
      const svc = Object.create(h.ctx, { principal: { value: { kind: "service", id: "svc_host" } } });
      return await p.signinRefreshed(svc, input as never);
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

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { placeCredentialFiles } from "../modules/engine/credential-files.ts";
import { workFolder } from "../modules/engine/sandbox.ts";
const R = ".claude/.credentials.json";
const inner = (s: string): string => JSON.parse(s)[R] as string;
function place() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tn-cred-")));
  const cwd = workFolder(dir, "usr_a", "thr_1");
  fs.mkdirSync(cwd, { recursive: true });
  return {
    start: (json: string, no: string) => placeCredentialFiles(dir, cwd, json, no),
    end: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
const A1 = file("a", 1, 2_000_000_000_000),
  A2 = file("a", 2, 2_000_000_009_000),
  A3 = file("a", 3, 2_000_000_019_000);
const B1 = file("b", 1, 2_000_000_001_000),
  B2 = file("b", 2, 2_000_000_012_000);
for (const secondEnds of [false, true])
  test(`a third reply after signing in again runs on the new account, the second reply ${secondEnds ? "ended" : "still running"}`, async () => {
    const h = harness();
    const save = rig(h, [local(A1), local(B1)]);
    const w = place();
    try {
      const one = await signIn(h);
      const no = (): string => u.secretPort(h.ctx.db).signinNo(String(one.itemId));
      const a = w.start(A1, no());
      h.advance(1000);
      await signIn(h);
      const b = w.start(B1, no());
      const f = path.join(a.home, R);
      if (secondEnds) b.release();
      fs.writeFileSync(f, inner(A2));
      const c = w.start(B1, no());
      const runsOn = fs.readFileSync(f, "utf8"),
        back = c.changed();
      let saved: unknown = "nothing handed back";
      if (back) saved = await save(String(one.itemId), B1, JSON.stringify(back));
      const kept = await secretOf(h, `${String(one.handle)}.credentials`);
      assert.match(runsOn, /access-b/);
      assert.match(kept, /access-b/);
    } finally {
      u.configureVault(null);
      h.cleanup();
      w.end();
    }
  });
test("a renewal is saved when replies of one sign-in run side by side", async () => {
  const h = harness();
  const save = rig(h, [local(A1)]);
  const w = place();
  try {
    const one = await signIn(h);
    const id = String(one.itemId),
      sec = (): Promise<string> => secretOf(h, `${String(one.handle)}.credentials`);
    const no = u.secretPort(h.ctx.db).signinNo(id);
    const r1 = w.start(A1, no);
    const f = path.join(r1.home, R);
    fs.writeFileSync(f, inner(A2));
    const r2 = w.start(A1, no);
    const b2 = r2.changed();
    assert.ok(b2);
    assert.equal((await save(id, A1, JSON.stringify(b2))).saved, true);
    r2.release();
    const v = await sec();
    assert.equal(v, A2);
    assert.equal(u.secretPort(h.ctx.db).signinNo(id), no, "a renewal keeps the number");
    const r3 = w.start(v, no);
    fs.writeFileSync(f, inner(A3));
    const b3 = r3.changed(),
      b1 = r1.changed();
    if (b3) await save(id, v, JSON.stringify(b3));
    if (b1) await save(id, A1, JSON.stringify(b1));
    r3.release();
    r1.release();
    const kept = await sec();
    assert.equal(kept, A3);
  } finally {
    u.configureVault(null);
    h.cleanup();
    w.end();
  }
});
test("an old reply that ends while the new sign-in is being saved does not write over it", async () => {
  const bad: string[] = [];
  for (let n = 0; n < 60; n++) {
    const h = harness();
    const save = rig(h, [local(A1), local(B1)]);
    try {
      const one = await signIn(h);
      h.advance(1000);
      const s = signIn(h);
      for (let i = 0; i < n; i++) await (n % 2 ? Promise.resolve() : new Promise((r) => setImmediate(r)));
      const r = await save(String(one.itemId), A1, A2);
      await s;
      const kept = await secretOf(h, `${String(one.handle)}.credentials`);
      if (!/access-b/.test(kept))
        bad.push(
          `${n}:${JSON.stringify(r)} next reply on it: ${JSON.stringify(await save(String(one.itemId), A2, A3))}`,
        );
    } catch (e) {
      bad.push(`${n}: threw ${(e as Error).message}`);
    } finally {
      u.configureVault(null);
      h.cleanup();
    }
  }
  assert.deepEqual(bad, []);
});
test("after a pasted sign-in, a running reply can not bring the old one back", async () => {
  const h = harness();
  const tok = "sk-ant-oat01-pasted-0123456789";
  const save = rig(h, [local(A1), claude(tok)]);
  try {
    const one = await signIn(h);
    h.advance(1000);
    await signIn(h);
    const late = await save(String(one.itemId), A1, A2);
    assert.equal(late.saved, false);
    assert.equal(await secretOf(h, `${String(one.handle)}.setup_token`), tok);
    await assert.rejects(() => secretOf(h, `${String(one.handle)}.credentials`));
  } finally {
    u.configureVault(null);
    h.cleanup();
  }
});

test("a reply that starts while the person is signing in again never gets one sign-in's files with the other's number", async () => {
  const bad: string[] = [];
  for (let n = 0; n < 80; n++) {
    const h = harness();
    rig(h, [local(A1), local(B1)]);
    try {
      const one = await signIn(h);
      const id = String(one.itemId),
        port = u.secretPort(h.ctx.db);
      const noA = port.signinNo(id);
      h.advance(1000);
      const s = signIn(h);
      for (let i = 0; i < n; i++) await Promise.resolve();
      // as a reply starts (engine-session): the files and their number in one call
      const got = await port.signinSecret(id, `${String(one.handle)}.credentials`, MAYA);
      await s;
      const noB = port.signinNo(id),
        isB = /access-b/.test(got.value);
      assert.notEqual(noA, noB);
      if (got.signinNo !== (isB ? noB : noA)) bad.push(`${n}: files ${isB ? "B" : "A"}`);
    } finally {
      u.configureVault(null);
      h.cleanup();
    }
  }
  assert.deepEqual(bad, []);
});
