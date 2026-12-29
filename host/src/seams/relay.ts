// The node side of the relay (P-L7b_16, ADR 0026, spec Networking): a Space on someone's own computer, behind NAT, keeps ONE outbound connection to a relay and answers the devices the relay hands it.
//
// Control socket  GET <relay>/v1/box?route=<id>: the relay sends a challenge, the node signs "vyre-relay-box-v1\n<route>\n<challenge>" with its Ed25519 route key (route id = first 26 base32
//                 characters of sha256 of the public key), the relay answers `ready` with a ticket and lists the device connections already waiting. A text "ping" every few seconds gets a
//                 "pong"; two unanswered pings end the socket. Reconnects back off from 1 s to 5 minutes.
// Data socket     for each `open` the relay sends, GET <relay>/v1/box?route=<id>&c=<conn>&t=<ticket>: the first binary message is the device's Noise IK handshake (Noise_IK_25519_AESGCM_SHA256,
//                 prologue "vyre-relay-v1\n<route>", the node's static X25519 key is the key a device pins), then every message is one AES-GCM frame [type u8][stream u32][payload]
//                 (1 head, 2 data, 3 end, 4 reset, 5 ping, 6 pong), the same framing as relay/client/channel.js.
// Streams         a head {method, path, headers} is one HTTP request to this daemon's own gateway on loopback; a head {ws: path, headers} is one WebSocket (the live socket). The node adds no
//                 authority of its own: every request carries the device's bearer token, and the gateway checks it exactly as it does for a direct connection.
// Public path     a visitor's `/p/*` request at <name>.vyre.run has no device and no Noise session. It reaches this node on the control socket as `p.req` (head), `p.body` (chunks), and the answer goes back as
//                 `p.res`, `p.data`, `p.end`, or `p.err`: base64 in JSON, one request at a time per id. servePublic hands it to the daemon's own gateway, which serves only forms and sites there.
// Invites        a person invited to a Space reached at a phone address has no box key and no session. The invite link's fragment carries a key of its own, derived from the box key and that invite's
//                 code hash (inviteKeyOf), never the box key. The node answers a device hello under that key only while the invite is open, and a channel opened that way reaches the join page and its two
//                 calls, nothing else (inviteScopeOk). A successful members.accept on it carries the box key back inside the channel (x-vyre-box), so the new member's browser pins it and moves over.
// The relay learns the public route key, route id, timing and sizes. It never holds a key that opens a frame.
// The public path is the exception, by design: those requests are public, so the relay sees them in the clear.
//
// Layer rules: host never imports relay/ (the relay client is a device-side package), and B3 keeps node:crypto out of the host. Key making, X25519 and the Ed25519 signature come from the kernel's seal
// primitives; the Noise composition (HKDF chain, symmetric state, counter nonces) and AES-GCM are here, on WebCrypto. test/relay.box.test.mjs checks the port against relay/client's own Initiator: same handshake hash, ciphers
// that open each other's frames.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { PROOF_HEADER, proofFor } from "./visitor-proof.ts";
import { FORWARD_HEADERS, isLoopbackIp } from "../daemon/proxy-trust.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";
import type { Clock } from "../../../kernel/src/clock/index.ts";
import { ed25519Pair, ed25519Sign, x25519Pair, x25519Public, x25519Shared } from "../../../kernel/src/seal/index.ts";

const subtle = globalThis.crypto.subtle;
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const fromUtf8 = (b: Uint8Array): string => new TextDecoder().decode(b);
const EMPTY = new Uint8Array(0);
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const b64u = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
const fromB64u = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64url"));
const isZero = (b: Uint8Array): boolean => b.every((x) => x === 0);

// ---- keys

const B32 = "abcdefghijklmnopqrstuvwxyz234567";

export function base32(buf: Uint8Array): string {
  let out = "",
    value = 0,
    bits = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** The route id: the first 26 base32 characters (130 bits) of sha256 of the Ed25519 route key. */
export async function routeIdOf(pub: Uint8Array): Promise<string> {
  return base32(new Uint8Array(await subtle.digest("SHA-256", pub))).slice(0, 26);
}

/** Both keys come from the kernel's seal primitives (x25519Pair, ed25519Pair); this file only keeps them. Seeds are base64url, the public halves raw. */
export interface Keys {
  routeSeed: string;
  routePub: Uint8Array;
  boxPriv: string;
  boxPub: Uint8Array;
}

/** The route key (signs the relay's challenge) and the box key (the static Noise key devices pin), made once and kept beside the seal key, readable by this user only. */
export function loadRelayKeys(dir: string): Keys {
  const file = path.join(dir, "relay.key");
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as {
      routeSeed?: string;
      routePub?: string;
      boxPriv?: string;
      boxPub?: string;
    };
    if (
      typeof j.routeSeed === "string" &&
      typeof j.routePub === "string" &&
      typeof j.boxPriv === "string" &&
      typeof j.boxPub === "string"
    ) {
      return { routeSeed: j.routeSeed, routePub: fromB64u(j.routePub), boxPriv: j.boxPriv, boxPub: fromB64u(j.boxPub) };
    }
  } catch {
    /* none yet, or unreadable: make new ones */
  }
  const route = ed25519Pair(),
    box = x25519Pair();
  fs.writeFileSync(
    file,
    JSON.stringify({ v: 2, routeSeed: route.seed, routePub: route.pub, boxPriv: box.priv, boxPub: box.pub }),
    { mode: 0o600 },
  );
  return { routeSeed: route.seed, routePub: fromB64u(route.pub), boxPriv: box.priv, boxPub: fromB64u(box.pub) };
}

/** The key an invite link carries in place of the box key: X25519, its private half HMAC-SHA256(box private key, "vyre-invite-v1\n" + the invite's code hash). Stored nowhere; a used, revoked or
 *  expired invite's hash is no longer offered, so its key opens nothing. */
export async function inviteKeyOf(boxPriv: string, codeHash: string): Promise<{ priv: string; pub: string }> {
  const priv = b64u(await hmac(fromB64u(boxPriv), utf8(`vyre-invite-v1\n${codeHash}`)));
  return { priv, pub: x25519Public(priv) };
}

/** The most invites a hello is tried against, newest first: one Diffie-Hellman each, so a stranger's hello costs a bounded amount. */
export const INVITE_TRIES = 200;

// ---- Noise_IK_25519_AESGCM_SHA256, responder side (revision 34)

const PROTOCOL = "Noise_IK_25519_AESGCM_SHA256";
const DHLEN = 32,
  TAGLEN = 16;
const MAX_NONCE = 2 ** 32;
const REKEY_NONCE = new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255]);

const sha256 = async (b: Uint8Array): Promise<Uint8Array> => new Uint8Array(await subtle.digest("SHA-256", b));
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", k, data));
}
async function hkdf2(ck: Uint8Array, ikm: Uint8Array): Promise<[Uint8Array, Uint8Array]> {
  const temp = await hmac(ck, ikm);
  const o1 = await hmac(temp, new Uint8Array([1]));
  const o2 = await hmac(temp, concat(o1, new Uint8Array([2])));
  return [o1, o2];
}
/** X25519 through the kernel's primitive; an all-zero result (a low-order key) is refused, as on the device. */
function dh(privB64: string, pub: Uint8Array): Uint8Array {
  if (pub.length !== DHLEN) throw new Error("an X25519 public key is 32 bytes");
  let out: Uint8Array;
  try {
    out = new Uint8Array(x25519Shared(privB64, b64u(pub)));
  } catch {
    throw new Error("invalid peer key");
  }
  if (isZero(out)) throw new Error("invalid peer key");
  return out;
}
const nonceOf = (n: number): Uint8Array => {
  const iv = new Uint8Array(12);
  const v = new DataView(iv.buffer);
  v.setUint32(4, Math.floor(n / 2 ** 32));
  v.setUint32(8, n >>> 0);
  return iv;
};

