// Letting a phone in by a scan: what a stranger gets who is first, second, guesses, or comes back later.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, sessionOfToken } from "../impl.ts";
import { codeOf, harness, NOW } from "./wire.ts";
import { SEED_PERSON } from "../fixtures/seed.ts";
import { provisionAccount, sha256hex } from "../projections.ts";

const P = SEED_PERSON;
const MAC = { deviceName: "Mac", deviceClass: "desktop" } as const;
const NOTHING_IN = /session|keys|token/;

async function world() {
  const h = harness();
  await provisionAccount(h.anon, P);
  const signIn = async (deviceClass: "desktop" | "web" | "phone" | "extension" | "daemon" = MAC.deviceClass) => {
    const s = (
      await handlers["identity.sign_in"](h.anon, { username: "maya", password: P.secret, ...MAC, deviceClass })
    ).session!;
    return h.as(P.personId, { id: s.sessionId, deviceId: s.deviceId });
  };
  const computer = await signIn();
  const start = (at = computer) => handlers["identity.scan_start"](at, {});
  const phone = (verifier: string, deviceName = "iPhone") => ({
    claim: async (secret: string) =>
      handlers["identity.scan_claim"](h.anon, { secret, challenge: await sha256hex(verifier), deviceName }),
    collect: (scanId: string) => handlers["identity.scan_collect"](h.anon, { scanId, verifier }),
  });
  const approve = (scanId: string, number: string, at = computer) =>
    handlers["identity.scan_approve"](at, { scanId, number });
  const status = (scanId: string) => handlers["identity.scan_status"](h.anon, { scanId });
  return { h, computer, signIn, start, phone, approve, status };
}
const mine = "the-value-only-this-phone-holds-0001";
const theirs = "the-value-only-the-stranger-holds-01";
const wrong = (n: string) => (n === "10" ? "11" : "10");

test("a phone scans, the person types its number, and that phone is signed in", async () => {
  const w = await world();
  const scan = await w.start();
  assert.ok(scan.secret.length >= 43, "too long to guess");
  assert.equal(scan.expiresAt, NOW + 60_000);
  assert.equal((await w.status(scan.scanId)).state, "waiting");
  const me = w.phone(mine, "Maya's iPhone");
  const claimed = await me.claim(scan.secret);
  assert.match(claimed.number!, /^[1-9][0-9]$/);
  const seen = await w.status(scan.scanId);
  assert.equal(seen.state, "claimed");
  assert.equal(seen.deviceName, "Maya's iPhone");
  assert.ok(!JSON.stringify(seen).includes(`"${claimed.number}"`), "the computer is never told the number");
  assert.equal((await w.approve(scan.scanId, claimed.number!)).state, "approved");
  const got = await me.collect(scan.scanId);
  assert.equal(sessionOfToken(w.h.anon, got.session!.token)?.personId, P.personId);
  assert.deepEqual(w.h.registered.at(-1), { ...w.h.registered.at(-1), name: "Maya's iPhone", class: "phone" });
  assert.equal((await w.status(scan.scanId)).state, "done");
  await assert.rejects(me.collect(scan.scanId), (e) => codeOf(e) === "auth.invalid_code");
});

test("before the yes a phone gets nothing", async () => {
  const w = await world();
  const scan = await w.start();
  const claimed = await w.phone(mine).claim(scan.secret);
  assert.doesNotMatch(JSON.stringify(claimed), NOTHING_IN);
  await assert.rejects(w.phone(mine).collect(scan.scanId), (e) => codeOf(e) === "auth.invalid_code");
  assert.equal(w.h.registered.length, 1, "only the computer");
});

test("one wrong number ends the try", async () => {
  const w = await world();
  const scan = await w.start();
  const claimed = await w.phone(mine).claim(scan.secret);
  assert.deepEqual(await w.approve(scan.scanId, wrong(claimed.number!)), { state: "ended", reason: "wrong_number" });
  assert.deepEqual(await w.approve(scan.scanId, claimed.number!), { state: "ended", reason: "wrong_number" });
  await assert.rejects(w.phone(mine).collect(scan.scanId), (e) => codeOf(e) === "auth.invalid_code");
});

