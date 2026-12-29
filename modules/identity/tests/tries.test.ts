// Wrong passwords and codes count per person and per place: a stranger who guesses locks out themselves, never the person.
// @reads ../migrations/0006_tries.sql
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { handlers } from "../impl.ts";
import { carrySignIn } from "../handlers/carry.ts";
import { codeOf, DEVICE, harness, KEYS, NOW } from "./wire.ts";
import { SEED_PERSON } from "../fixtures/seed.ts";
import { provisionAccount, totpAt } from "../projections.ts";
import type { IdentityCtx } from "../projections.ts";
import { AT_COMPUTER, CEILING, LOCK_AFTER } from "../tries.ts";
import { preAuthSession } from "../../../host/src/daemon/preauth.ts";

const P = SEED_PERSON;
const WRONG = "wrong wrong wrong";
const HOUR = 3_600_000;

async function world() {
  const h = harness();
  await provisionAccount(h.anon, P);
  /** A signed-out caller at an address, named the way the host names them. */
  const at = (ip: string) =>
    ({ ...h.anon, principal: preAuthSession("spc_x", "anonymous", { "x-vyre-remote": ip }).principal }) as IdentityCtx;
  const tell = (e: unknown): string => String(codeOf(e));
  const signIn = (ip: string, password: string, totp?: string): Promise<string> =>
    handlers["identity.sign_in"](at(ip), { username: "maya", password, ...(totp ? { totp } : {}), ...DEVICE }).then(
      (r) => r.status,
      tell,
    );
  const total = (kind: "password" | "code", fails: number): void => {
    h.raw.run("INSERT OR REPLACE INTO identity_try_totals (person_id, kind, fails, since) VALUES (?, ?, ?, ?)", P.personId, kind, fails, NOW);
  };
  return { h, at, tell, signIn, total };
}
const addCode = async (w: Awaited<ReturnType<typeof world>>): Promise<string> => {
  const me = w.h.as(P.personId);
  const begin = await handlers["identity.totp_begin"](me, {});
  const secret = /secret=([A-Z2-7]+)/.exec(begin.setupUri)![1]!;
  const code = await totpAt(secret, Math.floor(NOW / 30_000));
  await handlers["identity.totp_confirm"](me, { enrolmentId: begin.enrolmentId, code });
  w.h.advance(30_000);
  return await totpAt(secret, Math.floor(NOW / 30_000) + 1);
};

test("a stranger's wrong passwords lock the stranger, not the person", async () => {
  const w = await world();
  for (let i = 0; i < LOCK_AFTER + 1; i++) assert.equal(await w.signIn("203.0.113.9", WRONG), "auth.bad_credentials");
  assert.equal(await w.signIn("203.0.113.9", P.secret), "auth.bad_credentials", "the place that guessed is locked");
  assert.equal(await w.signIn("198.51.100.8", P.secret), "ok", "the person at another place");
  assert.equal(await w.signIn("127.0.0.1", P.secret), "ok", "the person at the computer");
  assert.equal(await w.signIn("203.0.113.9", P.secret), "auth.bad_credentials", "their sign-in does not open the lock for the stranger");
});

test("guesses sent side by side are all counted, and a right one among them is refused once the place is locked", async () => {
  const w = await world();
  const all = await Promise.all([...Array.from({ length: 12 }, () => w.signIn("203.0.113.9", WRONG)), w.signIn("203.0.113.9", P.secret)]);
  assert.ok(!all.includes("ok"), "the thirteenth try got in");
  const row = w.h.raw.all("SELECT fails FROM identity_tries")[0] as { fails: number };
  assert.equal(row.fails, 12);
});

test("guessing from very many addresses stops, and only for places the person never signed in from", async () => {
  const w = await world();
  assert.equal(await w.signIn("198.51.100.7", P.secret), "ok");
  w.total("password", CEILING.password - 1);
  assert.equal(await w.signIn("203.0.113.1", WRONG), "auth.bad_credentials");
  assert.equal(await w.signIn("203.0.113.2", P.secret), "auth.bad_credentials", "a place not seen before waits");
  assert.equal(await w.signIn("198.51.100.7", P.secret), "ok", "a place the person used before");
  assert.equal(await w.signIn("127.0.0.1", P.secret), "ok", "the computer itself");
  w.h.advance(HOUR);
  assert.equal(await w.signIn("203.0.113.2", P.secret), "ok", "an hour later");
});