export class CipherState {
  n = 0;
  private k: CryptoKey | null;
  constructor(k: CryptoKey | null = null) {
    this.k = k;
  }
  static async of(raw: Uint8Array): Promise<CipherState> {
    return new CipherState(await subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]));
  }
  async encrypt(ad: Uint8Array, pt: Uint8Array): Promise<Uint8Array> {
    if (this.k === null) return pt.slice();
    if (this.n >= MAX_NONCE) throw new Error("channel exhausted");
    return new Uint8Array(
      await subtle.encrypt({ name: "AES-GCM", iv: nonceOf(this.n++), additionalData: ad, tagLength: 128 }, this.k, pt),
    );
  }
  async decrypt(ad: Uint8Array, ct: Uint8Array): Promise<Uint8Array> {
    if (this.k === null) return ct.slice();
    if (this.n >= MAX_NONCE || ct.length < TAGLEN) throw new Error("decrypt failed");
    let out: Uint8Array;
    try {
      out = new Uint8Array(
        await subtle.decrypt({ name: "AES-GCM", iv: nonceOf(this.n), additionalData: ad, tagLength: 128 }, this.k, ct),
      );
    } catch {
      throw new Error("decrypt failed");
    }
    this.n++;
    return out;
  }
  /** REKEY (spec 11.3): the next key is the first 32 bytes of the encryption of 32 zeros under nonce 2^64-1. */
  async rekey(): Promise<void> {
    if (this.k === null) return;
    const out = new Uint8Array(
      await subtle.encrypt(
        { name: "AES-GCM", iv: REKEY_NONCE, additionalData: EMPTY, tagLength: 128 },
        this.k,
        new Uint8Array(32),
      ),
    );
    this.k = await subtle.importKey("raw", out.slice(0, 32), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  }
}

class SymmetricState {
  h: Uint8Array = EMPTY;
  ck: Uint8Array = EMPTY;
  cs = new CipherState();
  async init(): Promise<void> {
    const name = utf8(PROTOCOL);
    this.h = name.length <= 32 ? concat(name, new Uint8Array(32 - name.length)) : await sha256(name);
    this.ck = this.h.slice();
  }
  async mixKey(ikm: Uint8Array): Promise<void> {
    const [ck, k] = await hkdf2(this.ck, ikm);
    this.ck = ck;
    this.cs = await CipherState.of(k);
  }
  async mixHash(data: Uint8Array): Promise<void> {
    this.h = await sha256(concat(this.h, data));
  }
  async encryptAndHash(pt: Uint8Array): Promise<Uint8Array> {
    const ct = await this.cs.encrypt(this.h, pt);
    await this.mixHash(ct);
    return ct;
  }
  async decryptAndHash(ct: Uint8Array): Promise<Uint8Array> {
    const pt = await this.cs.decrypt(this.h, ct);
    await this.mixHash(ct);
    return pt;
  }
  async split(): Promise<[CipherState, CipherState]> {
    const [k1, k2] = await hkdf2(this.ck, EMPTY);
    return [await CipherState.of(k1), await CipherState.of(k2)];
  }
}

/** The box's half: -> e, es, s, ss  then  <- e, ee, se. */
export class Responder {
  private ss = new SymmetricState();
  private re: Uint8Array = EMPTY;
  rs: Uint8Array = EMPTY;
  send: CipherState | null = null;
  recv: CipherState | null = null;
  /** the Noise handshake hash after the second message: both ends hold the same value (the channel binding) */
  hash: Uint8Array = EMPTY;
  private s: { priv: string; pub: Uint8Array };
  private prologue: Uint8Array;
  constructor(s: { priv: string; pub: Uint8Array }, prologue: Uint8Array) {
    this.s = s;
    this.prologue = prologue;
  }
  async readMessage(message: Uint8Array): Promise<Uint8Array> {
    if (message.length < DHLEN + DHLEN + TAGLEN + TAGLEN) throw new Error("handshake message too short");
    const ss = this.ss;
    await ss.init();
    await ss.mixHash(this.prologue);
    await ss.mixHash(this.s.pub);
    this.re = message.slice(0, DHLEN);
    await ss.mixHash(this.re);
    await ss.mixKey(dh(this.s.priv, this.re));
    this.rs = await ss.decryptAndHash(message.subarray(DHLEN, DHLEN + DHLEN + TAGLEN));
    await ss.mixKey(dh(this.s.priv, this.rs));
    return ss.decryptAndHash(message.subarray(DHLEN + DHLEN + TAGLEN));
  }
  async writeMessage(payload: Uint8Array): Promise<Uint8Array> {
    const ss = this.ss;
    const e = x25519Pair();
    const epub = fromB64u(e.pub);
    await ss.mixHash(epub);
    await ss.mixKey(dh(e.priv, this.re));
    await ss.mixKey(dh(e.priv, this.rs));
    const out = concat(epub, await ss.encryptAndHash(payload));
    const [c1, c2] = await ss.split();
    this.recv = c1;
    this.send = c2;
    this.hash = ss.h;
    return out;
  }
}

/** The device's half, for a Space computer that reaches another computer of the same Space through the relay (host/src/peers/link.ts): -> e, es, s, ss  then  <- e, ee, se.
 *  The same composition as relay/client/noise.js's Initiator; test/peers.link.test.mjs checks that each opens the other's channel. */
export class Initiator {
  private ss = new SymmetricState();
  private e: { priv: string; pub: Uint8Array } | null = null;
  send: CipherState | null = null;
  recv: CipherState | null = null;
  hash: Uint8Array = EMPTY;
  private s: { priv: string; pub: Uint8Array };
  private rs: Uint8Array;
  private prologue: Uint8Array;
  constructor(s: { priv: string; pub: Uint8Array }, rs: Uint8Array, prologue: Uint8Array) {
    if (rs.length !== DHLEN) throw new Error("the responder's static key is 32 bytes");
    this.s = s;
    this.rs = rs.slice();
    this.prologue = prologue;
  }
  async writeMessage(payload: Uint8Array): Promise<Uint8Array> {
    const ss = this.ss;
    await ss.init();
    await ss.mixHash(this.prologue);
    await ss.mixHash(this.rs);
    const e = x25519Pair();
    this.e = { priv: e.priv, pub: fromB64u(e.pub) };
    await ss.mixHash(this.e.pub);
    await ss.mixKey(dh(this.e.priv, this.rs));
    const sct = await ss.encryptAndHash(this.s.pub);
    await ss.mixKey(dh(this.s.priv, this.rs));
    return concat(this.e.pub, sct, await ss.encryptAndHash(payload));
  }
  async readMessage(message: Uint8Array): Promise<Uint8Array> {
    if (!this.e) throw new Error("handshake out of order");
    if (message.length < DHLEN + TAGLEN) throw new Error("handshake message too short");
    const ss = this.ss;
    const re = message.slice(0, DHLEN);
    await ss.mixHash(re);
    await ss.mixKey(dh(this.e.priv, re));
    await ss.mixKey(dh(this.s.priv, re));
    const payload = await ss.decryptAndHash(message.subarray(DHLEN));
    const [c1, c2] = await ss.split();
    this.send = c1;
    this.recv = c2;
    this.hash = ss.h;
    return payload;
  }
}

// ---- the channel

const FRAME = { head: 1, data: 2, end: 3, reset: 4, ping: 5, pong: 6 } as const;
const CHUNK = 64 * 1024;
const REKEY_EVERY = 2 ** 20;
const MAX_AGE = 24 * 60 * 60 * 1000;
const MAX_STREAMS = 64;
const MAX_BODY = 32 * 1024 * 1024;
const MAX_WS_MESSAGE = 1 << 20;

