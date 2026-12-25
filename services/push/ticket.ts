// The ticket: the phone's token and its server's key, locked with the service's own key, so the server that carries it can not read the token. Also the check of a server's signature.

export interface Ticket {
  token: string;
  env: "production" | "sandbox";
  /** the server's raw Ed25519 public key, base64url */
  server: string;
  /** which ticket for this phone and server: only the newest is live */
  id: string;
}

const text = new TextEncoder();
const BOUND = text.encode("vyre-push-ticket-v1");

export const toB64url = (bytes: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** Empty for text that is not base64url; every reader of the result refuses an empty one. */
export const fromB64url = (s: string): Uint8Array<ArrayBuffer> =>
  /^[A-Za-z0-9_-]*$/.test(s) && s.length % 4 !== 1
    ? Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))
    : new Uint8Array(0);

export const sha256 = async (s: string): Promise<string> =>
  toB64url(await crypto.subtle.digest("SHA-256", text.encode(s)));

const lockKey = (secret: string): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", fromB64url(secret), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function sealTicket(secret: string, t: Ticket): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const locked = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: BOUND },
    await lockKey(secret),
    text.encode(JSON.stringify(t)),
  );
  const out = new Uint8Array(12 + locked.byteLength);
  out.set(iv);
  out.set(new Uint8Array(locked), 12);
  return toB64url(out);
}

/** null for anything this service did not make. */
export async function openTicket(secret: string, ticket: string): Promise<Ticket | null> {
  const bytes = fromB64url(ticket);
  if (bytes.length < 29) return null;
  const key = await lockKey(secret);
  return crypto.subtle
    .decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: BOUND }, key, bytes.subarray(12))
    .then(
      (open) => JSON.parse(new TextDecoder().decode(open)) as Ticket,
      () => null,
    );
}

export async function verifySigned(
  publicKey: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
  signed: string,
): Promise<boolean> {
  // a key or signature of the wrong shape is simply not a valid one
  return crypto.subtle
    .importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"])
    .then((key) => crypto.subtle.verify({ name: "Ed25519" }, key, signature, text.encode(signed)))
    .then(
      (ok) => ok,
      () => false,
    );
}