test("a second phone on the same picture ends it for both", async () => {
  const w = await world();
  const scan = await w.start();
  const first = await w.phone(theirs).claim(scan.secret);
  const second = await w.phone(mine).claim(scan.secret);
  assert.deepEqual(second, { scanId: scan.scanId, state: "ended", reason: "second_phone" });
  const now = await w.status(scan.scanId);
  assert.equal(now.state === "ended" && now.reason, "second_phone");
  assert.equal((await w.approve(scan.scanId, first.number!)).state, "ended");
  await assert.rejects(w.phone(theirs).collect(scan.scanId), (e) => codeOf(e) === "auth.invalid_code");
});

test("the same phone may ask again when the answer got lost, and sees the same number", async () => {
  const w = await world();
  const scan = await w.start();
  const one = await w.phone(mine).claim(scan.secret);
  assert.deepEqual(await w.phone(mine).claim(scan.secret), one);
});

test("a second phone after the yes does not take the sign-in from the first", async () => {
  const w = await world();
  const scan = await w.start();
  const one = await w.phone(mine).claim(scan.secret);
  await w.approve(scan.scanId, one.number!);
  const late = await w.phone(theirs).claim(scan.secret);
  assert.equal(late.number, undefined);
  await assert.rejects(w.phone(theirs).collect(scan.scanId), (e) => codeOf(e) === "auth.invalid_code");
  assert.equal((await w.phone(mine).collect(scan.scanId)).status, "ok");
});

test("only the computer that showed the picture can say yes, and never an agent", async () => {
  const w = await world();
  const scan = await w.start();
  const claimed = await w.phone(mine).claim(scan.secret);
  const other = await w.signIn();
  await assert.rejects(w.approve(scan.scanId, claimed.number!, other), (e) => codeOf(e) === "validation.not_found");
  await assert.rejects(
    handlers["identity.scan_cancel"](other, { scanId: scan.scanId }),
    (e) => codeOf(e) === "validation.not_found",
  );
  const agent = { ...w.computer, principal: { kind: "agent", id: "agt_scout" } };
  await assert.rejects(w.approve(scan.scanId, claimed.number!, agent), (e) => codeOf(e) === "auth.unauthenticated");
  await assert.rejects(w.start(agent), (e) => codeOf(e) === "auth.unauthenticated");
  await assert.rejects(w.start(w.h.as(P.personId)), (e) => codeOf(e) === "auth.unauthenticated");
  assert.equal((await w.approve(scan.scanId, claimed.number!)).state, "approved", "the refused ones changed nothing");
});

test("the picture lasts one minute, a scan two more, and a sign-in not fetched in time is gone", async () => {
  const w = await world();
  const old = await w.start();
  w.h.advance(60_000);
  assert.deepEqual(await w.phone(mine).claim(old.secret), { scanId: old.scanId, state: "ended", reason: "expired" });
  const scan = await w.start();
  w.h.advance(59_000);
  const claimed = await w.phone(mine).claim(scan.secret);
  w.h.advance(119_000);
  assert.equal((await w.approve(scan.scanId, claimed.number!)).state, "approved");
  w.h.advance(120_000);
  await assert.rejects(w.phone(mine).collect(scan.scanId), (e) => codeOf(e) === "auth.expired");
  const slow = await w.start();
  const number = (await w.phone(mine).claim(slow.secret)).number!;
  w.h.advance(120_000);
  assert.deepEqual(await w.approve(slow.scanId, number), { state: "ended", reason: "expired" });
});

test("a fresh picture, a closed window and a sign-out each end the picture before", async () => {
  const w = await world();
  const one = await w.start();
  const two = await w.start();
  assert.equal((await w.phone(mine).claim(one.secret)).state, "ended");
  await handlers["identity.scan_cancel"](w.computer, { scanId: two.scanId });
  assert.deepEqual(await w.phone(mine).claim(two.secret), { scanId: two.scanId, state: "ended", reason: "cancelled" });
  const three = await w.start();
  const claimed = await w.phone(mine).claim(three.secret);
  await w.approve(three.scanId, claimed.number!);
  await handlers["identity.sign_out"](w.computer, {});
  await assert.rejects(w.phone(mine).collect(three.scanId), (e) => codeOf(e) === "auth.invalid_code");
});

