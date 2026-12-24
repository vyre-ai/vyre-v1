// The push service against someone who means harm: too much, the same thing twice, and things that are almost right.
import test from "node:test";
import assert from "node:assert/strict";
import { world, type Server } from "./world.ts";

type World = Awaited<ReturnType<typeof world>>;
const rings = async (w: World, server: Server, ticket: string, times: number): Promise<number> => {
  let ok = 0;
  for (let i = 0; i < times; i++) if ((await w.send(server, { ticket })).status === 200) ok++;
  return ok;
};
const phone = (w: World, server: string = w.server.key) => ({ token: w.token("aa"), env: "production", server });

test("one phone has one limit, however many servers and tickets ring it", async () => {
  const w = await world();
  assert.equal(await rings(w, w.server, await w.ticket("aa", w.server), 20), 20);
  assert.equal(await rings(w, w.server, await w.ticket("aa", w.server), 20), 10, "a new ticket does not start again");
  const other = await w.newServer();
  assert.equal(await rings(w, other, await w.ticket("aa", other), 5), 0, "nor does another server");
  w.clock.now += 61_000;
  assert.equal(await rings(w, other, await w.ticket("aa", other), 5), 5);
});

test("a server's key is accepted in its one spelling only", async () => {
  const w = await world();
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const key = w.server.key;
  const twin = key.slice(0, 42) + abc[abc.indexOf(key[42]) ^ 1];
  assert.equal((await w.raw("/v1/ticket", phone(w, twin))).status, 400);
});

test("every call that wakes a phone's record is limited, the free ones too", async () => {
  const asked: string[] = [];
  let open = true;
  const w = await world({ limiter: (key) => (asked.push(key), open) });
  const ticket = await w.ticket("aa", w.server);
  open = false;
  assert.equal((await w.raw("/v1/ticket", phone(w))).status, 429);
  assert.equal((await w.send(w.server, { ticket })).status, 429);
  assert.equal((await w.raw("/v1/end", phone(w))).status, 429);
  assert.equal((await w.signed("/v1/end", w.server, { ticket })).status, 429);
  open = true;
  assert.equal((await w.send(w.server, { ticket })).status, 200, "a refused end ended nothing");
});

test("a copied message stays refused after other messages were sent", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  const first = await w.wire("/v1/send", w.server, { ticket });
  assert.equal((await w.raw("/v1/send", first)).status, 200);
  w.clock.now += 4 * 60_000;
  assert.equal((await w.send(w.server, { ticket })).status, 200);
  assert.deepEqual(await w.raw("/v1/send", first), { status: 409, body: { error: "seen" } });
});

test("what is almost right is refused", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  for (const [what, body] of [
    ["a token that is not hex, it goes into Apple's address", { ...phone(w), token: "../".repeat(30) }],
    ["a server key that is too short", phone(w, "AAAA")],
    ["an extra word from the phone", { ...phone(w), title: "x" }],
  ] as const)
    assert.equal((await w.raw("/v1/ticket", body)).status, 400, what);
  for (const [what, fields] of [
    ["a short nonce", { nonce: "short" }],
    ["a packet that is not base64url", { packet: "plain words!" }],
    ["a badge too big", { badge: 10_000 }],
  ] as const)
    assert.equal((await w.send(w.server, { ticket, ...fields })).status, 400, what);
  const wire = await w.wire("/v1/send", w.server, { ticket });
  assert.equal((await w.raw("/v1/send", { ...wire, title: "x" })).status, 400, "an extra word beside the message");
  assert.equal((await w.text("/v1/ticket", JSON.stringify(phone(w)) + " ".repeat(9000))).status, 400, "a body too big");
  assert.equal(w.apple.length, 0);
});

test("Apple's two other answers: a bad token is dead, an old proof is made again", async () => {
  const w = await world();
  const ticket = await w.ticket("aa", w.server);
  const proof = () => w.apple.at(-1)!.headers.authorization;
  await w.send(w.server, { ticket });
  const first = proof();
  w.answer = { status: 403, reason: "ExpiredProviderToken" };
  assert.equal((await w.send(w.server, { ticket })).status, 502);
  w.answer = { status: 200, reason: "" };
  await w.send(w.server, { ticket });
  assert.notEqual(proof(), first);
  w.answer = { status: 400, reason: "BadDeviceToken" };
  assert.deepEqual((await w.send(w.server, { ticket })).body, { sent: false, dead: true });
  assert.equal((await w.send(w.server, { ticket })).status, 410);
});
