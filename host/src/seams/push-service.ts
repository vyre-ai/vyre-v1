// The server's half of an iPhone notification (team/v1/DESIGN-IPHONE-NOTIFICATIONS.md): lock the words with the key that phone made for this server, sign, hand them to our push service.
// The service and Apple see the ticket, the locked packet and a scrambled collapse tag, never a word. With no service address set there is no sender at all.
import fs from "node:fs";
import path from "node:path";
import { realClock, type Timer } from "../../../kernel/src/clock/index.ts";
import { aesWrap, ed25519Pair, ed25519Sign, hmac } from "../../../kernel/src/seal/index.ts";
import type { PushSendMessage } from "./index.ts";

/** Readable words inside the packet are padded to one of these, so its size says little. 2048 bytes is 2,768 characters on the wire; the service takes 3,000. */
const SIZES = [512, 1024, 2048];
const LIVES_MS = 24 * 60 * 60_000;
const RETRY_MS = [20_000, 60_000];

export interface PushService {
  /** where the service is, and the public half of this server's key: a phone asks its ticket for exactly this pair */
  url: string;
  server: string;
  send(msg: PushSendMessage): Promise<"ok" | "gone">;
  close(): void;
}

/** https, or a service on this computer (a test's stand-in). Anything else is no address: a ticket is not sent in the clear. */
export function pushServiceUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    const local = u.hostname === "127.0.0.1" || u.hostname === "localhost";
    return u.protocol === "https:" || (u.protocol === "http:" && local) ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** This server's signing key, made once and kept beside the other keys, readable by this user only. */
function loadKey(dir: string): { pub: string; seed: string } {
  const file = path.join(dir, "push.key");
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as { pub?: unknown; seed?: unknown };
    if (typeof j.pub === "string" && typeof j.seed === "string") return { pub: j.pub, seed: j.seed };
  } catch (e) {
    // none yet, or not one of ours: make a new one (phones take a new ticket when the public half changes); a file we may not read stays an error
    if (!(e instanceof SyntaxError) && (e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const pair = ed25519Pair();
  fs.writeFileSync(file, JSON.stringify(pair), { mode: 0o600 });
  return pair;
}

/** iv (12) | ciphertext | tag (16): what CryptoKit's AES.GCM.SealedBox(combined:) reads. The ticket is bound in, so a packet made for one phone does not open as another's. */
function lock(key: Buffer, ticket: string, words: Record<string, unknown>): string {
  let text = Buffer.from(JSON.stringify(words));
  const size = SIZES.find((s) => s >= text.length);
  if (!size) throw new Error("the notice is too long to send");
  text = Buffer.concat([text, Buffer.alloc(size - text.length, " ")]);
  const box = aesWrap(key, text, `vyre-push-v1\n${ticket}`);
  return Buffer.concat([box.iv, box.ct, box.tag].map((p) => Buffer.from(p, "base64url"))).toString("base64url");
}

export function createPushService(o: { url: string; dir: string; fetch?: typeof fetch; now?: () => number; retryMs?: number[] }): PushService {
  const now = o.now ?? (() => realClock.now());
  const fetcher = o.fetch ?? fetch;
  const waits = o.retryMs ?? RETRY_MS;
  const timers = new Set<Timer>();
  const key = loadKey(o.dir);

  const post = async (fields: Record<string, unknown>): Promise<"ok" | "gone" | "slow"> => {
    // made again for every try: the service takes a nonce once and a message for five minutes
    const message = JSON.stringify({ ...fields, at: now(), nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64url") });
    const signature = ed25519Sign(key.seed, Buffer.from(`vyre-push-v1\n/v1/send\n${message}`));
    const res = await fetcher(`${o.url}/v1/send`, { method: "POST", body: JSON.stringify({ message, signature }), redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (res.status === 429) return "slow";
    if (res.status === 410) return "gone";
    const body = (await res.json().catch(() => ({}))) as { sent?: unknown; dead?: unknown };
    if (res.status === 200 && body.dead === true) return "gone";
    if (res.status === 200 && body.sent === true) return "ok";
    throw new Error(`the push service answered ${res.status}`);
  };

  /** "Slow down" is shared by every server a phone knows, so the notice is tried again later instead of lost. */
  const later = (fields: Record<string, unknown>, tries: number): void => {
    const wait = waits[tries];
    if (wait === undefined) return;
    const t = realClock.setTimer(wait, () => {
      timers.delete(t);
      void post(fields).then((r) => (r === "slow" ? later(fields, tries + 1) : undefined), () => undefined);
    });
    t.unref?.();
    timers.add(t);
  };

  return {
    url: o.url,
    server: key.pub,
    send: async (msg) => {
      const phone = msg.key ? Buffer.from(msg.key, "base64url") : undefined;
      // only an iPhone that gave a key is sent to: there is no way that carries the words unlocked
      if (msg.platform !== "ios" || phone?.length !== 32) throw new Error("this device cannot take a locked notification");
      const words = { v: 1, id: msg.id, title: msg.title, open: msg.deepLink, until: now() + LIVES_MS };
      const fields = {
        ticket: msg.token,
        // no buttons yet: the lock screen's Allow and Deny are a later piece
        kind: "open",
        packet: lock(phone, msg.token, words),
        collapse: hmac(phone, `vyre-push-collapse\n${msg.tag}`),
      };
      const r = await post(fields);
      if (r !== "slow") return r;
      later(fields, 0);
      throw new Error("the push service asked to slow down; it is tried again");
    },
    close: () => {
      for (const t of timers) t.cancel();
      timers.clear();
    },
  };
}