export interface Stream {
  id: number;
  head: Record<string, unknown>;
  body: Uint8Array[];
  bodyBytes: number;
  ended: boolean;
  onData?: (c: Uint8Array) => void;
  onEnd?: () => void;
  onReset?: () => void;
  abort?: AbortController;
  ws?: WebSocket;
}

export class Channel {
  private txq: Promise<void> = Promise.resolve();
  private rxq: Promise<void> = Promise.resolve();
  readonly streams = new Map<number, Stream>();
  closed = false;
  private opened = Date.now();
  private transport: { send(b: Uint8Array): void; close(code: number, reason: string): void };
  private tx: CipherState;
  private rx: CipherState;
  private onstream: (s: Stream, ch: Channel) => void;
  constructor(
    transport: { send(b: Uint8Array): void; close(code: number, reason: string): void },
    tx: CipherState,
    rx: CipherState,
    onstream: (s: Stream, ch: Channel) => void,
  ) {
    this.transport = transport;
    this.tx = tx;
    this.rx = rx;
    this.onstream = onstream;
  }
  frame(type: number, id: number, payload: Uint8Array = EMPTY): void {
    if (this.closed) return;
    if (Date.now() - this.opened > MAX_AGE) {
      this.close(1000, "session too old");
      return;
    }
    const pt = new Uint8Array(5 + payload.length);
    pt[0] = type;
    new DataView(pt.buffer).setUint32(1, id);
    pt.set(payload, 5);
    this.txq = this.txq
      .then(async () => {
        if (this.closed) return;
        const ct = await this.tx.encrypt(EMPTY, pt);
        if (this.tx.n % REKEY_EVERY === 0) await this.tx.rekey();
        if (!this.closed) this.transport.send(ct);
      })
      .catch((e: unknown) => this.close(1011, String((e as Error)?.message ?? e)));
  }
  receive(bytes: Uint8Array): void {
    const b = bytes.slice();
    this.rxq = this.rxq.then(
      () => this.take(b),
      () => {},
    );
  }
  private async take(bytes: Uint8Array): Promise<void> {
    if (this.closed) return;
    let pt: Uint8Array;
    try {
      pt = await this.rx.decrypt(EMPTY, bytes);
    } catch {
      this.close(4400, "decrypt failed");
      return;
    }
    if (this.rx.n % REKEY_EVERY === 0) await this.rx.rekey();
    if (this.closed) return;
    if (pt.length < 5) {
      this.close(4400, "short frame");
      return;
    }
    const type = pt[0]!,
      id = new DataView(pt.buffer, pt.byteOffset).getUint32(1),
      payload = pt.subarray(5);
    if (id === 0) {
      if (type === FRAME.ping) this.frame(FRAME.pong, 0, payload.slice());
      return;
    }
    let s = this.streams.get(id);
    if (!s) {
      if (type !== FRAME.head || id % 2 === 0 || this.streams.size >= MAX_STREAMS) {
        if (type === FRAME.head) this.frame(FRAME.reset, id, utf8("busy"));
        return;
      }
      let head: unknown;
      try {
        head = JSON.parse(fromUtf8(payload));
      } catch {
        this.frame(FRAME.reset, id, utf8("bad head"));
        return;
      }
      if (typeof head !== "object" || head === null || Array.isArray(head)) {
        this.frame(FRAME.reset, id, utf8("bad head"));
        return;
      }
      s = { id, head: head as Record<string, unknown>, body: [], bodyBytes: 0, ended: false };
      this.streams.set(id, s);
      this.onstream(s, this);
      return;
    }
    if (type === FRAME.data) {
      if (s.onData) s.onData(payload.slice());
      else {
        s.bodyBytes += payload.length;
        if (s.bodyBytes > MAX_BODY) {
          this.reset(s, "too big");
          return;
        }
        s.body.push(payload.slice());
      }
    } else if (type === FRAME.end) {
      s.ended = true;
      s.onEnd?.();
    } else if (type === FRAME.reset) {
      this.streams.delete(id);
      s.abort?.abort();
      s.ws?.close();
      s.onReset?.();
    }
  }
  respond(s: Stream, head: Record<string, unknown>): void {
    this.frame(FRAME.head, s.id, utf8(JSON.stringify(head)));
  }
  write(s: Stream, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i += CHUNK) this.frame(FRAME.data, s.id, bytes.subarray(i, i + CHUNK));
  }
  end(s: Stream): void {
    this.frame(FRAME.end, s.id);
    this.streams.delete(s.id);
  }
  reset(s: Stream, reason: string): void {
    this.frame(FRAME.reset, s.id, utf8(reason));
    this.streams.delete(s.id);
    s.abort?.abort();
    s.ws?.close();
  }
  close(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const s of this.streams.values()) {
      s.abort?.abort();
      try {
        s.ws?.close();
      } catch {
        /* already closed */
      }
      s.onReset?.();
    }
    this.streams.clear();
    try {
      this.transport.close(code, reason);
    } catch {
      /* already closed */
    }
  }
}

// ---- serving a stream from the local gateway

const HOP = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "upgrade",
  "keep-alive",
  "te",
  "trailer",
  "proxy-authorization",
  "proxy-connection",
]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

/**
 * Headers that say who is calling or how they arrived, or that this server itself vouches with. A visitor on a relay name writes their own request head, so none of these may come from it: the daemon
 * believes them on the loopback hop this request arrives on (proxy-trust.ts, visitor-proof.ts, the relay marker), and a forged one would pick the visitor's own sign-in bucket or claim https. The seam adds
 * only what it knows itself, after this.
 *
 * Why a deny list and not an allow list: this one function also carries a hosted site's or service's own requests (servePublic with `a` or `s`) and any client's headers through the sealed channel; what a
 * hosted app or a third-party client sends is open-ended, so an allow list would break them. The deny list has two locks that do not depend on remembering a name: CALLER_HEADERS is the list proxy-trust.ts
 * itself reads (a header added there is removed here with it), and the patterns below take whole families (x-forwarded-*, cf-*, the headers the server vouches with). Anything else the daemon might one day
 * believe from loopback must be added to proxy-trust.ts's list, which a test in relay.forged.test.ts holds to this seam.
 */
const CALLER_HEADERS: ReadonlySet<string> = new Set(FORWARD_HEADERS);
const VOUCHED =
  /^(x-forwarded-|x-vyre-(?:remote|visitor|via|box|user|public-)|x-original-|x-cluster-|cf-|fastly-|x-real-ip$|forwarded$|true-client-ip$|x-client-ip$|client-ip$|via$)/;

function cleanHeaders(h: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof h !== "object" || h === null) return out;
  for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
    const name = k.toLowerCase();
    if (
      typeof v === "string" &&
      !HOP.has(name) &&
      !VOUCHED.test(name) &&
      !CALLER_HEADERS.has(name) &&
      /^[a-z0-9-]{1,64}$/.test(name)
    )
      out[name] = v;
  }
  out["x-vyre-via"] = "relay";
  return out;
}

/** The device's address as the relay saw it, or nothing. Never this computer's own: the relay does not get to say a stranger sits at it. */
const relayedIp = (ip: unknown): string | null =>
  typeof ip === "string" && /^[0-9A-Fa-f:.]{2,45}$/.test(ip) && !isLoopbackIp(ip) ? ip : null;