test("a picture nobody made is refused, and what is stored opens nothing", async () => {
  const w = await world();
  const scan = await w.start();
  await assert.rejects(w.phone(mine).claim("x".repeat(43)), (e) => codeOf(e) === "auth.invalid_code");
  await assert.rejects(w.status("scn_000000000000000000"), (e) => codeOf(e) === "validation.not_found");
  await w.phone(mine).claim(scan.secret);
  const rows = JSON.stringify(w.h.db.all("SELECT * FROM identity_scans"));
  assert.ok(!rows.includes(scan.secret) && !rows.includes(mine));
});

test("only a computer shows a picture or a code: a phone, an extension or a daemon lets nothing in", async () => {
  const w = await world();
  for (const kind of ["phone", "extension", "daemon"] as const) {
    const at = await w.signIn(kind);
    await assert.rejects(w.start(at), (e) => codeOf(e) === "permission.no_grant", kind);
    for (const purpose of ["app", "extension", "daemon"] as const)
      await assert.rejects(
        handlers["identity.pair_create"](at, { purpose }),
        (e) => codeOf(e) === "permission.no_grant",
        `${kind} ${purpose}`,
      );
  }
  const browser = await w.signIn("web");
  assert.ok((await w.start(browser)).secret);
  assert.ok((await handlers["identity.pair_create"](browser, { purpose: "extension" })).code);
});

test("what a scan or a code let in remembers which computer did it", async () => {
  const w = await world();
  const scan = await w.start();
  const claimed = await w.phone(mine).claim(scan.secret);
  await w.approve(scan.scanId, claimed.number!);
  await w.phone(mine).collect(scan.scanId);
  assert.equal(w.h.registered.at(-1)!.letInBy, w.computer.session!.deviceId);
  const { code } = await handlers["identity.pair_create"](w.computer, { purpose: "extension" });
  await handlers["identity.pair_redeem"](w.h.anon, { code, deviceName: "Chrome", deviceClass: "extension" });
  assert.equal(w.h.registered.at(-1)!.letInBy, w.computer.session!.deviceId);
  await w.signIn();
  assert.equal(w.h.registered.at(-1)!.letInBy, undefined, "a password let this one in");
});

test("a phone's name is one short line, whatever it sends", async () => {
  const w = await world();
  const named = async (deviceName: string) => {
    const scan = await w.start();
    const claimed = await w.phone(mine, deviceName).claim(scan.secret);
    const shown = (await w.status(scan.scanId)).deviceName;
    await w.approve(scan.scanId, claimed.number!);
    await w.phone(mine).collect(scan.scanId);
    return [shown, w.h.registered.at(-1)!.name];
  };
  assert.deepEqual(await named("  My\n\n\tiPhone \u202e\u200b "), ["My iPhone", "My iPhone"]);
  const long = (await named(`Vyre support ${"asks you to press yes ".repeat(20)}`))[0]!;
  assert.ok(long.length <= 40, long);
  assert.deepEqual(await named("\u200b\u2060\n "), [undefined, "Phone"]);
  await handlers["identity.sign_in"](w.h.anon, {
    username: "maya",
    password: P.secret,
    deviceName: `Mac\n${"x".repeat(300)}`,
    deviceClass: "desktop",
  });
  const typed = w.h.registered.at(-1)!.name;
  assert.ok(typed.startsWith("Mac x") && typed.length <= 80, "the list of devices too");
});

test("an old scan is cleared away a day later, a finished one too", async () => {
  const w = await world();
  const scan = await w.start();
  const claimed = await w.phone(mine).claim(scan.secret);
  await w.approve(scan.scanId, claimed.number!);
  await w.phone(mine).collect(scan.scanId);
  w.h.advance(26 * 3_600_000);
  const fresh = await w.start();
  assert.deepEqual(
    (w.h.db.all("SELECT id FROM identity_scans") as { id: string }[]).map((r) => r.id),
    [fresh.scanId],
  );
});