test("this computer is told apart from every address, and the name for it is the one the host gives", async () => {
  const w = await world();
  assert.equal(w.at("127.0.0.1").principal!.id, `act_anon_${AT_COMPUTER}`);
  assert.equal(w.at("::1").principal!.id, `act_anon_${AT_COMPUTER}`);
  assert.notEqual(preAuthSession("spc_x", "anonymous", { "x-vyre-remote": "127.0.0.1", "x-vyre-via": "relay" }).principal.id, `act_anon_${AT_COMPUTER}`);
});

test("wrong codes: a place is locked after five, and all new places together after twenty an hour", async () => {
  const w = await world();
  const code = await addCode(w);
  for (let i = 0; i < LOCK_AFTER; i++) assert.equal(await w.signIn("203.0.113.9", P.secret, "000000"), "auth.invalid_code");
  assert.equal(await w.signIn("203.0.113.9", P.secret, code), "auth.bad_credentials");
  w.total("code", CEILING.code - 1);
  assert.equal(await w.signIn("203.0.113.1", P.secret, "000000"), "auth.invalid_code");
  assert.equal(await w.signIn("203.0.113.2", P.secret, code), "auth.invalid_code", "over the ceiling");
  const begun = await handlers["identity.sign_in"](w.at("203.0.113.3"), { username: "maya", password: P.secret, ...DEVICE });
  assert.equal(begun.status, "second_factor_required");
  assert.equal(
    await handlers["identity.verify_second_factor"](w.at("203.0.113.3"), { challengeId: begun.challengeId!, code, ...DEVICE }).then((r) => r.status, w.tell),
    "auth.invalid_code",
    "the second step has the same ceiling",
  );
  assert.equal(await w.signIn("127.0.0.1", P.secret, code), "ok", "the code itself was good, and the computer is not held back");
});

test("a signed-in device proves the password on its own count: strangers cannot block it, and a stolen sign-in cannot guess on", async () => {
  const w = await world();
  const change = (id: string, currentPassword: string, newPassword: string): Promise<string> =>
    handlers["identity.change_password"](w.h.as(P.personId, { id, deviceId: `dev_${id}` }), { currentPassword, newPassword, keys: KEYS }).then(() => "ok", w.tell);
  const signedIn = (id: string): void => {
    w.h.raw.run(
      "INSERT INTO identity_sessions (id, person_id, device_id, device_name, device_class, token_hash, method, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, P.personId, `dev_${id}`, id, "desktop", `hash_${id}`, "password", NOW, NOW + HOUR, null,
    );
  };
  for (let i = 0; i < LOCK_AFTER + 1; i++) await w.signIn("203.0.113.9", WRONG);
  const NEW = "another long password 77";
  signedIn("ses_a");
  assert.equal(await change("ses_a", P.secret, NEW), "ok");
  signedIn("ses_b"); // after the change, which ends every other sign-in
  for (let i = 0; i < LOCK_AFTER; i++) assert.equal(await change("ses_b", WRONG, "x".repeat(20)), "auth.bad_credentials");
  assert.equal(await change("ses_b", NEW, "x".repeat(20)), "auth.bad_credentials", "the guessing device is locked");
  assert.equal(await handlers["identity.totp_remove"](w.h.as(P.personId, { id: "ses_b", deviceId: "dev_ses_b" }), { password: NEW }).then(() => "ok", w.tell), "auth.bad_credentials", "for every password question");
  assert.equal(await change("ses_a", NEW, "yet another password 88"), "ok", "the person's other device is not");
});

