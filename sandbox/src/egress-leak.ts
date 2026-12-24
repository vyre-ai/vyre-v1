// Reading an answer for the key (K4): the spellings a value can take, and a stream that fails before the bytes that complete one are passed. A second line; the first is where the key may go (egress-secrets.ts).
import { Transform } from "node:stream";

// ---- reading an answer for the key ----------------------------------------------------------------------------------------------------------------

const b64Parts = (value: Buffer, url: boolean): string[] => {
  // the key inside a longer base64 text starts at any of three alignments; only the characters that the neighbouring bytes do not touch are kept
  const out: string[] = [];
  for (const k of [0, 1, 2]) {
    let s = Buffer.concat([Buffer.alloc(k), value])
      .toString(url ? "base64url" : "base64")
      .replace(/=+$/, "");
    s = s.slice(k === 0 ? 0 : k === 1 ? 2 : 3, Math.max(0, s.length - 2));
    out.push(s);
  }
  return out;
};

/** The ways a value can be written in an answer, lower case (answers are read without regard to case): as is, hex, base64 and base64url at each alignment, percent-encoded, JSON, HTML-escaped. */
export function leakForms(v: string): Buffer[] {
  const raw = Buffer.from(v, "latin1");
  const html = v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  const pct = [...raw].map((b) => `%${b.toString(16).padStart(2, "0")}`).join("");
  const hex = raw.toString("hex");
  const jsonU = [...v].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
  const entity = [...v].map((c) => (/[A-Za-z0-9]/.test(c) ? c : `&#x${c.charCodeAt(0).toString(16)};`)).join("");
  const all = [
    v,
    hex,
    ...b64Parts(Buffer.from(hex, "latin1"), false),
    jsonU,
    v.replace(/\//g, "\\/"),
    entity,
    ...b64Parts(raw, false),
    ...b64Parts(raw, true),
    encodeURIComponent(v),
    encodeURIComponent(encodeURIComponent(v)),
    Buffer.from(v, "utf16le").toString("latin1"),
    Buffer.from(v, "utf16le").toString("base64"),
    pct,
    JSON.stringify(v).slice(1, -1),
    html,
  ];
  const seen = new Set<string>();
  const out: Buffer[] = [];
  for (const f of all) {
    const l = f.toLowerCase();
    if (l.length < 6 || seen.has(l)) continue;
    seen.add(l);
    out.push(Buffer.from(l, "latin1"));
  }
  return out;
}

const lower = (b: Buffer): Buffer => Buffer.from(b.toString("latin1").toLowerCase(), "latin1");
/** The same bytes with line breaks and spaces taken out, for base64 that a server wrapped at 76 characters. */
const unwrapped = (b: Buffer): Buffer => Buffer.from(b.toString("latin1").replace(/[\r\n \t]+/g, ""), "latin1");

export class LeakError extends Error {
  constructor() {
    super("The host returned the key; the answer was withheld.");
    this.name = "LeakError";
  }
}

export interface LeakGuard {
  /** True when the text holds the value in any spelling. */
  has(text: string): boolean;
  /** A stream that passes bytes through and fails with LeakError, before the bytes that complete the value are passed, when the value appears. A window spans chunk boundaries. */
  stream(): Transform;
}

export function leakGuard(values: readonly string[]): LeakGuard {
  const needles = values.flatMap(leakForms);
  const hit = (b: Buffer): boolean =>
    needles.some((n) => b.includes(n)) || (b.includes(0x0a) && needles.some((n) => unwrapped(b).includes(n)));
  const hold = Math.max(0, ...needles.map((n) => n.length)) - 1;
  return {
    has: (text) => hit(lower(Buffer.from(text, "latin1"))),
    stream() {
      let pending: Buffer = Buffer.alloc(0);
      return new Transform({
        transform(chunk: Buffer, _enc, cb) {
          const all = Buffer.concat([pending, chunk]);
          const low = lower(all);
          if (hit(low)) return cb(new LeakError());
          // only a tail that could be the start of a spelling is held back, so a stream is not delayed by the length of a key
          let keep = 0;
          // a wrapped base64 value can start a line before its end: a tail that looks like the start of one is held a little longer
          const room = Math.ceil(hold * 1.1) + 4;
          for (let k = Math.min(all.length, room); k > 0 && keep === 0; k--)
            if (needles.some((n) => n.length > k && low.subarray(low.length - k).equals(n.subarray(0, k)))) keep = k;
          pending = all.subarray(all.length - keep);
          cb(null, all.subarray(0, all.length - keep));
        },
        flush(cb) {
          if (hit(lower(pending))) return cb(new LeakError());
          cb(null, pending);
        },
      });
    },
  };
}
