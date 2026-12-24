// The door's data on /v2 before anyone is signed in: the options, the password sign-in and its second step, the claim, and what is never kept.
import test from "node:test";
import assert from "node:assert/strict";
import { createDoorProvider } from "./door-provider.ts";
import type { DoorHandlers } from "./door-provider.ts";
import { DataError, NotAvailableError } from "../../../../../ui/src/v2/provider/types.ts";

const base = (over: Partial<DoorHandlers> = {}): DoorHandlers => ({ options: async () => ({ name: "Walk Law", password: true }), say: (e) => (e instanceof Error ? e.message : "no"), ...over });

test("start.options is what the Space published; every other read is null and listed as a gap", async () => {
  const p = createDoorProvider(base());
  assert.deepEqual(await p.get("start.options"), { name: "Walk Law", password: true });
  assert.equal(await p.get("start.load"), null);
  assert.deepEqual(p.gaps().map((g) => g.name), ["start.load"]);
});

test("a password sign-in goes to the app's flow; a second step comes back as { second: true } and the code goes with the next call", async () => {
  const seen: unknown[] = [];
  const p = createDoorProvider(base({ signIn: async (v) => { seen.push(v); return v.code ? "ok" : "second_factor_required"; } }));
  assert.deepEqual(await p.act("start.sign-in", { via: "password", username: "walker", password: "pw-123456" }), { second: true });
  assert.deepEqual(await p.act("start.sign-in", { via: "password", username: "walker", password: "pw-123456", code: "123456" }), { ok: true });
  assert.deepEqual(seen, [{ username: "walker", password: "pw-123456" }, { username: "walker", password: "pw-123456", code: "123456" }]);
});

test("a refused sign-in rejects with the line the flow gives, as a DataError", async () => {
  const p = createDoorProvider(base({ signIn: async () => { throw new Error("That username or password is not right."); } }));
  await assert.rejects(p.act("start.sign-in", { via: "password", username: "a", password: "b" }), (e: unknown) => e instanceof DataError && e.sentence === "That username or password is not right.");
});

test("nothing typed is kept: the call log holds names only", async () => {
  const p = createDoorProvider(base({ signIn: async () => "ok", claim: async () => ({ recoveryCode: "AAAA-BBBB" }) }));
  await p.act("start.sign-in", { via: "password", username: "walker", password: "SECRET-PW-1234" });
  await p.act("start.claim", { name: "W", username: "walker", password: "SECRET-PW-1234" });
  assert.ok(!JSON.stringify(p.calls()).includes("SECRET"));
  assert.ok(!JSON.stringify(p.calls()).includes("AAAA-BBBB"));
});

test("the claim answers with the recovery code once; done, clipboard and GitHub go to the host; anything else is not available yet", async () => {
  const log: string[] = [];
  const p = createDoorProvider(base({ claim: async () => ({ recoveryCode: "CODE-1" }), claimDone: () => void log.push("done"), github: () => void log.push("github"), copy: async (t) => void log.push("copy:" + t) }));
  assert.deepEqual(await p.act("start.claim", { name: "W", username: "walker", password: "pw-123456" }), { recoveryCode: "CODE-1" });
  await p.act("start.claim-done", {});
  await p.act("start.clipboard", { text: "x" });
  await p.act("start.sign-in", { via: "GitHub" });
  assert.deepEqual(log, ["done", "copy:x", "github"]);
  await assert.rejects(p.act("start.something-new", {}), (e: unknown) => e instanceof NotAvailableError);
  assert.deepEqual(p.gaps().map((g) => g.name), ["start.something-new"]);
});

test("a refused claim rejects with the product's line", async () => {
  const p = createDoorProvider(base({ claim: async () => { throw new Error("This link was already used."); } }));
  await assert.rejects(p.act("start.claim", { name: "W", username: "w", password: "pw-123456" }), (e: unknown) => e instanceof DataError && e.sentence === "This link was already used.");
});