/** Bytes of a response body in one control-socket message; base64 of this stays under the relay's frame limit. */
const PUBLIC_CHUNK = 384 * 1024;
const PUBLIC_MS = 30_000;
const DOOR_MS = 120_000;
const PUBLIC_METHODS = new Set(["GET", "HEAD", "POST"]);
/** A service host (lib/service-host.ts) is an app: every method a browser uses, and a wait as long as the door's. */
const SERVICE_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const SERVICE_MS = 120_000;
const DOOR_METHODS = new Set(["GET", "HEAD", "POST", "DELETE", "OPTIONS"]);
/** The door for outside agents: /mcp and the addresses an MCP client signs in through (relay/worker/phone.js DOOR). The same list on both sides of the relay. */
const DOOR =
  /^\/(?:mcp|oauth\/(?:authorize|register|token|wait)|\.well-known\/oauth-(?:protected-resource(?:\/mcp)?|authorization-server))(?:\?|$)/;

export const doorPath = (p: string): boolean => DOOR.test(p) && p.length <= 4096;

/**
 * A web request trigger through the relay: POST /hooks/automation/<id>/<secret>, that exact shape and nothing near it (no query, no other /hooks path). The same pattern as relay/worker/phone.js HOOK
 * and host/src/routes/webhooks.ts AUTOMATION_PATH. Limits on this side, before the daemon's own route: a body of 1 MB at most, 120 a minute for the Space and 30 a minute for one hook (the route then
 * holds its own 60 a minute per hook; see RELAY_HOOKS for the accepted and refused counts). A rate limit is a 429 with Retry-After; every other refusal is the bare 404 the route gives for a hook that does not exist, and the path (it carries
 * the secret) is never logged here.
 */
const HOOK = /^\/hooks\/automation\/aut_[a-z0-9]{1,64}\/[A-Za-z0-9_-]{8,200}$/;
export const hookPath = (p: string): boolean => HOOK.test(p);
export const RELAY_HOOKS = Object.freeze({
  maxBody: 1024 * 1024,
  perMinute: 120,
  perHookPerMinute: 30,
  perVisitorPerMinute: 20,
  refusedPerVisitor: 20,
});
/**
 * Two counts a minute, the same numbers as on the relay: ACCEPTED (the daemon answered 200) for the Space, one hook, and one visitor on one hook; REFUSED (anything else) for one visitor across
 * the Space, after which that visitor gets 429 for every id until the minute ends (no answer tells a real id from a made-up one). Every map is cleared each minute; accepted maps grow only on a
 * 200 (at most 120 entries), the refusal map only on a request let through.
 */
const hookWindow = {
  at: 0,
  n: 0,
  per: new Map<string, number>(),
  pair: new Map<string, number>(),
  refused: new Map<string, number>(),
};
const fresh = (now: number): typeof hookWindow => {
  if (now - hookWindow.at >= 60_000) {
    hookWindow.at = now;
    hookWindow.n = 0;
    hookWindow.per.clear();
    hookWindow.pair.clear();
    hookWindow.refused.clear();
  }
  return hookWindow;
};
/** May this visitor post to this hook now. */
export function relayHookOpen(id: string, ip: string, now = Date.now()): boolean {
  const w = fresh(now),
    pk = `${ip}|${id}`;
  if (
    w.n >= RELAY_HOOKS.perMinute ||
    (w.per.get(id) ?? 0) >= RELAY_HOOKS.perHookPerMinute ||
    (w.pair.get(pk) ?? 0) >= RELAY_HOOKS.perVisitorPerMinute
  )
    return false;
  return (w.refused.get(ip) ?? 0) < RELAY_HOOKS.refusedPerVisitor;
}
/** Count one answered request: accepted (200) or refused (anything but a rate limit). */
export function relayHookAnswered(id: string, ip: string, status: number, now = Date.now()): void {
  const w = fresh(now),
    pk = `${ip}|${id}`;
  if (status === 200) {
    w.n += 1;
    w.per.set(id, (w.per.get(id) ?? 0) + 1);
    w.pair.set(pk, (w.pair.get(pk) ?? 0) + 1);
  } else if (status !== 429) w.refused.set(ip, (w.refused.get(ip) ?? 0) + 1);
}
/** For tests: a fresh minute. */
export function resetRelayHooks(): void {
  hookWindow.at = 0;
  fresh(Date.now());
  hookWindow.at = 0;
}

/** Only the public path and the door for outside agents, in plain form, ever leave this function for the gateway: never a session, and never another address on the daemon. */
export function publicPathOk(p: string): boolean {
  if (doorPath(p) || hookPath(p)) return true;
  if (!/^\/p(\/|$)/.test(p) || p.length > 4096) return false;
  const bare = p.split("?")[0] as string;
  return !/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(bare) && !/%2f|%5c|\\/i.test(bare);
}

/**
 * The artifact host's paths (host/src/routes/artifact-host.ts): the one-time code /x/<code> and an artifact's own address /sit_.../. They are served only for a request the relay marks as the artifact host's
 * (`a`: the Worker sets it for the <name>-a.vyre.run hostname and for nothing else), never on the app's origin.
 */
export function artifactPathOk(p: string): boolean {
  if (p.length > 4096 || !/^\/(x\/[0-9a-f]{48}\/?|sit_[a-z0-9]{1,64}(\/|$))/.test(p)) return false;
  const bare = p.split("?")[0] as string;
  return !/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(bare) && !/%2f|%5c|\\/i.test(bare);
}

/**
 * A service host's paths: any path of the app (the daemon's service route asks for the session on every one of them). Only a request the relay marks as the service host's (`s`, set for the
 * <tok>-<name>-s.vyre.run hostname and nothing else) is let through, and never a path that climbs out of the app's own tree.
 */
export function servicePathOk(p: string): boolean {
  if (p.length > 8192 || !p.startsWith("/") || p.startsWith("//")) return false;
  const bare = p.split("?")[0] as string;
  return !/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(bare) && !/%2f|%5c|\\/i.test(bare);
}

/**
 * What a visitor request is to the box, from the relay's `p.req` message: the request line, the headers the relay passed, and the marks it sets for the artifact host (`a`) and the service host (`s`) with the host
 * name each was asked on. Nothing else of the message is taken, and no mark is taken from a message that has no host name to go with it.
 */
export function publicHeadOf(id: string, m: Record<string, unknown>) {
  const host = typeof m["host"] === "string" ? m["host"] : undefined;
  return {
    id,
    method: String(m["method"]),
    path: String(m["path"]),
    ip: String(m["ip"] ?? ""),
    headers: m["headers"],
    ...(host !== undefined && m["a"] === true ? { a: true } : {}),
    ...(host !== undefined && m["s"] === true ? { s: true } : {}),
    ...(host !== undefined ? { host } : {}),
  };
}

