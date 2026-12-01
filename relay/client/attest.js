// @ts-check
// Pinning a box with no link (#933, the owner's standing rule: one way in, Space name, username, password). A phone address's info.json carries the box key the relay was told, signed by the box with its route key.
// The device checks what it can without trusting the relay for the key itself: the route key's hash is the route id the name is served on, and the route key signed "this box key" for that route. A relay that
// hands out its own box would also need a route key that hashes to the name's route id, which it cannot make. What this does NOT stop is a relay that serves its own route for a name it is first asked about:
// the first contact trusts the relay's naming, as every name in the web does; the person's password then opens a key bundle only the real Space holds.
import { base32, fromBase64url, utf8 } from "./bytes.js";

/** The statement a box signs: `vyre-box-key-v1\n<route>\n<box key, base64url>`. */
export const BOX_KEY_TAG = "vyre-box-key-v1";

/**
 * The box key a name's info.json attests, or null when there is none or it does not check out.
 * @param {{ route?: unknown, boxKey?: { box?: unknown, pub?: unknown, sig?: unknown } | null } | null | undefined} info
 * @param {{ subtle: any }} [crypto]
 * @returns {Promise<string | null>}
 */
export async function attestedBoxKey(info, crypto = /** @type {any} */ (globalThis.crypto)) {
  const k = info?.boxKey;
  const route = typeof info?.route === "string" ? info.route : "";
  if (!k || !route || typeof k.box !== "string" || typeof k.pub !== "string" || typeof k.sig !== "string") return null;
  if (!/^[A-Za-z0-9_-]{43}$/.test(k.box)) return null;
  try {
    const pub = fromBase64url(k.pub);
    const sig = fromBase64url(k.sig);
    if (pub.length !== 32 || sig.length !== 64) return null;
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", pub));
    if (base32(hash).slice(0, 26) !== route) return null;
    const key = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, sig, utf8(`${BOX_KEY_TAG}\n${route}\n${k.box}`));
    return ok ? k.box : null;
  } catch {
    return null;
  }
}
