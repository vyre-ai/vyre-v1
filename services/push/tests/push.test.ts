// The push service, seen from its callers: a phone takes a ticket, a server sends with it, Apple is a stand-in that records what reached it.
import test from "node:test";
import assert from "node:assert/strict";
import { b64url, world } from "./world.ts";

test("a phone's ticket lets its server ring it, with only fixed words in clear", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  assert.ok(
    !Buffer.from(ticket, "base64url").toString("latin1").includes(w.token("aa")),
    "the server can not read the phone's token",
  );
  assert.deepEqual(
    await w.send(w.server, { ticket, packet: "c2VjcmV0", kind: "needs_you", collapse: "abc123", badge: 2 }),
    { status: 200, body: { sent: true } },
  );
  const [a] = w.apple;
  assert.equal(a.url, `https://api.push.apple.com/3/device/${w.token("aa")}`);
  assert.equal(a.headers["apns-topic"], "test.app");
  assert.equal(a.headers["apns-collapse-id"], "abc123");
  assert.match(a.headers.authorization, /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(a.body, {
    aps: {
      alert: { title: "Vyre", body: "Something needs you" },
      sound: "default",
      "mutable-content": 1,
      category: "needs_you",
      badge: 2,
    },
    p: "c2VjcmV0",
  });
});

test("a server's own words are refused, not passed on", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  for (const extra of [
    { title: "Your bank" },
    { alert: "pay now" },
    { kind: "anything" },
    { collapse: "Larkin invoice" },
    { packet: "x".repeat(3001) },
    { badge: -1 },
  ])
    assert.equal((await w.send(w.server, { ticket, ...extra })).status, 400, JSON.stringify(extra).slice(0, 60));
  assert.equal(w.apple.length, 0);
});

test("one live ticket for each phone and server: a new one ends the old one", async () => {
  const w = await world();
  const alice = await w.ticket("aa", w.server);
  const bob = await w.ticket("aa", w.server);
  assert.deepEqual(await w.send(w.server, { ticket: alice }), { status: 410, body: { error: "ticket_ended" } });
  assert.equal((await w.send(w.server, { ticket: bob })).status, 200);
  const other = await w.newServer();
  const theirs = await w.ticket("aa", other);
  assert.equal((await w.send(other, { ticket: theirs })).status, 200);
  assert.equal((await w.send(w.server, { ticket: bob })).status, 200, "another server's ticket ends nothing here");
});

test("only the server named in a ticket can use it", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  const stranger = await w.newServer();
  assert.equal((await w.send(stranger, { ticket })).status, 403);
  assert.equal(w.apple.length, 0);
});

test("only the phone or the server named in the ticket can end it", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  const stranger = await w.newServer();
  assert.equal((await w.signed("/v1/end", stranger, { ticket })).status, 403);
  assert.equal((await w.raw("/v1/end", { ticket })).status, 400, "a ticket alone ends nothing");
  assert.equal((await w.send(w.server, { ticket })).status, 200);

  assert.equal((await w.signed("/v1/end", w.server, { ticket })).status, 200);
  assert.equal((await w.send(w.server, { ticket })).status, 410);

  const newer = await w.ticket("aa", w.server);
  await w.signed("/v1/end", w.server, { ticket });
  assert.equal((await w.send(w.server, { ticket: newer })).status, 200, "a replaced ticket ends nothing");

  const again = await w.ticket("aa", w.server);
  assert.equal((await w.raw("/v1/end", { token: w.token("aa"), env: "production", server: w.server.key })).status, 200);
  assert.equal((await w.send(w.server, { ticket: again })).status, 410);
});

test("a copied message can not ring the phone again, a changed one is refused, an old one too", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  const wire = await w.wire("/v1/send", w.server, { ticket });
  assert.equal((await w.raw("/v1/send", wire)).status, 200);
  assert.deepEqual(await w.raw("/v1/send", wire), { status: 409, body: { error: "seen" } });
  const changed = { ...wire, message: wire.message.replace('"nonce":"', '"nonce":"x') };
  assert.equal((await w.raw("/v1/send", changed)).status, 403);
  for (const off of [-6 * 60_000, 6 * 60_000])
    assert.deepEqual(await w.send(w.server, { ticket, at: w.clock.now + off }), {
      status: 409,
      body: { error: "stale" },
    });
  // a message signed for one path does nothing on the other
  assert.equal((await w.raw("/v1/end", await w.wire("/v1/send", w.server, { ticket }))).status, 403);
  // and it stays refused for as long as its time would still be accepted
  w.clock.now += 4 * 60_000;
  assert.equal((await w.raw("/v1/send", wire)).status, 409);
  assert.equal(w.apple.length, 1);
});

test("a phone is not rung without end", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  const answers = [];
  for (let i = 0; i < 31; i++) answers.push((await w.send(w.server, { ticket })).status);
  assert.deepEqual([answers.filter((s) => s === 200).length, answers.at(-1)], [30, 429]);
  w.clock.now += 61_000;
  assert.equal((await w.send(w.server, { ticket })).status, 200);
});

test("Apple's answer: a dead token ends the ticket, anything else is a failure to try again", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  w.answer = { status: 500, reason: "InternalServerError" };
  assert.deepEqual(await w.send(w.server, { ticket }), { status: 502, body: { error: "apple_refused" } });
  w.answer = { status: 410, reason: "Unregistered" };
  assert.deepEqual(await w.send(w.server, { ticket }), { status: 200, body: { sent: false, dead: true } });
  assert.equal((await w.send(w.server, { ticket })).status, 410);
});

test("a test build's ticket goes to Apple's test address, and a forged ticket goes nowhere", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server, "sandbox");
  await w.send(w.server, { ticket });
  assert.match(w.apple[0].url, /^https:\/\/api\.sandbox\.push\.apple\.com\//);
  const forged = b64url(crypto.getRandomValues(new Uint8Array(200)));
  assert.equal((await w.send(w.server, { ticket: forged })).status, 403);
});

test("without Apple's key it says so and keeps the ticket", async () => {
  const w = await world({ noAppleKey: true });
  const ticket = await w.ticket("aa", w.server);
  assert.deepEqual(await w.send(w.server, { ticket }), { status: 503, body: { error: "not_set_up" } });
});