/** One visitor request: to the daemon's own gateway on loopback, with no Cookie and no Authorization whatever the relay sent (an outside agent's token on /mcp alone is the exception: it is that request's whole point), and the answer back over the control socket. */
export function servePublic(
  send: (m: unknown) => void,
  m: {
    id: string;
    method: string;
    path: string;
    ip: string;
    headers: unknown;
    /** the artifact host's request: its own paths, with its own cookie going in and its Set-Cookie coming out, and its host name */ a?: unknown;
    /** a service host's request (lib/service-host.ts): every path, the app's own cookies both ways, and its host name */ s?: unknown;
    host?: unknown;
  },
  body: Uint8Array,
  localPort: number,
): void {
  const fail = (status: number): void => {
    send({ t: "p.res", id: m.id, status, headers: {} });
    send({ t: "p.end", id: m.id });
  };
  if (typeof m.path === "string" && m.path.startsWith("/hooks/")) {
    serveHook(send, m, body, localPort);
    return;
  }
  const door = doorPath(m.path);
  // the artifact host is a different origin from the app: only its own request carries a cookie, and only for its own paths; every other request is cookie-free as ever
  const art = m.a === true && typeof m.host === "string" && /^[a-z0-9.-]{3,253}$/.test(m.host);
  const svc = !art && m.s === true && typeof m.host === "string" && /^[a-z0-9.-]{3,253}$/.test(m.host);
  const methods = svc ? SERVICE_METHODS : door ? DOOR_METHODS : PUBLIC_METHODS;
  const pathOk = svc ? servicePathOk(m.path) : art ? artifactPathOk(m.path) : publicPathOk(m.path);
  if (!methods.has(m.method) || !pathOk) {
    fail(400);
    return;
  }
  const headers = cleanHeaders(m.headers);
  if (art || svc) headers["host"] = m.host as string;
  else delete headers["cookie"];
  if (m.path.split("?")[0] !== "/mcp") delete headers["authorization"];
  headers["x-vyre-visitor"] = m.ip.slice(0, 64);
  headers[PROOF_HEADER] = proofFor(headers["x-vyre-visitor"]);
  if (body.length) headers["content-length"] = String(body.length);
  const req = http.request(
    {
      host: "127.0.0.1",
      port: localPort,
      method: m.method,
      path: m.path,
      headers,
      timeout: svc ? SERVICE_MS : door ? DOOR_MS : PUBLIC_MS,
    },
    (res) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") out[k] = v;
      if (art && res.headers["set-cookie"]?.[0]) out["set-cookie"] = res.headers["set-cookie"][0]; // the artifact session, for the artifact host only
      // a service sets as many cookies as its app does: all of them go back, as a list (the relay checks each one before the browser sees it)
      const cookies = svc ? (res.headers["set-cookie"] ?? []).slice(0, 20) : [];
      send({
        t: "p.res",
        id: m.id,
        status: res.statusCode ?? 502,
        headers: out,
        ...(cookies.length ? { cookies } : {}),
      });
      res.on("data", (c: Buffer) => {
        for (let at = 0; at < c.length; at += PUBLIC_CHUNK)
          send({ t: "p.data", id: m.id, b: c.subarray(at, at + PUBLIC_CHUNK).toString("base64") });
      });
      res.on("end", () => send({ t: "p.end", id: m.id }));
      res.on("error", () => send({ t: "p.err", id: m.id }));
    },
  );
  req.on("timeout", () => req.destroy(new Error("timed out")));
  req.on("error", () => send({ t: "p.err", id: m.id }));
  req.end(body.length ? Buffer.from(body) : undefined);
}

/** A relayed web request trigger (see HOOK): only POST, only the exact shape, only content-type and an idempotency key go in, no visitor header of any kind; only a 200 comes back as it is,
 *  everything else is the same bare 404. */
function serveHook(
  send: (m: unknown) => void,
  m: { id: string; method: string; path: string; ip?: string; headers: unknown },
  body: Uint8Array,
  localPort: number,
): void {
  const notFound = (): void => {
    send({ t: "p.res", id: m.id, status: 404, headers: {} });
    send({ t: "p.end", id: m.id });
  };
  if (m.method !== "POST" || !hookPath(m.path) || body.length > RELAY_HOOKS.maxBody) {
    notFound();
    return;
  }
  const id = m.path.split("/")[3] as string;
  const ip = typeof m.ip === "string" ? m.ip : "";
  // a rate limit is a 429 (the relay passes it on with Retry-After); it says nothing about whether the id or secret is valid
  if (!relayHookOpen(id, ip)) {
    send({ t: "p.res", id: m.id, status: 429, headers: { "retry-after": "60" } });
    send({ t: "p.end", id: m.id });
    return;
  }
  const given = (typeof m.headers === "object" && m.headers !== null ? m.headers : {}) as Record<string, unknown>;
  const headers: Record<string, string> = { "x-vyre-via": "relay", "content-length": String(body.length) };
  // the visitor's address as the relay saw it (cf-connecting-ip), as the one forwarded entry: the daemon's per-source limits then count each visitor, not the whole relay as 127.0.0.1, so one
  // stranger's wrong guesses cannot block every hook of the Space. sourceOf trusts the last forwarded entry only on a loopback connection, which this one is.
  const from = relayedIp(m.ip);
  if (from) headers["x-forwarded-for"] = from;
  const type = given["content-type"];
  if (typeof type === "string" && type.length <= 200) headers["content-type"] = type;
  const key = given["idempotency-key"];
  if (typeof key === "string" && key.length <= 200 && /^[\x21-\x7e]+$/.test(key)) headers["idempotency-key"] = key;
  const req = http.request(
    { host: "127.0.0.1", port: localPort, method: "POST", path: m.path, headers, timeout: PUBLIC_MS },
    (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size <= 4096) chunks.push(c);
      });
      res.on("end", () => {
        relayHookAnswered(id, ip, res.statusCode ?? 0);
        if (res.statusCode === 429) {
          send({ t: "p.res", id: m.id, status: 429, headers: { "retry-after": "60" } });
          send({ t: "p.end", id: m.id });
          return;
        }
        if (res.statusCode !== 200) {
          notFound();
          return;
        }
        send({ t: "p.res", id: m.id, status: 200, headers: { "content-type": "application/json" } });
        send({ t: "p.data", id: m.id, b: Buffer.from('{"accepted":true}').toString("base64") });
        send({ t: "p.end", id: m.id });
      });
      res.on("error", () => notFound());
    },
  );
  req.on("timeout", () => req.destroy(new Error("timed out")));
  req.on("error", () => {
    relayHookAnswered(id, ip, 0);
    notFound();
  });
  req.end(body.length ? Buffer.from(body) : undefined);
}

/** The join page's calls and the ask-to-join page's: everything else needs a session, which an invite channel never carries. Each still needs its own live code. */
const INVITE_CALLS = new Set(["/v1/members/invites/preview", "/v1/members/accept", "/v1/members/join_link/preview", "/v1/members/join_link/request"]);

/** What a channel opened with an invite key may ask for: the app's own files and the join's two signed-out calls. No live socket, nothing that reads or writes the Space. */
export function inviteScopeOk(method: string, path: string): boolean {
  if (path.length > 1024) return false;
  const bare = path.split("?")[0] as string;
  if (/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(bare) || /%2f|%5c|\\/i.test(bare)) return false;
  if (method === "POST") return INVITE_CALLS.has(bare);
  if (method !== "GET" && method !== "HEAD") return false;
  if (bare === "/" || bare === "/healthz" || /^\/join(\/request)?(\/[A-Za-z0-9-]{1,32})?\/?$/.test(bare)) return true;
  if (/^\/(_expo|assets)\/[A-Za-z0-9._~@%+=\/-]{1,900}$/.test(bare)) return true;
  return /^\/[A-Za-z0-9._-]{1,128}\.(ico|png|svg|webmanifest|json|js|css|txt|ttf|woff2?)$/.test(bare);
}

/** A channel a device opened with an invite key: open while that invite is, and the box key it may hand over once the person has joined. */
export interface InviteScope {
  open(): boolean;
  boxKey: string;
}