test("removing the second factor cannot be used to guess the password", async () => {
  const w = await world();
  await addCode(w);
  const remove = (password: string): Promise<string> =>
    handlers["identity.totp_remove"](w.h.as(P.personId, { id: "ses_b", deviceId: "dev_b" }), { password }).then(() => "ok", w.tell);
  for (let i = 0; i < LOCK_AFTER; i++) assert.equal(await remove(WRONG), "auth.bad_credentials");
  assert.equal(await remove(P.secret), "auth.bad_credentials");
  await remove(WRONG);
  const rows = w.h.raw.all("SELECT source, fails FROM identity_tries") as { source: string; fails: number }[];
  assert.equal(rows.find((r) => r.source.startsWith("session:"))?.fails, LOCK_AFTER, "a locked place is turned away before the password is looked at, so it does not count on");
});

test("the right password or code, sent side by side with wrong ones, is refused at every question", async () => {
  const many = <T,>(wrong: () => Promise<T>, right: () => Promise<T>): Promise<T[]> => Promise.all([...Array.from({ length: 12 }, wrong), right()]);
  const w = await world();
  const code = await addCode(w);
  const remove = (password: string): Promise<string> =>
    handlers["identity.totp_remove"](w.h.as(P.personId, { id: "ses_b", deviceId: "dev_b" }), { password }).then(() => "ok", w.tell);
  assert.ok(!(await many(() => remove(WRONG), () => remove(P.secret))).includes("ok"), "a signed-in device");
  const codes = await many(() => w.signIn("203.0.113.9", P.secret, "000000"), () => w.signIn("203.0.113.9", P.secret, code));
  assert.ok(!codes.includes("ok"), "the code");
  const begun: string[] = [];
  for (let i = 0; i < 13; i++) begun.push((await handlers["identity.sign_in"](w.at("203.0.113.70"), { username: "maya", password: P.secret, ...DEVICE })).challengeId!);
  const second = (c: string): Promise<string> =>
    handlers["identity.verify_second_factor"](w.at("203.0.113.70"), { challengeId: begun.pop()!, code: c, ...DEVICE }).then((r) => r.status, w.tell);
  assert.ok(!(await many(() => second("000000"), () => second(code))).includes("ok"), "the second step, one try in each of many sign-ins");
});

test("signing in on another Space's page shares the count of the place it comes from", async () => {
  const w = await world();
  // the fake database knows only the tables of the migrations, and the carry sign-in makes its own: that one is a real one here
  const own = new DatabaseSync(":memory:");
  const mine = (sql: string): boolean => sql.includes("identity_carry");
  const db = {
    ...w.h.anon.db,
    run: (sql: string, ...a: never[]) => (mine(sql) ? own.prepare(sql).run(...a) : w.h.anon.db.run(sql, ...a)),
    all: (sql: string, ...a: never[]) => (mine(sql) ? own.prepare(sql).all(...a) : w.h.anon.db.all(sql, ...a)),
  } as IdentityCtx["db"];
  const source = (ip: string): string => w.at(ip).principal!.id.replace("act_anon_", "");
  const carry = async (ip: string, password: string): Promise<string> => {
    const out = await carrySignIn({ ...w.h.anon, db }, { username: "maya", password, origin: "https://other.example", source: source(ip) });
    return "refused" in out ? out.refused : "ok";
  };
  for (let i = 0; i < LOCK_AFTER; i++) await w.signIn("203.0.113.9", WRONG);
  assert.equal(await carry("203.0.113.9", P.secret), "bad_credentials", "locked at sign-in is locked here");
  assert.equal(await carry("198.51.100.8", P.secret), "ok");
  for (let i = 0; i < LOCK_AFTER; i++) assert.equal(await carry("203.0.113.50", WRONG), "bad_credentials");
  assert.equal(await w.signIn("203.0.113.50", P.secret), "auth.bad_credentials", "and the other way round");
  const beside = await Promise.all([...Array.from({ length: 12 }, () => carry("203.0.113.60", WRONG)), carry("203.0.113.60", P.secret)]);
  assert.ok(!beside.includes("ok"), "a right one sent side by side with wrong ones");
});
