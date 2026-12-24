// @nocache  (reads the decisions file)
// K8. A repeat is harmless: every effect has a key. The test the design names: run any script twice, and the world changes once.
// Held today: a call that carries a key runs once however many times it is asked, across a restart (kernel/src/idempotency, host/src/invoke.ts step 3).
// Held now by the door: the key is written as started before the call and replaced by the result after, so a call that began and never finished is never silently run again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createIdempotency, isStarted, noEffect, NoEffect } from "../src/idempotency/index.ts";
import { createTestClock } from "../src/clock/index.ts";
import { registry } from "../../testkit/src/sim/seams.ts";
import { agentSeed, AGENT, cap, createDoor, fail, grant, MEMBER, OWNER, people, personSeed } from "../../testkit/src/sim/door.ts";
import { readFileSync } from "node:fs";

/** What a refused call throws: the door's error envelope, or an idempotency error's own code. */
type Err = { code?: string; error?: { code?: string; details?: { reason?: string; cap?: string } } };

test("K8: the same key and the same input run once and give the first answer; a different input under the key is refused", async () => {
  const store = new Map<string, { hash: string; result: unknown }>();
  const idem = createIdempotency({ get: (k) => store.get(k) ?? null, put: (k, _p, _c, rec) => void store.set(k, rec as never) });
  let runs = 0;
  const run = () => idem.once("usr_a", "mail.send", "k1", { to: "x" }, async () => ({ n: ++runs }));
  assert.deepEqual(await run(), { n: 1 });
  assert.deepEqual(await run(), { n: 1 });
  assert.equal(runs, 1);
  await assert.rejects(idem.once("usr_a", "mail.send", "k1", { to: "y" }, async () => ({ n: ++runs })));
});

function door(world: { sent: string[] }) {
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  return createDoor({
    clock: createTestClock(),
    snap,
    caps: [cap("mail.send", { effects: "outward", gate: { act: "none", reason: "test" } as never, idempotency: "key" })],
    handlers: { "mail.send": (_c, i) => (world.sent.push(String(i.to)), { sent: true }) },
  });
}

test("K8: a script run twice with the same keys changes the world once, and once more after the home restarts", async () => {
  const world = { sent: [] as string[] };
  const d = door(world);
  const script = async (x: typeof d) => {
    for (const to of ["a", "b", "c"]) await x.invoke("mail.send", { to, idempotencyKey: `send-${to}` }, agentSeed(OWNER));
  };
  await script(d);
  await script(d);
  await script(d.restart());
  assert.deepEqual(world.sent, ["a", "b", "c"]);
});

test("K8: a call to a keyed capability with no key is refused, so it cannot run twice by leaving the key out", async () => {
  const world = { sent: [] as string[] };
  const d = door(world);
  await assert.rejects(d.invoke("mail.send", { to: "a" }, agentSeed(OWNER)), (e: Err) => e.error?.code === "validation.bad_input");
  assert.deepEqual(world.sent, []);
});


function reserving() {
  const store = new Map<string, { hash: string; result: unknown }>();
  const idem = createIdempotency({
    get: (k) => store.get(k) ?? null,
    put: (k, _p, _c, rec) => void (store.has(k) || store.set(k, rec as never)),
    settle: (k, _p, _c, rec) => void store.set(k, rec as never),
    release: (k) => void store.delete(k),
  });
  return { store, idem };
}

test("K8: the key is written as started before the call runs and replaced by the result after", async () => {
  const { store, idem } = reserving();
  let during: unknown;
  await idem.once("usr_a", "mail.send", "k1", { to: "x" }, async () => {
    during = [...store.values()][0]?.result;
    return { sent: true };
  });
  assert.equal(isStarted(during), true, "started while the call ran");
  assert.deepEqual([...store.values()][0]?.result, { sent: true });
});