const refuseInvite = (s: Stream, ch: Channel): void => {
  ch.respond(s, { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  ch.write(
    s,
    utf8(
      JSON.stringify({
        error: {
          code: "auth.invalid_code",
          message: "This invite link opens only the join page, and only while the invite is open.",
        },
      }),
    ),
  );
  ch.end(s);
};

/** Exported for the test that drives it with a stand-in channel. */
export function serveStream(s: Stream, ch: Channel, localPort: number, scope: InviteScope | null = null, ip: string | null = null): void {
  const path0 =
    typeof s.head["ws"] === "string" ? s.head["ws"] : typeof s.head["path"] === "string" ? s.head["path"] : "";
  if (!path0.startsWith("/") || path0.startsWith("//") || path0.length > 4096) {
    ch.reset(s, "bad path");
    return;
  }
  const headers = cleanHeaders(s.head["headers"]);
  if (ip) headers["x-forwarded-for"] = ip; // what the relay saw, never what the device wrote
  if (scope) {
    // signed out by construction: whatever the device sends, no session crosses an invite channel
    delete headers["authorization"];
    delete headers["cookie"];
    const m0 = typeof s.head["ws"] === "string" ? "WS" : String(s.head["method"] ?? "GET").toUpperCase();
    if (!scope.open() || !inviteScopeOk(m0, path0)) {
      refuseInvite(s, ch);
      return;
    }
  }
  if (typeof s.head["ws"] === "string") {
    // the live socket: data frames are [1 text | 2 binary][message], one message per frame
    const WS = globalThis.WebSocket as unknown as new (url: string, init?: unknown) => WebSocket;
    let ws: WebSocket;
    try {
      ws = new WS(`ws://127.0.0.1:${localPort}${path0}`, { headers });
    } catch {
      ch.reset(s, "refused");
      return;
    }
    ws.binaryType = "arraybuffer";
    s.ws = ws;
    ws.onopen = () => ch.respond(s, { status: 101 });
    ws.onmessage = (e: MessageEvent) => {
      const m =
        typeof e.data === "string"
          ? concat(new Uint8Array([1]), utf8(e.data))
          : concat(new Uint8Array([2]), new Uint8Array(e.data as ArrayBuffer));
      if (m.length + 5 + TAGLEN > 1 << 20) {
        // 1009 is a code only a server may send: Node's WebSocket refuses it from a client with a throw, which escaped this handler and ended the
        // whole daemon (17 Nov 2026, a firm's server restarted on every reconnect of a browser on its vyre.run address). 4009 is ours to use.
        try {
          ws.close(4009, "too big");
        } catch {
          /* closed already */
        }
        // the stream is reset, not ended: an end looks like the server's own clean close and the device would reconnect from the same cursor to the same message for ever
        if (ch.streams.has(s.id)) ch.reset(s, "too big");
        return;
      }
      ch.frame(FRAME.data, s.id, m);
    };
    ws.onerror = () => {
      if (ws.readyState !== 1) {
        ch.respond(s, { status: 502 });
        ch.end(s);
      }
    };
    ws.onclose = () => {
      if (ch.streams.has(s.id)) ch.end(s);
    };
    s.onData = (c) => {
      if (c.length < 1 || c.length > MAX_WS_MESSAGE || ws.readyState !== 1) return;
      ws.send(c[0] === 1 ? fromUtf8(c.subarray(1)) : c.subarray(1));
    };
    s.onEnd = () => {
      try {
        ws.close(1000);
      } catch {
        /* closed */
      }
    };
    s.onReset = () => {
      try {
        ws.close();
      } catch {
        /* closed */
      }
    };
    return;
  }
  const method = String(s.head["method"] ?? "GET").toUpperCase();
  if (!METHODS.has(method)) {
    ch.reset(s, "bad method");
    return;
  }
  const run = async (): Promise<void> => {
    s.abort = new AbortController();
    const body = method === "GET" || method === "HEAD" ? undefined : concat(...s.body);
    let res: Response;
    try {
      res = await fetch(`http://127.0.0.1:${localPort}${path0}`, {
        method,
        headers,
        ...(body && body.length ? { body } : {}),
        signal: s.abort.signal,
        redirect: "manual",
      });
    } catch {
      if (ch.streams.has(s.id)) {
        ch.respond(s, { status: 502, headers: {} });
        ch.end(s);
      }
      return;
    }
    const rh: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      if (!HOP.has(k)) rh[k] = v;
    });
    // the person has joined: the box key travels back inside the channel the invite key opened, so their browser can pin it and leave the invite channel behind
    delete rh["x-vyre-box"];
    if (scope && method === "POST" && path0.split("?")[0] === "/v1/members/accept" && res.status === 200)
      rh["x-vyre-box"] = scope.boxKey;
    ch.respond(s, { status: res.status, headers: rh });
    if (res.body) {
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!ch.streams.has(s.id)) {
            await reader.cancel();
            return;
          }
          ch.write(s, value);
        }
      } catch {
        /* the device went away or the gateway closed */
      }
    }
    if (ch.streams.has(s.id)) ch.end(s);
  };
  if (s.ended) void run();
  else
    s.onEnd = () => {
      void run();
    };
}

// ---- the link

export type RelayState = "healthy" | "degraded" | "down";
export interface RelayBoxOptions {
  /** the relay's base URL, wss://relay.vyre.run (https:// is read as wss://) */
  relayUrl: string;
  /** the data directory; relay.key lives here */
  dataDir: string;
  /** the daemon's own gateway port on loopback */
  localPort: () => number;
  /** the link changed: connected (healthy), or not (down), with the last round trip */
  onState: (s: { state: RelayState; rttMs?: number; at: number }) => void;
  log?: (m: string) => void;
  pingMs?: number;
  /** Tests: the clock a sleep of the computer is seen by, and how often it is looked at. */
  clock?: Clock;
  lookMs?: number;
  /** Tests: the WebSocket class the links use (default: the platform's). */
  WebSocket?: typeof WebSocket;
  /** The code hashes of the invites open right now, newest first. A device hello under one of their keys opens an invite channel (inviteKeyOf, inviteScopeOk). */
  invites?: () => readonly string[];
  /** Sign in by name (host/src/peers): a new computer asked the relay about a name this box watches. `s` is that computer's one-time secret. */
  onSigninAsk?: (loc: string, s: string) => void;
}
/** The relay's answer to a phone-address message: `{ t: "host", op, status, name?, label? }` with the fields it knows. */
export interface HostReply {
  op: string;
  status: string;
  name?: string;
  label?: string;
  slug?: string;
}
export interface RelayBox {
  /** the route id, once the keys are loaded */
  ready: Promise<{ route: string; deviceUrl: string; boxKey: string }>;
  /** The phone address (<name>.vyre.run) this box holds at the relay, over the authenticated control link. Each call waits for the link and for the relay's answer; a link that does not come up answers "unavailable". */
  host: {
    claim(name: string, label: string): Promise<HostReply>;
    /** Register `<name>-<slug>` as a short name of this Space for a service site: "claimed", "taken" (that label is a claimed name or another Space's), "invalid", "none" (no name held) or "unavailable". */
    service(slug: string): Promise<HostReply>;
    /** Give the short name back. */
    serviceRelease(slug: string): Promise<HostReply>;
    release(): Promise<HostReply>;
    status(): Promise<HostReply>;
    /** The other computers of the same Personal Space that serve this name (lane l-multidevice): the relay sends a phone to whichever is awake. Only the computer that holds the name may say. */
    members(
      list: readonly { route: string; label: string; kind?: "computer" | "server" }[],
      selfKind?: "computer" | "server",
    ): Promise<HostReply>;
  };
  /** The name locators this box answers sign-in asks for (signin.watch). Sent at once when the link is up, again on every reconnect and every few minutes. */
  watch(locs: readonly string[]): void;
  /** Register a pairing ticket's sealed record under a locator (ADR 0045). 200, 409 (another box registered it first), or "unavailable" when the link is down or the relay says nothing. */
  ticket(t: { loc: string; record: string; mac: string; exp: number }): Promise<200 | 409 | "unavailable">;
  stop(): void;
  readonly open: number;
}

const HOST_WAIT_MS = 15_000;
/** The relay forgets a watch after ten minutes; renew well inside that. */
const WATCH_RENEW_MS = 4 * 60_000;

/** The clock is looked at this often; one that jumped by several looks means the computer slept. */
const LOOK_MS = 5000,
  WAKE_ANSWER_MS = 3000;
const BACKOFF_MIN = 1000,
  BACKOFF_MAX = 5 * 60_000,
  DIAL_MS = 30_000;

