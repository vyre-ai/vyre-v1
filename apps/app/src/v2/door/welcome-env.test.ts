// What the welcome pages get from the app: the account is made once, a no from the server is told apart from no answer, and nothing is reachable before there is an account.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimError } from "../../claim/claim.ts";
import { createWelcomeEnv, placeKey, welcomeFits, welcomeOn } from "./welcome-env.ts";
import type { WelcomeDeps } from "./welcome-env.ts";

const WHO = { name: "Sam", username: "sam", password: "correct horse", recoveryCode: "AAAA-BBBB" };

function env(over: Partial<WelcomeDeps> = {}) {
  const kept = new Map<string, string>();
  const calls: Array<[string, unknown, string]> = [];
  let token: string | null = null;
  const gone = { forgot: 0, reloaded: 0, end: (): void => undefined };
  const deps: WelcomeDeps = {
    spaceId: "sp_1",
    address: "https://team.example",
    store: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) },
    token: () => token,
    caller: (t, ended) => {
      gone.end = ended;
      return async (cap, input) => {
        calls.push([cap, input, t]);
        if (cap === "files.tree") return { roots: [{ key: "personal", folderId: "fo_me" }] };
        if (cap === "files.create") return { file: { fileId: "fi_1" } };
        return {};
      };
    },
    forget: () => { token = null; gone.forgot++; },
    reload: () => void gone.reloaded++,
    claim: async () => { token = "tok"; },
    signIn: async () => { token = "tok2"; return "ok"; },
    copy: { writeText: async () => undefined } as never,
    chats: null,
    ...over,
  };
  return { e: createWelcomeEnv(deps), calls, kept, gone };
}

test("there is nothing to call until the account is made", async () => {
  const { e, calls } = env();
  assert.equal(e.call(), null);
  await e.claim(WHO);
  await e.call()!("license.status", {});
  assert.deepEqual(calls, [["license.status", {}, "tok"]]);
});

for (const [what, error, failure] of [
  ["a used link", new ClaimError("used", "x", "auth.invalid_code"), "used"],
  ["a taken name", new ClaimError("taken", "x", "conflict.username"), "taken"],
  ["a weak password", new ClaimError("weak", "x", "validation.weak_password"), "weak"],
  ["an expired link", new ClaimError("expired", "x", "auth.expired"), "refused"],
  ["too many tries", new ClaimError("other", "x", "rate_limit.exceeded"), "refused"],
  ["bad input", new ClaimError("other", "x", "validation.bad_input"), "refused"],
  ["a server that broke", new ClaimError("other", "x", "gateway.bad_answer"), undefined],
  ["a server error", new ClaimError("other", "x", "internal.error"), undefined],
  ["no answer", new ClaimError("unreachable", "x"), undefined],
  ["a session that did not come", new ClaimError("other", "x"), undefined],
  ["a line that dropped after the account was made", new Error("fetch failed"), undefined],
] as const) {
  test(`${what}: the page is told ${failure ?? "that no answer came"}`, async () => {
    const { e } = env({ claim: async () => { throw error; } });
    await assert.rejects(e.claim(WHO), (got: Error & { failure?: string }) => {
      assert.equal(got.failure, failure);
      assert.doesNotMatch(got.message, /^x$|fetch failed/, "the person reads plain words");
      return true;
    });
  });
}

test("the page is given what finds the old chats on this computer", () => {
  const chats = { discover: async () => [] };
  assert.equal(env({ chats }).e.chats, chats);
});

test("a sign-in that owes a code says where to go", async () => {
  const { e } = env({ signIn: async () => "second_factor_required" });
  await assert.rejects(e.signIn({ username: "sam", password: "p" }), /code/);
});

test("where the person was is kept for this Space, and a broken note is no note", async () => {
  const { e, kept } = env();
  assert.equal(await e.saved(), null);
  await e.save({ at: "you", facts: { how: "new", name: "Sam" } });
  assert.deepEqual(await e.saved(), { at: "you", facts: { how: "new", name: "Sam" } });
  assert.match([...kept.keys()][0]!, /sp_1/);
  kept.set([...kept.keys()][0]!, "{not json");
  assert.equal(await e.saved(), null);
});

test("the photo becomes a file of the person's own and then their profile photo", async () => {
  const { e, calls } = env();
  await e.claim(WHO);
  await e.savePhoto(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
  assert.deepEqual(calls.map((c) => c[0]), ["files.tree", "files.create", "settings.set"]);
  assert.deepEqual((calls[1]![1] as { content: unknown; folderId: string }).content, { base64: "AQID" });
  assert.deepEqual(calls[2]![1], { key: "profile.photo", value: "fi_1" });
});

test("a server on this computer is this computer", () => {
  assert.equal(env().e.place, "my server");
  assert.equal(env({ address: "http://127.0.0.1:7777" }).e.place, "this computer");
});

test("a claim link opens the new welcome, unless it was turned off for the old claim page", () => {
  const none = { getItem: () => null, setItem: () => undefined };
  assert.equal(welcomeOn("", none), true);
  assert.equal(welcomeOn("", undefined), true);
  assert.equal(welcomeOn("?welcome=0", none), false);
  assert.equal(welcomeOn("", { ...none, getItem: (k: string) => (k === "vyre.welcome" ? "0" : null) }), false);
});

test("a claim link opens the welcome for a new owner, and for one who stopped half way, and for nobody else", () => {
  const at = (place: string) => ({ getItem: (k: string) => (k === placeKey("s1") ? place : null), setItem: () => undefined });
  assert.equal(welcomeFits("s1", false, at("")), true); // nobody on this device yet
  assert.equal(welcomeFits("s1", true, at(JSON.stringify({ at: "license" }))), true); // closed after the account was made
  assert.equal(welcomeFits("s1", true, at(JSON.stringify({ at: "home" }))), false);
  assert.equal(welcomeFits("s1", true, at("")), false); // was in this Space before the welcome existed
  assert.equal(welcomeFits("s1", true, at("{broken")), false);
});

test("an ended sign-in goes back to the sign-in page, once, and the page on its way out can not write over it", async () => {
  const { e, gone } = env();
  await e.claim(WHO);
  await e.save({ at: "face", facts: { how: "new", name: "Sam" } });
  e.call();
  gone.end();
  gone.end();
  await e.save({ at: "face", facts: { how: "new", name: "Sam" } });
  assert.deepEqual([gone.forgot, gone.reloaded], [1, 1]);
  assert.equal(e.call(), null);
  assert.deepEqual(await e.saved(), { at: "you", facts: { how: "have", name: "Sam" } });
});

test("a link with another Space's number says the link is not valid, not to try again", async () => {
  const { e } = env({ claim: async () => { throw new ClaimError("other", "that link is for a different Space", "validation.bad_input"); } });
  await assert.rejects(e.claim(WHO), /This link is not valid/);
});
