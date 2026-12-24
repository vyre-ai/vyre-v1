// A certificate authority that lives for one sandbox (S8 secrets at the edge, DESIGN-engine-2.md part 8). The egress proxy uses it to answer TLS itself toward a host that holds a Vault key, so it can
// see the request's headers and put the key in; the sandbox is given the authority's certificate (public) to trust and never its private key. Nothing here is kept on disk by this file: the key
// pair is made in memory, and when the proxy closes the authority is gone, so a certificate it issued is useless after that.
//
// Plain DER, built with node:crypto only (no dependency): an ECDSA P-256 key signs SHA-256. The authority may sign a certificate and nothing else (basicConstraints CA, path length 0, keyUsage keyCertSign);
// a leaf is for one DNS name, for server authentication, valid for a day.
import crypto from "node:crypto";
import tls from "node:tls";
import { realClock } from "../../kernel/src/clock/index.ts";

const len = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  return Buffer.from([0x82, n >> 8, n & 0xff]);
};
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]): Buffer => tlv(0x30, ...p);
const set = (...p: Buffer[]): Buffer => tlv(0x31, ...p);
const int = (b: Buffer): Buffer => {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  const t = b.subarray(i);
  return tlv(0x02, (t[0] as number) & 0x80 ? Buffer.concat([Buffer.from([0]), t]) : t);
};
const smallInt = (n: number): Buffer => int(Buffer.from([n]));
const bool = (v: boolean): Buffer => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const oid = (s: string): Buffer => {
  const n = s.split(".").map(Number);
  const out: number[] = [(n[0] as number) * 40 + (n[1] as number)];
  for (const x of n.slice(2)) {
    const groups: number[] = [x & 0x7f];
    for (let v = x >> 7; v > 0; v >>= 7) groups.unshift((v & 0x7f) | 0x80);
    out.push(...groups);
  }
  return tlv(0x06, Buffer.from(out));
};
const utf8 = (s: string): Buffer => tlv(0x0c, Buffer.from(s, "utf8"));
const octets = (b: Buffer): Buffer => tlv(0x04, b);
const bits = (b: Buffer, unused: number): Buffer => tlv(0x03, Buffer.concat([Buffer.from([unused]), b]));
const utc = (d: Date): Buffer => {
  const p = (n: number): string => String(n).padStart(2, "0");
  return tlv(
    0x17,
    Buffer.from(
      `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`,
    ),
  );
};
const name = (cn: string): Buffer => seq(set(seq(oid("2.5.4.3"), utf8(cn))));
const ext = (id: string, critical: boolean, value: Buffer): Buffer =>
  seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));

const pem = (der: Buffer): string =>
  `-----BEGIN CERTIFICATE-----\n${(der.toString("base64").match(/.{1,64}/g) ?? []).join("\n")}\n-----END CERTIFICATE-----\n`;

const DAY = 86_400_000;
/** A date from a time in ms: the one place this file makes one. */
const at = (t: number): Date => new Date(t);

function certificate(o: {
  serial: Buffer;
  issuer: string;
  subject: string;
  spki: Buffer;
  signer: crypto.KeyObject;
  extensions: Buffer[];
  from: Date;
  to: Date;
}): Buffer {
  const tbs = seq(
    tlv(0xa0, smallInt(2)),
    int(o.serial),
    ECDSA_SHA256,
    name(o.issuer),
    seq(utc(o.from), utc(o.to)),
    name(o.subject),
    o.spki,
    tlv(0xa3, seq(...o.extensions)),
  );
  const sig = crypto.sign("sha256", tbs, o.signer);
  return seq(tbs, ECDSA_SHA256, bits(sig, 0));
}

export interface EdgeCa {
  /** The authority's certificate, PEM: what the sandbox is told to trust. Public. */
  readonly pem: string;
  /** A TLS context that answers as `host`, with a certificate this authority signed. Made once per name. */
  contextFor(host: string): tls.SecureContext;
}

