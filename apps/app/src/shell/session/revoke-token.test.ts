// Sign Out revokes the token even when the session has not opened yet, and a revoke that did not get its answer is sent again at the next start. The queue holds a live token, so it is sealed.
import test from "node:test";
import assert from "node:assert/strict";
import { CapError } from "./caps.ts";
import type { CapCall } from "./caps.ts";
import { REVOKE_MAX_AGE_MS, createRevokeQueue } from "./revoke-queue.ts";
import type { Backing } from "./revoke-queue.ts";
import { retryPendingRevokes, revokeToken } from "./revoke-token.ts";

/** A store the way the browser's is: the key is made non-extractable and the sealed list is kept as it was handed over. */
function backing(): Backing & { held: { iv: Uint8Array; ct: ArrayBuffer } | null; keyMade: CryptoKey | null } {
  const b = {
    held: null as { iv: Uint8Array; ct: ArrayBuffer } | null,
    keyMade: null as CryptoKey | null,
    async key() {
      return (b.keyMade ??= await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ]));
    },
    async get() {
      return b.held;
    },
    async set(v: { iv: Uint8Array; ct: ArrayBuffer } | null) {
      b.held = v;
    },
  };
  return b;
}
const S = { baseUrl: "https://northwind.example", token: "tok_secret_value_1", spaceId: "spc_north" };
const here = async (): Promise<string | null> => "spc_north";
const refused = (status: number): CapCall =>
  (async () => {
    throw new CapError({ code: "auth.refused", message: "refused", traceId: "t", status });
  }) as unknown as CapCall;
const ok = (seen: unknown[]): CapCall =>
  (async (cap: string, input: unknown) => {
    seen.push([cap, input]);
    return {};
  }) as unknown as CapCall;
const unreachable = (async () => Promise.reject(new TypeError("Failed to fetch"))) as unknown as CapCall;
const text = (b: { iv: Uint8Array; ct: ArrayBuffer }): string =>
  new TextDecoder("latin1").decode(b.ct) +
  new TextDecoder("latin1").decode(b.iv) +
  JSON.stringify([...new Uint8Array(b.ct)]);

test("sends identity.sign_out with the stored token and strikes it out when the Space answered", async () => {
  const bk = backing();
  const queue = createRevokeQueue(bk);
  const seen: unknown[] = [];
  const made: { baseUrl: string; token: string; spaceId: string }[] = [];
  await revokeToken(S, { queue, make: (s) => (made.push(s), ok(seen)) });
  assert.deepEqual(made, [S]);
  assert.deepEqual(seen, [["identity.sign_out", {}]]);
  assert.deepEqual(await queue.list(), [], "nothing left to send");
  assert.equal(bk.held, null, "and nothing left stored");
});

test("it is written down as it is sent: a page left in the middle leaves it queued", async () => {
  const queue = createRevokeQueue(backing());
  let queuedWhileSending = -1;
  await revokeToken(S, {
    queue,
    make: () =>
      (async () => {
        queuedWhileSending = (await queue.list()).length;
        return {};
      }) as unknown as CapCall,
  });
  assert.equal(queuedWhileSending, 1);
});

test("the queue holds a live token, so what is stored is sealed: the token is not in it as text, the key cannot be exported", async () => {
  const bk = backing();
  const queue = createRevokeQueue(bk);
  await revokeToken(S, { queue, make: () => unreachable });
  assert.ok(bk.held, "queued");
  assert.ok(!text(bk.held!).includes("tok_secret"), "not readable as text");
  assert.ok(!text(bk.held!).includes("northwind"), "the address is sealed too");
  assert.equal(bk.keyMade!.extractable, false);
  assert.equal((await queue.list())[0]!.token, S.token, "it opens under the key");
  // another key opens nothing
  const other = createRevokeQueue({ ...backing(), get: async () => bk.held });
  assert.deepEqual(await other.list(), []);
});

test("the desktop app: an origin the Space refuses (403) or a Space that cannot be reached leaves the revoke queued, and the next start sends it", async () => {
  for (const failing of [refused(403), unreachable]) {
    const queue = createRevokeQueue(backing());
    await revokeToken(S, { queue, make: () => failing });
    assert.equal((await queue.list()).length, 1, "still queued");
    await retryPendingRevokes({ queue, make: () => failing, probe: here });
    assert.equal((await queue.list()).length, 1, "still refused: still queued");
    const seen: unknown[] = [];
    await retryPendingRevokes({ queue, make: () => ok(seen), probe: here });
    assert.deepEqual(seen, [["identity.sign_out", {}]]);
    assert.equal((await queue.list()).length, 0, "sent at the next start, and gone");
  }
});

