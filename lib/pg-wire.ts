// The Postgres wire protocol, version 3, as bytes: the messages the client sends, the ones it reads, and the password proofs. No sockets here (lib/pg-client.ts).
import { createHash, createHmac, pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

export class PgError extends Error {
  /** SQLSTATE, when the server said it. */
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "PgError";
    if (code !== undefined) this.code = code;
  }
}

export interface PgColumn { name: string; typeOid: number }

export const MAX_BYTES = 16 * 1024 * 1024;

const int16 = (n: number): Buffer => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const int32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const cstr = (s: string): Buffer => {
  if (s.includes("\0")) throw new PgError("Text sent to the database cannot contain a zero byte.");
  return Buffer.from(s + "\0");
};
const message = (type: string, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), int32(body.length + 4), body]);
};

export const SSL_REQUEST: Buffer = Buffer.concat([int32(8), int32(80877103)]);
export const TERMINATE: Buffer = message("X");
export const COPY_REFUSED: Buffer = Buffer.concat([message("f", cstr("COPY is not supported")), message("S")]);

export function startupMessage(params: Record<string, string>): Buffer {
  const body = Buffer.concat([int32(196608), ...Object.entries(params).flatMap(([k, v]) => [cstr(k), cstr(v)]), Buffer.from([0])]);
  return Buffer.concat([int32(body.length + 4), body]);
}

/** Parse, Bind, Describe, Execute, Sync: one statement, values beside the SQL and never inside it, everything as text. */
export function queryMessages(sql: string, params: readonly (string | null)[], rowLimit: number): Buffer {
  if (params.length > 65535) throw new PgError("A query can take at most 65535 values.");
  const values = params.map((p) => {
    if (p === null) return int32(-1);
    const bytes = Buffer.from(p);
    return Buffer.concat([int32(bytes.length), bytes]);
  });
  return Buffer.concat([
    message("P", cstr(""), cstr(sql), int16(0)),
    message("B", cstr(""), cstr(""), int16(0), int16(params.length), ...values, int16(0)),
    message("D", Buffer.from("P"), cstr("")),
    message("E", cstr(""), int32(rowLimit)),
    message("S"),
  ]);
}

/** Cuts the byte stream into messages. */
export class Framer {
  private chunks: Buffer[] = [];
  private size = 0;
  private need = 5;

  push(chunk: Buffer): { type: string; body: Buffer }[] {
    this.chunks.push(chunk);
    this.size += chunk.length;
    if (this.size < this.need) return [];
    let buf = Buffer.concat(this.chunks, this.size);
    const out: { type: string; body: Buffer }[] = [];
    this.need = 5;
    while (buf.length >= 5) {
      const length = buf.readInt32BE(1);
      if (length < 4 || length > MAX_BYTES) throw new PgError("The database sent more than 16 MB in one piece, or something that is not Postgres.");
      if (buf.length < length + 1) { this.need = length + 1; break; }
      out.push({ type: String.fromCharCode(buf.readUInt8(0)), body: buf.subarray(5, length + 1) });
      buf = buf.subarray(length + 1);
    }
    this.chunks = [buf];
    this.size = buf.length;
    return out;
  }
}

function readString(body: Buffer, from: number): [string, number] {
  const end = body.indexOf(0, from);
  if (end < 0) throw new PgError("The database sent a reply this client cannot read.");
  return [body.toString("utf8", from, end), end + 1];
}

export function serverError(body: Buffer): { code: string; text: string; fatal: boolean } {
  const fields = new Map<string, string>();
  let at = 0;
  while (at < body.length && body[at] !== 0) {
    const key = String.fromCharCode(body.readUInt8(at));
    const [value, next] = readString(body, at + 1);
    fields.set(key, value);
    at = next;
  }
  const severity = fields.get("V") ?? fields.get("S");
  return { code: fields.get("C") ?? "", text: fields.get("M") ?? "The database reported an error.", fatal: severity === "FATAL" || severity === "PANIC" };
}