/** Most names this authority keeps a certificate for at once; the least recently used is let go. */
const MAX_LEAVES = 128;
const LEAF_MS = 60 * 60_000;

/**
 * Make an authority for one sandbox. `names` are the host names it may sign for: the certificate carries a critical name constraint limited to them, so a sandbox that trusts it trusts it for those names
 * and no others. `now` is for tests.
 */
export function createEdgeCa(
  label = "Vyre sandbox",
  now: () => number = () => realClock.now(),
  names: readonly string[] = [],
): EdgeCa {
  return buildEdgeCa(label, now, names, {});
}

/** For a test that must see the certificate's own constraint enforced by a client: an authority that signs for any name. No production file imports this (sandbox.secrets-edge.test.ts checks). */
export function createEdgeCaUnguardedForTests(label: string, now: () => number, names: readonly string[]): EdgeCa {
  return buildEdgeCa(label, now, names, { signAnyName: true });
}

function buildEdgeCa(label: string, now: () => number, names: readonly string[], o: { signAnyName?: boolean }): EdgeCa {
  const ca = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const leaf = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const from = at(now() - 5 * 60_000);
  const to = at(now() + 30 * DAY);
  const issuer = `${label} edge ${crypto.randomBytes(4).toString("hex")}`;
  const caDer = certificate({
    serial: crypto.randomBytes(16),
    issuer,
    subject: issuer,
    spki: ca.publicKey.export({ type: "spki", format: "der" }) as Buffer,
    signer: ca.privateKey,
    from,
    to,
    extensions: [
      ext("2.5.29.19", true, seq(bool(true), smallInt(0))), // basicConstraints: a CA that may sign leaves only
      ext("2.5.29.15", true, bits(Buffer.from([0x04]), 2)), // keyUsage: keyCertSign
      // nameConstraints: permitted DNS names only these (a dNSName constraint covers the name and what is under it)
      ...(names.length > 0
        ? [
            ext(
              "2.5.29.30",
              true,
              seq(tlv(0xa0, ...names.map((n) => seq(tlv(0x82, Buffer.from(n.toLowerCase(), "ascii")))))),
            ),
          ]
        : []),
    ],
  });
  const leafSpki = leaf.publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const leafKey = leaf.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const contexts = new Map<string, { ctx: tls.SecureContext; at: number }>();
  return {
    pem: pem(caDer),
    contextFor(host: string): tls.SecureContext {
      const h = host.toLowerCase();
      const have = contexts.get(h);
      if (have && now() - have.at < LEAF_MS / 2) {
        contexts.delete(h);
        contexts.set(h, have); // most recently used last
        return have.ctx;
      }
      if (
        o.signAnyName !== true &&
        names.length > 0 &&
        !names.some((n) => h === n.toLowerCase() || h.endsWith(`.${n.toLowerCase()}`))
      )
        throw new Error("not a name this authority signs for");
      if (!/^[a-z0-9.-]{1,253}$/.test(h)) throw new Error("not a host name");
      const der = certificate({
        serial: crypto.randomBytes(16),
        issuer,
        subject: h,
        spki: leafSpki,
        signer: ca.privateKey,
        from: at(now() - 5 * 60_000),
        to: at(Math.min(now() + LEAF_MS, to.getTime())),
        extensions: [
          ext("2.5.29.19", true, seq()), // basicConstraints: not a CA
          ext("2.5.29.15", true, bits(Buffer.from([0x80]), 7)), // keyUsage: digitalSignature
          ext("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))), // serverAuth
          ext("2.5.29.17", false, seq(tlv(0x82, Buffer.from(h, "ascii")))), // subjectAltName: this name only
        ],
      });
      const ctx = tls.createSecureContext({ key: leafKey, cert: pem(der) });
      contexts.set(h, { ctx, at: now() });
      if (contexts.size > MAX_LEAVES) contexts.delete(contexts.keys().next().value as string);
      return ctx;
    },
  };
}