test("a token the Space says is already invalid (401) is struck out at once; an entry older than a day is dropped unsent", async () => {
  const queue = createRevokeQueue(backing());
  await revokeToken(S, { queue, make: () => refused(401) });
  assert.equal((await queue.list()).length, 0);
  let t = 1_000;
  const old = createRevokeQueue(backing(), () => t);
  await old.add({ ...S, at: t });
  t += REVOKE_MAX_AGE_MS + 1;
  const seen: unknown[] = [];
  await retryPendingRevokes({ queue: old, make: () => ok(seen), probe: here });
  assert.deepEqual(seen, [], "too old: not sent, not kept");
});

test("a browser with no store keeps nothing and Sign Out still sends the revoke once", async () => {
  const queue = createRevokeQueue(null);
  const seen: unknown[] = [];
  await revokeToken(S, { queue, make: () => ok(seen) });
  assert.equal(seen.length, 1);
  assert.deepEqual(await queue.list(), []);
});

test("a retry goes only to an address that still answers as the Space that issued the token", async () => {
  // the address now answers as another Space (a loopback port reused, a name moved): nothing is sent and the entry goes
  let queue = createRevokeQueue(backing());
  await revokeToken(S, { queue, make: () => unreachable });
  let seen: unknown[] = [];
  await retryPendingRevokes({ queue, make: () => ok(seen), probe: async () => "spc_someone_else" });
  assert.deepEqual(seen, [], "the token was not sent to another Space");
  assert.deepEqual(await queue.list(), [], "and it is not kept for it");
  // nothing answers there at the moment: nothing is sent, the entry waits for the next start
  queue = createRevokeQueue(backing());
  await revokeToken(S, { queue, make: () => unreachable });
  seen = [];
  await retryPendingRevokes({ queue, make: () => ok(seen), probe: async () => null });
  assert.deepEqual(seen, []);
  assert.equal((await queue.list()).length, 1);
});

test("only what the revoke needs is stored: address, token, Space id and time, nothing of the saved session", async () => {
  const queue = createRevokeQueue(backing());
  const whole = {
    ...S,
    def: { name: "Northwind", image: "data:image/png;base64,AAAA" },
    username: "ilian",
  } as typeof S;
  await revokeToken(whole, { queue, make: () => unreachable });
  const [e] = await queue.list();
  assert.deepEqual(Object.keys(e!).sort(), ["at", "baseUrl", "spaceId", "token"]);
});

test("messages deleted in the seconds Undo was offered go to the Space before the token is revoked", async () => {
  const seen: unknown[] = [];
  const queue = createRevokeQueue(backing());
  await revokeToken(S, { make: () => ok(seen), queue, first: [{ threadId: "t1", messageId: "m1" }] });
  assert.deepEqual(seen, [["chat.delete_message", { threadId: "t1", messageId: "m1" }], ["identity.sign_out", {}]]);
});

test("a delete that is refused does not keep the person signed in", async () => {
  const seen: unknown[] = [];
  const call = (async (cap: string) => {
    seen.push(cap);
    if (cap === "chat.delete_message") throw new CapError({ code: "permission", message: "no", traceId: "t", status: 403 });
    return {};
  }) as unknown as CapCall;
  await revokeToken(S, { make: () => call, queue: createRevokeQueue(backing()), first: [{ threadId: "t1", messageId: "m1" }] });
  assert.deepEqual(seen, ["chat.delete_message", "identity.sign_out"]);
});

test("a delete that is never answered holds up the sign-out only for a few seconds", async () => {
  const limit = new AbortController();
  const seen: unknown[] = [];
  const call = ((cap: string) => {
    seen.push(cap);
    return cap === "chat.delete_message" ? new Promise(() => undefined) : Promise.resolve({});
  }) as unknown as CapCall;
  const done = revokeToken(S, { make: () => call, queue: createRevokeQueue(backing()), limit: limit.signal, first: [{ threadId: "t1", messageId: "m1" }, { threadId: "t1", messageId: "m2" }] });
  limit.abort();
  await done;
  assert.deepEqual(seen, ["chat.delete_message", "chat.delete_message", "identity.sign_out"]);
});