test("K8: a repeat of a call that may have run is refused, unless its target dedupes by key, and then it is made once more with the same key", async () => {
  const { store, idem } = reserving();
  await assert.rejects(idem.once("usr_a", "c", "k1", { a: 1 }, async (began) => (began(), Promise.reject(new Error("stop")))));
  let runs = 0;
  await assert.rejects(idem.once("usr_a", "c", "k1", { a: 1 }, async () => ({ n: ++runs })), (e: Err) => e.code === "may_have_run");
  assert.equal(runs, 0, "not run");
  const again = await idem.once("usr_a", "c", "k1", { a: 1 }, async () => ({ n: ++runs }), undefined, { dedupesByKey: true });
  assert.deepEqual(again, { n: 1 });
  assert.deepEqual([...store.values()][0]?.result, { n: 1 });
  assert.deepEqual(await idem.once("usr_a", "c", "k1", { a: 1 }, async () => ({ n: ++runs })), { n: 1 }, "now done: the stored result");
  assert.equal(runs, 1);
});

test("K8: every capability that changes something is keyed, natural, or listed with a reason it needs no key", () => {
  const caps = (registry as unknown as { capabilities: Array<{ name: string; effects: string; idempotency: string }> }).capabilities;
  const listed = (JSON.parse(readFileSync(new URL("./idempotency-none.json", import.meta.url), "utf8")) as { none: Record<string, string> }).none;
  const undecided = caps.filter((c) => c.effects !== "read" && c.idempotency === "none" && !((listed[c.name] ?? "").trim().length >= 20)).map((c) => c.name);
  assert.deepEqual(undecided, [], "a write with idempotency none needs a key or an entry with a reason in kernel/conformance/idempotency-none.json");
  const stale = Object.keys(listed).filter((n) => !caps.some((c) => c.name === n && c.effects !== "read" && c.idempotency === "none"));
  assert.deepEqual(stale, [], "an entry whose capability is keyed, natural, a read, or gone is removed from the list");
});

test("K8: before the handler is called an error frees the key; after it, an error leaves it started; NoEffect frees it", async () => {
  const { store, idem } = reserving();
  await assert.rejects(idem.once("usr_a", "c", "k1", {}, async () => Promise.reject(new Error("refused by the door"))));
  assert.equal(store.size, 0, "the door refused before the handler: freed");
  await assert.rejects(idem.once("usr_a", "c", "k2", {}, async (began) => (began(), Promise.reject(new Error("after the call began")))));
  assert.equal(isStarted([...store.values()][0]?.result), true, "the handler was called and failed: it may have run");
  await assert.rejects(idem.once("usr_a", "c", "k3", {}, async (began) => (began(), Promise.reject(new NoEffect(new Error("refused before a byte was written"))))));
  assert.equal(store.size, 1, "NoEffect freed its own key; only k2 is left");
});