export function startRelayBox(o: RelayBoxOptions): RelayBox {
  const log = o.log ?? (() => {});
  const base = o.relayUrl.replace(/^http/, "ws").replace(/\/+$/, "");
  const WS = o.WebSocket ?? WebSocket;
  const pingMs = o.pingMs ?? 20_000;
  let stopped = false;
  let control: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let pinger: ReturnType<typeof setInterval> | null = null;
  let backoff = BACKOFF_MIN;
  let ticket = "";
  let connected = false;
  const clock = o.clock ?? realClock;
  let lastPingAt = 0,
    lastPongAt = 0,
    rtt: number | undefined;
  /** ends the control link of this moment, without waiting for its other end to agree */
  let drop: ((reason: string) => void) | null = null;
  const data = new Map<string, WebSocket>();
  /** phone-address asks waiting for the relay's answer, by op */
  const asking = new Map<string, Array<(r: HostReply) => void>>();
  /** visitor requests whose body is still arriving, by id */
  const publicIn = new Map<
    string,
    { head: { id: string; method: string; path: string; ip: string; headers: unknown }; chunks: Buffer[] }
  >();
  let keys: Keys | null = null;
  let route = "";
  let watched: readonly string[] = [];
  let watchTimer: ReturnType<typeof setInterval> | null = null;
  const registering = new Map<string, Array<(s: 200 | 409) => void>>();
  const sendWatch = (): void => {
    if (!control || control.readyState !== 1 || !connected) return;
    for (const loc of watched) {
      try {
        control.send(JSON.stringify({ t: "signin.watch", loc }));
      } catch {
        /* closing */
      }
    }
  };
  const state = (s: RelayState): void => {
    connected = s === "healthy";
    o.onState({ state: s, ...(rtt !== undefined ? { rttMs: rtt } : {}), at: Date.now() });
  };

  function connect(): void {
    if (stopped || !keys) return;
    const k = keys;
    const ws = new WS(`${base}/v1/box?route=${route}`);
    control = ws;
    let missed = 0,
      settled = false;
    const dial = setTimeout(() => gone(1006, "dial timed out"), DIAL_MS);
    const gone = (code: number, reason: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(dial);
      try {
        ws.close();
      } catch {
        /* closed */
      }
      if (control !== ws) return;
      control = null;
      if (pinger) clearInterval(pinger);
      for (const d of data.values()) {
        try {
          d.close(1000, "relay link ended");
        } catch {
          /* closed */
        }
      }
      data.clear();
      if (connected) log(`relay: control link closed (code ${code}${reason ? `, "${reason.slice(0, 80)}"` : ""})`);
      state("down");
      if (stopped) return;
      // 4409: another process holds this route key (a restored copy): wait the longest rather than take turns replacing each other
      if (code === 4409) backoff = BACKOFF_MAX;
      retry = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, BACKOFF_MAX);
    };
    drop = (reason) => gone(4000, reason);
    ws.onmessage = (e: MessageEvent) => {
      if (typeof e.data !== "string") return;
      if (e.data === "pong") {
        missed = 0;
        lastPongAt = clock.now();
        rtt = lastPongAt - lastPingAt;
        state("healthy");
        return;
      }
      let m: { t?: string; n?: string; ticket?: string; waiting?: unknown; c?: string; ip?: unknown; ips?: Record<string, unknown> | null };
      try {
        m = JSON.parse(e.data) as typeof m;
      } catch {
        return;
      }
      if (m.t === "challenge") {
        const msg = concat(utf8(`vyre-relay-box-v1\n${route}\n`), fromB64u(String(m.n)));
        let sig: string;
        try {
          sig = ed25519Sign(k.routeSeed, msg);
        } catch (err) {
          log(`relay: could not sign the challenge: ${(err as Error).message}`);
          return;
        }
        if (ws === control) ws.send(JSON.stringify({ t: "auth", pub: b64u(k.routePub), sig }));
      } else if (m.t === "ready") {
        clearTimeout(dial);
        ticket = String(m.ticket ?? "");
        backoff = BACKOFF_MIN;
        state("healthy");
        // say which key devices pin for this box, signed with the route key (the relay serves it in the name's info.json; a device with no link checks it and pins it)
        try {
          const boxKey = b64u(k.boxPub);
          const sig = ed25519Sign(k.routeSeed, utf8(`vyre-box-key-v1\n${route}\n${boxKey}`));
          if (ws === control) ws.send(JSON.stringify({ t: "boxkey", box: boxKey, pub: b64u(k.routePub), sig }));
        } catch (err) {
          log(`relay: could not attest the box key: ${(err as Error).message}`);
        }
        if (pinger) clearInterval(pinger);
        pinger = setInterval(() => {
          if (++missed > 2) {
            log("relay: no answer to two pings; reconnecting");
            try {
              ws.close(4000, "stale");
            } catch {
              /* closed */
            }
            return;
          }
          lastPingAt = clock.now();
          try {
            ws.send("ping");
          } catch {
            /* closing */
          }
        }, pingMs);
        pinger.unref?.();
        lastPingAt = clock.now();
        try {
          ws.send("ping");
        } catch {
          /* closing */
        }
        for (const c of Array.isArray(m.waiting) ? m.waiting : []) openData(String(c), m.ips?.[String(c)]);
        sendWatch();
      } else if (m.t === "signin.ask") {
        const a = m as unknown as { loc?: unknown; s?: unknown };
        if (typeof a.loc === "string" && typeof a.s === "string" && watched.includes(a.loc)) {
          try {
            o.onSigninAsk?.(a.loc, a.s);
          } catch {
            /* the asker gets nothing */
          }
        }
      } else if (m.t === "registered") {
        const r = m as unknown as { loc?: unknown; status?: unknown };
        const q = registering.get(String(r.loc));
        const next = q?.shift();
        if (next) next(r.status === 200 ? 200 : 409);
      } else if (m.t === "host") {
        const r = m as unknown as HostReply;
        const waiting = asking.get(String(r.op));
        const next = waiting?.shift();
        if (next)
          next({
            op: String(r.op),
            status: String(r.status),
            ...(typeof r.name === "string" ? { name: r.name } : {}),
            ...(typeof r.label === "string" ? { label: r.label } : {}),
            ...(typeof r.slug === "string" ? { slug: r.slug } : {}),
          });
      } else if (m.t === "p.req" || m.t === "p.body") onPublic(ws, m as unknown as Record<string, unknown>);
      else if (m.t === "open") openData(String(m.c), m.ip);
      else if (m.t === "close") {
        data.get(String(m.c))?.close(1000);
        data.delete(String(m.c));
      }
    };
    ws.onclose = (e: CloseEvent) => gone(e.code, e.reason);
    ws.onerror = () => gone(1006, "could not reach the relay");
  }

  // A computer that slept wakes with a link that is dead and does not know it: the pings would find out after a minute, and a wait that had grown to minutes would go on. A phone is told "asleep" until the
  // link is back, so a clock that jumped asks at once and dials anew.
  const lookMs = o.lookMs ?? LOOK_MS;
  let lookedAt = clock.now();
  const looker = clock.setEvery(lookMs, () => {
    const slept = clock.now() - lookedAt > lookMs * 4;
    lookedAt = clock.now();
    if (slept && !stopped && keys) woke();
  });
  looker.unref?.();
  function woke(): void {
    backoff = BACKOFF_MIN;
    if (!control) {
      if (retry) clearTimeout(retry);
      connect();
      return;
    }
    if (!connected) return drop?.("the computer slept");
    const ws = control;
    const asked = clock.now();
    lastPingAt = asked;
    try {
      ws.send("ping");
    } catch (err) {
      return drop?.(`the link broke in the sleep: ${(err as Error).message}`);
    }
    clock.setTimer(WAKE_ANSWER_MS, () => {
      if (ws === control && lastPongAt < asked) drop?.("no answer after a sleep");
    }).unref?.();
  }

  function onPublic(ws: WebSocket, m: Record<string, unknown>): void {
    const id = String(m["id"]);
    const send = (v: unknown): void => {
      try {
        ws.send(JSON.stringify(v));
      } catch {
        /* the link ended; the relay ends the request */
      }
    };
    if (m["t"] === "p.req") {
      const head = publicHeadOf(id, m);
      if (m["more"] === true) publicIn.set(id, { head, chunks: [] });
      else servePublic(send, head, EMPTY, o.localPort());
      return;
    }
    const open = publicIn.get(id);
    if (!open) return;
    open.chunks.push(Buffer.from(String(m["b"]), "base64"));
    if (m["end"] !== true) return;
    publicIn.delete(id);
    servePublic(send, open.head, new Uint8Array(Buffer.concat(open.chunks)), o.localPort());
  }

  /** A hello that the box key did not open, tried against each open invite's key. */
  async function openInvite(
    k: Keys,
    prologue: Uint8Array,
    bytes: Uint8Array,
  ): Promise<{ hs: Responder; hash: string } | null> {
    for (const hash of (o.invites?.() ?? []).slice(0, INVITE_TRIES)) {
      if (!/^[A-Za-z0-9_+/=-]{16,128}$/.test(hash)) continue;
      const key = await inviteKeyOf(k.boxPriv, hash);
      const hs = new Responder({ priv: key.priv, pub: fromB64u(key.pub) }, prologue);
      try {
        await hs.readMessage(bytes);
        return { hs, hash };
      } catch {
        /* not this one */
      }
    }
    return null;
  }

  function openData(c: string, seen: unknown): void {
    if (stopped || !keys || data.has(c) || !/^[A-Za-z0-9_-]{1,64}$/.test(c)) return;
    const k = keys;
    const ws = new WS(`${base}/v1/box?route=${route}&c=${encodeURIComponent(c)}&t=${encodeURIComponent(ticket)}`);
    ws.binaryType = "arraybuffer";
    data.set(c, ws);
    const transport = {
      send: (b: Uint8Array): void => {
        try {
          ws.send(b);
        } catch {
          /* closing */
        }
      },
      close: (code: number, reason: string): void => {
        try {
          ws.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 4000, reason.slice(0, 120));
        } catch {
          /* closed */
        }
      },
    };
    const prologue = utf8(`vyre-relay-v1\n${route}`);
    let hs = new Responder({ priv: k.boxPriv, pub: k.boxPub }, prologue);
    let channel: Channel | null = null;
    let scope: InviteScope | null = null;
    let started = false;
    let q: Promise<void> = Promise.resolve();
    ws.onmessage = (e: MessageEvent) => {
      if (typeof e.data === "string") return;
      const bytes = new Uint8Array(e.data as ArrayBuffer).slice();
      q = q
        .then(async () => {
          if (channel) {
            channel.receive(bytes);
            return;
          }
          if (started) {
            transport.close(4400, "frame before the handshake finished");
            return;
          }
          started = true;
          try {
            try {
              await hs.readMessage(bytes);
            } catch (e) {
              // the device's hello; who it is, is decided per request by the gateway's own token check
              // not the box key: one of the open invites' keys, or nothing
              const opened = await openInvite(k, prologue, bytes);
              if (!opened) throw e;
              hs = opened.hs;
              const hash = opened.hash;
              scope = { open: () => (o.invites?.() ?? []).includes(hash), boxKey: b64u(k.boxPub) };
            }
            const m2 = await hs.writeMessage(
              utf8(JSON.stringify({ ok: true, v: 1, ...(scope ? { invite: true } : {}) })),
            );
            transport.send(m2);
          } catch {
            transport.close(4401, "refused");
            return;
          }
          const sc = scope;
          channel = new Channel(transport, hs.send!, hs.recv!, (s, ch) => serveStream(s, ch, o.localPort(), sc, relayedIp(seen)));
        })
        .catch(() => {});
    };
    const end = (): void => {
      if (data.get(c) === ws) data.delete(c);
      channel?.close(1000, "relay closed the connection");
    };
    ws.onclose = end;
    ws.onerror = end;
  }

  const ready = (async () => {
    keys = loadRelayKeys(o.dataDir);
    route = await routeIdOf(keys.routePub);
    connect();
    const deviceUrl = `${base}/v1/device?route=${route}#box=${b64u(keys.boxPub)}`;
    return { route, deviceUrl, boxKey: b64u(keys.boxPub) };
  })();
  ready.catch((e: unknown) => log(`relay: could not start: ${(e as Error).message}`));

  /** One phone-address message on the control link, and the relay's one answer. The link may still be coming up (the first dial, a reconnect), so it waits a while for it. */
  function askHost(
    op: "claim" | "release" | "status" | "members" | "service" | "service_release",
    extra: Record<string, unknown>,
  ): Promise<HostReply> {
    const unavailable: HostReply = { op, status: "unavailable" };
    return new Promise((resolve) => {
      let settled = false;
      const done = (r: HostReply): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(poll);
        const q = asking.get(op);
        if (q) {
          const i = q.indexOf(done);
          if (i >= 0) q.splice(i, 1);
        }
        resolve(r);
      };
      const timer = setTimeout(() => done(unavailable), HOST_WAIT_MS);
      let sent = false;
      const trySend = (): void => {
        if (sent || stopped || !control || control.readyState !== 1 || !connected) return;
        sent = true;
        asking.set(op, [...(asking.get(op) ?? []), done]);
        try {
          control.send(JSON.stringify({ t: `host.${op}`, ...extra }));
        } catch {
          done(unavailable);
        }
      };
      const poll = setInterval(trySend, 100);
      poll.unref?.();
      trySend();
    });
  }

  return {
    ready,
    host: {
      claim: (name, label) => askHost("claim", { name, label }),
      service: (slug) => askHost("service", { slug }),
      serviceRelease: (slug) => askHost("service_release", { slug }),
      release: () => askHost("release", {}),
      status: () => askHost("status", {}),
      members: (list, selfKind) =>
        askHost("members", {
          selfKind: selfKind ?? "computer",
          members: list.map((m) => ({
            route: m.route,
            label: m.label,
            ...(m.kind === "server" ? { kind: "server" } : {}),
          })),
        }),
    },
    watch(locs) {
      watched = [...new Set(locs)].filter((l) => /^[A-Za-z0-9_-]{43}$/.test(l)).slice(0, 8);
      sendWatch();
      if (!watchTimer && watched.length) {
        watchTimer = setInterval(sendWatch, WATCH_RENEW_MS);
        watchTimer.unref?.();
      }
    },
    ticket(t) {
      return new Promise((resolve) => {
        if (!control || control.readyState !== 1 || !connected) {
          resolve("unavailable");
          return;
        }
        let settled = false;
        const done = (st: 200 | 409 | "unavailable"): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const q = registering.get(t.loc);
          if (q) {
            const i = q.indexOf(done);
            if (i >= 0) q.splice(i, 1);
            if (!q.length) registering.delete(t.loc);
          }
          resolve(st);
        };
        const timer = setTimeout(() => done("unavailable"), 5_000);
        registering.set(t.loc, [...(registering.get(t.loc) ?? []), done]);
        try {
          control.send(JSON.stringify({ t: "ticket", loc: t.loc, record: t.record, mac: t.mac, exp: t.exp }));
        } catch {
          done("unavailable");
        }
      });
    },
    get open() {
      return data.size;
    },
    stop() {
      stopped = true;
      looker.cancel();
      if (watchTimer) clearInterval(watchTimer);
      if (retry) clearTimeout(retry);
      if (pinger) clearInterval(pinger);
      for (const d of data.values()) {
        try {
          d.close(1000, "node stopping");
        } catch {
          /* closed */
        }
      }
      data.clear();
      try {
        control?.close(1000, "node stopping");
      } catch {
        /* closed */
      }
      control = null;
    },
  };
}
