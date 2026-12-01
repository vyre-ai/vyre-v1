// @ts-check
// What a device makes of a name's signed box key (#933): it pins only a key whose statement checks against the route the name is served on.
import test from "node:test";
import assert from "node:assert/strict";
import { attestedBoxKey, BOX_KEY_TAG } from "../attest.js";
import { base32 } from "../bytes.js";

const b64u = (/** @type {Uint8Array} */ b) => Buffer.from(b).toString("base64url");

async function boxAndInfo() {
  const kp = /** @type {CryptoKeyPair} */ (
    await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])
  );
  const pub = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", kp.publicKey));
  const route = base32(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", pub))).slice(0, 26);
  const box = b64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const sig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: "Ed25519" },
      kp.privateKey,
      new TextEncoder().encode(`${BOX_KEY_TAG}\n${route}\n${box}`),
    ),
  );
  return { box, info: { route, boxKey: { box, pub: b64u(pub), sig: b64u(sig) } } };
}

test("a device pins the box key a name attests, and refuses what it cannot check", async () => {
  const { box, info } = await boxAndInfo();
  assert.equal(await attestedBoxKey(info), box, "the route and the signature check, so the key is pinned");
  assert.equal(await attestedBoxKey({ route: info.route }), null, "no statement: no key");
  assert.equal(await attestedBoxKey({ ...info, route: "b".repeat(26) }), null, "another route");
  assert.equal(
    await attestedBoxKey({ ...info, boxKey: { ...info.boxKey, box: "y".repeat(43) } }),
    null,
    "a tampered key",
  );
  assert.equal(await attestedBoxKey({ ...info, boxKey: { box } }), null, "a missing field");
  assert.equal(await attestedBoxKey(null), null);
});
