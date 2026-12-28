// Reads a backup the server's command made (vyre-server backup: a gzip of a tar) from start to end, piece by piece, so its size never matters to memory.
import { createReadStream } from "node:fs";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

const BLOCK = 512;
const SQLITE = "SQLite format 3\0";
/** What a Space can not be put back without. */
const NEEDED = ["space/events.db", "space/modules.db"];
/** A long name or size comes in a small entry of its own; a bigger one is not from the server's command. */
const MAX_NOTE = 65_536;

const text = (b: Buffer, from: number, to: number): string => b.toString("utf8", from, to).replace(/\0.*$/s, "");

function sizeOf(head: Buffer): number {
  // sizes of 8 GB and more may be written as a plain number with the first bit set
  if (head[124]! & 0x80) return Number(head.readBigUInt64BE(128));
  const n = Number.parseInt(text(head, 124, 136).trim() || "0", 8);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("the archive names a size that is not a number");
  return n;
}

function checkSum(head: Buffer): void {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : head[i]!;
  if (sum !== Number.parseInt(text(head, 148, 156).trim(), 8)) throw new Error("the archive is damaged");
}

/** The records of a pax entry: "<length> <key>=<value>\n", the length counted in bytes. */
function paxOf(b: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  for (let at = 0; at < b.length; ) {
    const space = b.indexOf(0x20, at);
    const n = space < 0 ? 0 : Number(b.toString("utf8", at, space));
    if (!Number.isInteger(n) || n <= space - at || at + n > b.length) throw new Error("the archive is damaged");
    const line = b.toString("utf8", space + 1, at + n - 1);
    const eq = line.indexOf("=");
    out.set(line.slice(0, eq), line.slice(eq + 1));
    at += n;
  }
  return out;
}

/** Takes the tar in any pieces and remembers only the header it is in and the first bytes of the entry. */
class TarLook extends Writable {
  readonly databases = new Set<string>();
  ended = false;
  private head = Buffer.alloc(BLOCK);
  private have = 0;
  private left = 0;
  private pad = 0;
  private name = "";
  private kind = "";
  private kept: Buffer[] = [];
  private want = 0;
  private next = new Map<string, string>();

  override _write(chunk: Buffer, _enc: BufferEncoding, done: (e?: Error) => void): void {
    try {
      this.take(chunk);
      done();
    } catch (e) {
      done(e as Error);
    }
  }

  private take(chunk: Buffer): void {
    for (let at = 0; at < chunk.length && !this.ended; ) {
      if (this.left > 0) {
        const n = Math.min(this.left, chunk.length - at);
        if (this.want > 0) {
          const part = Buffer.from(chunk.subarray(at, at + Math.min(n, this.want)));
          this.kept.push(part);
          this.want -= part.length;
        }
        this.left -= n;
        at += n;
        if (this.left === 0) this.entryDone();
      } else if (this.pad > 0) {
        const n = Math.min(this.pad, chunk.length - at);
        this.pad -= n;
        at += n;
      } else {
        const n = Math.min(BLOCK - this.have, chunk.length - at);
        chunk.copy(this.head, this.have, at, at + n);
        this.have += n;
        at += n;
        if (this.have === BLOCK) this.entry();
      }
    }
  }

  private entry(): void {
    this.have = 0;
    const h = this.head;
    if (h.every((x) => x === 0)) {
      this.ended = true;
      return;
    }
    checkSum(h);
    this.kind = String.fromCharCode(h[156]!);
    const note = this.kind === "x" || this.kind === "L";
    const prefix = h.toString("latin1", 257, 263) === "ustar\0" ? text(h, 345, 500) : "";
    const short = text(h, 0, 100);
    this.name = note ? "" : (this.next.get("path") ?? (prefix ? `${prefix}/${short}` : short));
    const size = note ? sizeOf(h) : Number(this.next.get("size") ?? sizeOf(h));
    if (!Number.isSafeInteger(size) || size < 0 || (note && size > MAX_NOTE)) throw new Error("the archive is damaged");
    if (!note) this.next.clear();
    this.left = size;
    this.pad = (BLOCK - (size % BLOCK)) % BLOCK;
    this.kept = [];
    this.want = note ? size : NEEDED.includes(this.name) ? SQLITE.length : 0;
  }

  private entryDone(): void {
    const b = Buffer.concat(this.kept);
    this.kept = [];
    if (this.kind === "x") for (const [k, v] of paxOf(b)) this.next.set(k, v);
    else if (this.kind === "L") this.next.set("path", text(b, 0, b.length));
    else if ((this.kind === "0" || this.kind === "\0") && b.toString("latin1") === SQLITE) this.databases.add(this.name);
  }
}

/** Is this file whole to its last byte, and are the Space's databases in it? Never throws: a file that can not be read is not a backup. */
export async function holdsSpace(file: string): Promise<boolean> {
  const look = new TarLook();
  try {
    await pipeline(createReadStream(file), createGunzip(), look);
  } catch {
    return false;
  }
  return look.ended && NEEDED.every((n) => look.databases.has(n));
}
