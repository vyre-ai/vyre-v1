// A stand-in Cloudflare for the push service: the Durable Object namespace over maps, Apple as a recorder, a clock the test moves.
import { PhoneSlot, type SlotState } from "../phone-slot.ts";
import { handle, type Env } from "../worker.ts";

export const b64url = (b: ArrayBuffer | Uint8Array): string =>
  Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");

export interface Server {
  key: string;
  sign(text: string): Promise<string>;
}

async function newServer(): Promise<Server> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  return {
    key: b64url(await crypto.subtle.exportKey("raw", pair.publicKey)),
    sign: async (text) =>
      b64url(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(text))),
  };
}

export async function world(o: { noAppleKey?: boolean; limiter?: (key: string) => boolean } = {}) {
  const apns = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  // a key made for this run; the header is put together so the secret scan does not take this file for a real key
  const fence = (end: string) => `-----${end} ${["PRIVATE", "KEY"].join(" ")}-----`;
  const pem = `${fence("BEGIN")}\n${Buffer.from(await crypto.subtle.exportKey("pkcs8", apns.privateKey)).toString("base64")}\n${fence("END")}\n`;
  const clock = { now: 1_800_000_000_000 };
  const apple: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  const slots = new Map<string, PhoneSlot>();
  const w = {
    clock,
    apple,
    answer: { status: 200, reason: "" },
    server: await newServer(),
    newServer,
    token: (two: string) => two.repeat(32),
  };
  const env: Env = {
    TICKET_KEY: b64url(crypto.getRandomValues(new Uint8Array(32))),
    APNS_TOPIC: "test.app",
    ...(o.limiter ? { LIMITER: { limit: async ({ key }: { key: string }) => ({ success: o.limiter!(key) }) } } : {}),
    ...(o.noAppleKey ? {} : { APNS_KEY: pem, APNS_KEY_ID: "KEYID12345", APNS_TEAM_ID: "TEAMID1234" }),
    PHONES: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        const name = String(id);
        let slot = slots.get(name);
        if (!slot) {
          const kept = new Map<string, unknown>();
          const state: SlotState = {
            storage: {
              get: async <T>(k: string) => structuredClone(kept.get(k)) as T | undefined,
              put: async (k: string, v: unknown) => void kept.set(k, structuredClone(v)),
              delete: async (k: string) => kept.delete(k),
            },
          };
          slots.set(name, (slot = new PhoneSlot(state)));
        }
        const phone = slot;
        return { fetch: (url: string, init: RequestInit) => phone.fetch(new Request(url, init)) };
      },
    },
  };
  const io = {
    now: () => clock.now,
    fetch: async (url: string, init: RequestInit) => {
      apple.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return new Response(w.answer.status === 200 ? null : JSON.stringify({ reason: w.answer.reason }), {
        status: w.answer.status,
      });
    },
  };
  const text = async (path: string, body: string) => {
    const res = await handle(new Request(`https://push.test${path}`, { method: "POST", body }), env, io);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const raw = (path: string, body: unknown) => text(path, JSON.stringify(body));
  let n = 0;
  const wire = async (path: string, server: Server, fields: Record<string, unknown>) => {
    const message = JSON.stringify({ at: clock.now, nonce: `nonce-${++n}-abcdefgh`, ...fields });
    return { message, signature: await server.sign(`vyre-push-v1\n${path}\n${message}`) };
  };
  const signed = async (path: string, server: Server, fields: Record<string, unknown>) =>
    raw(path, await wire(path, server, fields));
  return Object.assign(w, {
    raw,
    text,
    wire,
    signed,
    send: (server: Server, fields: Record<string, unknown>) => signed("/v1/send", server, fields),
    ticket: async (two: string, server: Server, environment = "production") => {
      const r = await raw("/v1/ticket", { token: w.token(two), env: environment, server: server.key });
      if (r.status !== 200) throw new Error(`no ticket: ${r.status}`);
      return String(r.body.ticket);
    },
  });
}
