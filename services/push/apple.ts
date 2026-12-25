// Speaking to Apple. The only words Apple or anyone on the way can read are the fixed ones here.
import { toB64url } from "./ticket.ts";
import type { Ticket } from "./ticket.ts";

export interface AppleEnv {
  /** Apple's push key (the .p8 file's text), its id and the team's id: put in by hand as secrets */
  APNS_KEY?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  /** the app's bundle id */
  APNS_TOPIC?: string;
}
export interface Io {
  now(): number;
  fetch(url: string, init: RequestInit): Promise<Response>;
}

/** which buttons the phone shows: "needs_you" has Allow, Deny and Open, "open" has none */
export const APNS_KINDS = ["needs_you", "open"];

const text = new TextEncoder();
// Apple refuses a proof older than an hour and one remade too often, so it is kept for 40 minutes.
let proof: { key: string; at: number; value: string } | null = null;

async function bearer(key: string, keyId: string, team: string, now: number): Promise<string> {
  const which = `${team} ${keyId} ${key}`;
  if (proof && proof.key === which && now >= proof.at && now - proof.at < 40 * 60_000) return proof.value;
  const der = Uint8Array.from(atob(key.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const signing = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = toB64url(text.encode(JSON.stringify({ alg: "ES256", kid: keyId })));
  const claims = toB64url(text.encode(JSON.stringify({ iss: team, iat: Math.floor(now / 1000) })));
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signing,
    text.encode(`${head}.${claims}`),
  );
  proof = { key: which, at: now, value: `${head}.${claims}.${toB64url(signature)}` };
  return proof.value;
}

export async function sendToApple(
  env: AppleEnv,
  io: Io,
  ticket: Ticket,
  m: { packet?: string; kind: string; collapse?: string; badge?: number },
): Promise<"ok" | "dead" | "failed" | "not_set_up"> {
  const { APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_TOPIC } = env;
  if (!APNS_KEY || !APNS_KEY_ID || !APNS_TEAM_ID || !APNS_TOPIC) return "not_set_up";
  const host = ticket.env === "sandbox" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  const aps = {
    alert: { title: "Vyre", body: "Something needs you" },
    sound: "default",
    "mutable-content": 1,
    ...(m.kind === "needs_you" ? { category: "needs_you" } : {}),
    ...(m.badge === undefined ? {} : { badge: m.badge }),
  };
  const headers = {
    authorization: `bearer ${await bearer(APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, io.now())}`,
    "apns-topic": APNS_TOPIC,
    "apns-push-type": "alert",
    "apns-priority": "10",
    ...(m.collapse ? { "apns-collapse-id": m.collapse } : {}),
  };
  const res = await io
    .fetch(`https://${host}/3/device/${ticket.token}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ aps, ...(m.packet ? { p: m.packet } : {}) }),
    })
    .then(
      (r) => r,
      () => null,
    );
  if (!res) return "failed";
  if (res.status === 200) return "ok";
  const reason = await res.json().then(
    (b) => (b as { reason?: string }).reason,
    () => undefined,
  );
  if (res.status === 410 || reason === "BadDeviceToken") return "dead";
  if (reason === "ExpiredProviderToken") proof = null;
  return "failed";
}