/** A send that does its effect and then fails in the way real handlers fail. */
const AFTER_SEND: Array<[string, () => unknown]> = [
  ["throws after the send", () => Promise.reject(new Error("write failed after the send"))],
  ["times out after the send", () => Promise.reject(Object.assign(new Error("the request timed out"), { name: "TimeoutError" }))],
  ["is aborted after the send", () => Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" }))],
];
for (const [what, fail] of AFTER_SEND) {
  test(`K8: a handler that sends and then ${what}, then the same key again: it does not send twice`, async () => {
    const world = { sent: [] as string[] };
    const snap = people();
    grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
    grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
    const door = createDoor({
      clock: createTestClock(),
      snap,
      caps: [cap("mail.send", { effects: "outward", gate: { act: "none", reason: "test" } as never })],
      handlers: { "mail.send": async (_c, i) => (world.sent.push(String(i.to)), fail()) as never },
    });
    await assert.rejects(door.invoke("mail.send", { to: "a", idempotencyKey: "k" }, agentSeed(OWNER)));
    await assert.rejects(door.invoke("mail.send", { to: "a", idempotencyKey: "k" }, agentSeed(OWNER)), (e: Err) => e.error?.details?.reason === "may_have_taken_effect");
    assert.deepEqual(world.sent, ["a"]);
  });
}

test("K8: a failed commit after the send leaves the key started too", async () => {
  const world = { sent: [] as string[] };
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  let fail = true;
  const door = createDoor({
    clock: createTestClock(),
    snap,
    caps: [cap("mail.send", { effects: "outward", audit: "always", gate: { act: "none", reason: "test" } as never })],
    handlers: { "mail.send": (_c, i) => (world.sent.push(String(i.to)), { ok: true }) },
    beforeCommit: () => {
      if (fail) throw new Error("disk full");
    },
  });
  await assert.rejects(door.invoke("mail.send", { to: "a", idempotencyKey: "k" }, agentSeed(OWNER)));
  fail = false;
  await assert.rejects(door.invoke("mail.send", { to: "a", idempotencyKey: "k" }, agentSeed(OWNER)), (e: Err) => e.error?.details?.reason === "may_have_taken_effect");
  assert.deepEqual(world.sent, ["a"]);
});

test("K8: the door refusing a call before the handler (a missing grant) leaves the key free, and a handler throwing NoEffect frees it with the error it meant", async () => {
  const world = { sent: [] as string[] };
  const snap = people();
  grant(snap, "g_agent", AGENT, "space", "spc_sim", "use");
  grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
  const door = createDoor({
    clock: createTestClock(),
    snap,
    caps: [cap("mail.send", { effects: "outward", gate: { act: "none", reason: "test" } as never })],
    handlers: {
      "mail.send": (_c, i) => {
        if (i.to === "bad") throw new NoEffect(new Error("the connection was refused before any bytes were written"));
        world.sent.push(String(i.to));
        return { ok: true };
      },
    },
  });
  await assert.rejects(door.invoke("mail.send", { to: "x", idempotencyKey: "g" }, personSeed(MEMBER)), (e: Err) => e.error?.code?.startsWith("permission."));
  assert.equal((await door.invoke("mail.send", { to: "x", idempotencyKey: "g" }, agentSeed(OWNER))).status, "ok", "the key was free for the repeat");
  await assert.rejects(door.invoke("mail.send", { to: "bad", idempotencyKey: "n" }, agentSeed(OWNER)));
  const again = await door.invoke("mail.send", { to: "bad", idempotencyKey: "n" }, agentSeed(OWNER)).catch((e: Err) => e);
  assert.notEqual((again as Err).error?.details?.reason, "may_have_taken_effect", "NoEffect freed the key: the repeat ran (and failed the same way)");
});

test("K8: an error a handler marked noEffect frees the key and is the very error the caller sees; an unmarked one after the call began does not", async () => {
  const { store, idem } = reserving();
  const marked = Object.assign(new Error("the mail server refused the password"), { code: "provider.auth_failed" });
  await assert.rejects(idem.once("usr_a", "c", "k1", {}, async (began) => (began(), Promise.reject(noEffect(marked)))), (e: Err) => e === marked && e.code === "provider.auth_failed");
  assert.equal(store.size, 0, "freed");
  await assert.rejects(idem.once("usr_a", "c", "k2", {}, async (began) => (began(), Promise.reject(new Error("the socket closed after the body left")))));
  assert.equal(store.size, 1, "kept started");
});

test("K8: the same holds when the call names a message the caller may not see: a refusal marked noEffect frees the key, any other failure keeps it", async () => {
  const messageId = "msg_aaaaaaaaaaaaaa";
  for (const certain of [true, false]) {
    let runs = 0;
    const snap = people();
    grant(snap, "g_owner", OWNER, "space", "spc_sim", "use");
    const door = createDoor({
      clock: createTestClock(),
      snap,
      caps: [cap("mail.send", { effects: "outward", input: { type: "object", properties: { messageId: { type: "string" } } }, gate: { act: "none", reason: "test" } as never })],
      sight: async () => "shut",
      handlers: {
        "mail.send": (ctx, i) => {
          runs++;
          const refused = fail("provider.network", ctx.trace.traceId, { message: `Not now: ${String(i.messageId)}` });
          throw certain ? noEffect(refused) : refused;
        },
      },
    });
    const call = () => door.invoke("mail.send", { messageId, idempotencyKey: "k" }, personSeed(OWNER)).then(() => assert.fail("it is refused"), (e: Err & { error?: { message?: string } }) => e.error);
    assert.match((await call())?.message ?? "", new RegExp(messageId), "the caller reads the id they gave");
    const again = await call();
    assert.equal(runs, certain ? 2 : 1);
    assert.equal(again?.details?.reason === "may_have_taken_effect", !certain);
  }
});