export function rowDescription(body: Buffer): PgColumn[] {
  const columns: PgColumn[] = [];
  let at = 2;
  for (let i = body.readUInt16BE(0); i > 0; i--) {
    const [name, next] = readString(body, at);
    columns.push({ name, typeOid: body.readUInt32BE(next + 6) });
    at = next + 18;
  }
  return columns;
}

export function dataRow(body: Buffer): (string | null)[] {
  const row: (string | null)[] = [];
  let at = 2;
  for (let i = body.readUInt16BE(0); i > 0; i--) {
    const length = body.readInt32BE(at);
    at += 4;
    if (length < 0) row.push(null);
    else {
      if (at + length > body.length) throw new PgError("The database sent a reply this client cannot read.");
      row.push(body.toString("utf8", at, at + length));
      at += length;
    }
  }
  return row;
}

/** The number at the end of "INSERT 0 3", "UPDATE 2", "SELECT 4"; 0 for tags without one. */
export function affectedRows(body: Buffer): number {
  const found = / (\d+)$/.exec(readString(body, 0)[0]);
  return found ? Number(found[1]) : 0;
}

export function md5Password(user: string, password: string, salt: Buffer): Buffer {
  const md5 = (data: Buffer): string => createHash("md5").update(data).digest("hex");
  const inner = md5(Buffer.from(password + user));
  return message("p", cstr("md5" + md5(Buffer.concat([Buffer.from(inner), salt]))));
}

export const cleartextPassword = (password: string): Buffer => message("p", cstr(password));

const derive = promisify(pbkdf2);
const hmac = (key: Buffer, data: string): Buffer => createHmac("sha256", key).update(data).digest();
// The part of SASLprep (RFC 4013) that changes real passwords: odd spaces become spaces, invisible joiners go, then NFKC. Plain ASCII is untouched.
const prepared = (password: string): string =>
  password.replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ").replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]/g, "").normalize("NFKC");

/** One SCRAM-SHA-256 exchange (RFC 5802, no channel binding). The server must prove at the end that it knows the password too. */
export class Scram {
  private readonly nonce = randomBytes(18).toString("base64");
  private readonly password: string;
  private signature: Buffer | null = null;
  private answered = false;
  proven = false;

  constructor(password: string) { this.password = password; }

  first(mechanisms: Buffer): Buffer {
    if (!mechanisms.toString().split("\0").includes("SCRAM-SHA-256")) throw new PgError("The database asks for a sign-in method this client does not support.");
    const data = Buffer.from(`n,,n=,r=${this.nonce}`);
    return message("p", cstr("SCRAM-SHA-256"), int32(data.length), data);
  }

  async reply(serverFirst: string): Promise<Buffer> {
    const found = /^r=([^,]+),s=([A-Za-z0-9+/=]+),i=(\d+)(?:,|$)/.exec(serverFirst);
    const [, nonce = "", salt = "", count = ""] = found ?? [];
    const rounds = Number(count);
    if (this.answered || !nonce.startsWith(this.nonce) || nonce.length === this.nonce.length || rounds < 1 || rounds > 1_000_000)
      throw new PgError("The database sent a sign-in challenge this client will not answer.");
    this.answered = true;
    const salted = await derive(prepared(this.password), Buffer.from(salt, "base64"), rounds, 32, "sha256");
    const clientKey = hmac(salted, "Client Key");
    const without = `c=biws,r=${nonce}`;
    const signed = `n=,r=${this.nonce},${serverFirst},${without}`;
    const mask = hmac(createHash("sha256").update(clientKey).digest(), signed);
    const proof = Buffer.from(clientKey.map((v, i) => v ^ (mask[i] ?? 0)));
    this.signature = hmac(hmac(salted, "Server Key"), signed);
    return message("p", Buffer.from(`${without},p=${proof.toString("base64")}`));
  }

  verify(serverFinal: string): void {
    const given = Buffer.from(/^v=([A-Za-z0-9+/=]+)/.exec(serverFinal)?.[1] ?? "", "base64");
    if (!this.signature || given.length !== this.signature.length || !timingSafeEqual(given, this.signature))
      throw new PgError("The database could not prove it knows the password, so the connection was dropped.");
    this.proven = true;
  }
}
