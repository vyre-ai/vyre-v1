// Who is asked for a missing key when the agent asks from a chat that not every admin may read: the ones who may, and the others hear nothing of it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { FOLDER, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

const ask = (w: World) =>
  handlers["vault.request"](w.as("agt_helper", "agent"), { name: "Fathom", reason: "To read your meetings", folderId: FOLDER, idempotencyKey: "k1" } as never);
const reasonOf = (e: unknown): unknown => (e as { error?: { details?: { reason?: unknown } } }).error?.details?.reason;

test("an admin who may not read the chat is not asked, the others are, and nobody is told who was left out", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] }, closedTo: ["usr_mira"] });
  const { request } = await ask(w);
  assert.equal(request.state, "waiting");
  assert.equal(JSON.stringify([request, w.events]).includes("usr_mira"), false);
  await assert.rejects(async () => handlers["vault.requests.get"](w.as("usr_mira"), { requestId: request.id }), /No such request|not_found/);
  await assert.rejects(async () => handlers["vault.requests.decline"](w.as("usr_mira"), { requestId: request.id, idempotencyKey: "d1" } as never));
  assert.deepEqual((await handlers["vault.requests.list"](w.as("usr_mira"), {})).requests, []);
  assert.equal((await handlers["vault.requests.get"](w.as("usr_noah"), { requestId: request.id })).request.id, request.id);
});

test("when no admin may read the chat the ask is refused with the reason, and nothing is kept", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] }, closedTo: ["usr_mira", "usr_noah"] });
  await assert.rejects(async () => ask(w), (e) => reasonOf(e) === "not_open_to_everyone");
  assert.deepEqual(w.events, []);
  assert.deepEqual((await handlers["vault.requests.list"](w.as("usr_noah"), {})).requests, []);
});

test("any other failure of a card still stops the whole ask", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] }, fail: { "tasks.create": "the disk is full" } });
  await assert.rejects(async () => ask(w), /the disk is full/);
  assert.deepEqual(w.events, []);
});

const askIn = (w: World, thread: string, reason: string, key: string) =>
  handlers["vault.request"]({ ...w.as("agt_helper", "agent", "usr_dana"), thread } as never, { name: "Fathom", reason, folderId: FOLDER, idempotencyKey: key } as never);
const words = (x: unknown): string => JSON.stringify(x);

for (const key of ["k2", "k1"])
  test(`asked again in another chat${key === "k1" ? " with the same number" : ""}: that chat, the agent there and an admin asked later get the later reason only, and the first admin keeps the first`, async () => {
    const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] }, closedTo: ["usr_mira"] });
    const { request } = await askIn(w, "thr_1", "Walk away at 310k", "k1");
    w.script.closedTo = [];
    const from = w.calls.length;
    const again = await askIn(w, "thr_2", "To read meetings", key);
    assert.equal(again.request.id, request.id);
    assert.equal(again.request.reason, "To read meetings");
    const later = w.calls.slice(from);
    const posted = later.filter((c) => c.cap === "chat.post");
    assert.equal(posted.length, 1);
    assert.match(words(posted), /To read meetings/);
    assert.doesNotMatch(words(posted), /310k/);
    const made = later.filter((c) => c.cap === "tasks.create");
    assert.deepEqual(made.map((c) => c.input["assigned"]), [{ kind: "person", id: "usr_mira" }]);
    assert.doesNotMatch(words(made), /310k/);
    const updated = later.filter((c) => c.cap === "tasks.update");
    assert.equal(updated.length, 1);
    assert.doesNotMatch(words(updated), /To read meetings/, "the first admin may not be in the second chat");
    const read = async (ctx: unknown) => words([await handlers["vault.requests.get"](ctx as never, { requestId: request.id }), await handlers["vault.requests.list"](ctx as never, {})]);
    assert.doesNotMatch(await read(w.as("usr_mira")), /310k/);
    assert.match(await read(w.as("usr_noah")), /310k/);
    const agent = w.as("agt_helper", "agent", "usr_dana");
    assert.doesNotMatch(await read({ ...agent, thread: "thr_2" }), /310k/);
    assert.match(await read({ ...agent, thread: "thr_1" }), /310k/);
    assert.doesNotMatch(await read({ ...agent, thread: "thr_3" }), /310k|To read meetings/);
  });

test("asked again while the other admins still may not read it: nobody new is asked, and the first one still decides", async () => {
  const w = world({ managers: { [FOLDER]: ["usr_mira", "usr_noah"] }, closedTo: ["usr_mira"] });
  const { request } = await askIn(w, "thr_1", "To read your meetings", "k1");
  assert.equal((await askIn(w, "thr_1", "Still needed", "k2")).request.id, request.id);
  await assert.rejects(async () => handlers["vault.requests.get"](w.as("usr_mira"), { requestId: request.id }));
  assert.equal((await handlers["vault.requests.get"](w.as("usr_noah"), { requestId: request.id })).request.state, "waiting");
});
