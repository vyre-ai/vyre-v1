// What a paid API cost, read where a key is used (K9: money is limited and recorded at the edge, not by what the agent says). The price is never the agent's: it is the provider's own figure in its answer when
// it gives one (and only once the run is over, when the process reads it then: a run never read to its end records nothing), else a row of PRICES (a fixed price per request, with where it came from), else nothing is recorded. Only a request whose key the proxy filled, answered 2xx, from a host in the table.
import type { IncomingHttpHeaders } from "node:http";

export interface SpendEntry {
  /** What the money was spent on: the host. */
  tool: string;
  costMicros: number;
  /** True when it is a price from the table, not the provider's own figure. */
  estimated: boolean;
  /** True when the host answered and no figure could be read: the money was spent and its amount is not known. */
  unknown?: boolean;
  /** The provider's own id for the run or the answer. A unique (tool, key) downstream records it once, however often it is read. Absent when the answer names none. */
  key?: string;
  threadId?: string;
  turnId?: string;
}

let spendSink: ((e: SpendEntry) => void | Promise<void>) | null = null;

/** The host installs what records money (engine.spend.record_tool). Null takes it away: nothing is recorded then, and the request is not held up. */
export function setSpendSink(f: ((e: SpendEntry) => void | Promise<void>) | null): void {
  spendSink = f;
}

export async function recordSpend(e: SpendEntry): Promise<void> {
  await spendSink?.(e);
}

export interface Price {
  /** Where the figures come from, in words. */
  source: string;
  /** The provider's documentation that says so. */
  url: string;
  /** The provider's own cost in an answer, in US dollars, or null when this answer has none. */
  reported?: (doc: unknown, headers: IncomingHttpHeaders) => number | null;
  /** The same figure found in text that is not one JSON document (a stream's last events, the end of a long answer): the last match's first group, in US dollars. */
  scan?: RegExp;
  /** What one run or one answer is called by the provider: the key of its record. */
  id?: (doc: unknown) => string | null;
  /** The same in text that is not one JSON document: the first match's first group. */
  idScan?: RegExp;
  /** Is this run over, so its figure is final? Absent: every answer is final. A run still going records nothing yet. */
  done?: (doc: unknown) => boolean;
  /** The same, found in text (a stream, a long answer): the run is over when this matches. */
  finished?: RegExp;
  /** How to ask after a run by its id, with the key: the path of a GET and the headers that carry the key (given the placeholder). Absent: a run is not watched. */
  poll?: (id: string) => { path: string; headers: (placeholder: string) => Record<string, string> };
  /** Does this request spend money (a run start, an actor or task call, a completion)? Only such a request may leave an `unknown` row when its figure cannot be read; a read (a dataset GET, a run list, `/v2/acts`) never does. Absent: no request leaves one. */
  spends?: (r: { method: string; path: string }) => boolean;
  /** A fixed price in millionths of a dollar for a request the provider does not report on. */
  perRequestMicros?: (r: { method: string; path: string }) => number | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const at = (doc: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), doc);

/**
 * The hosts whose use is metered. A host not here records nothing. A row with no `reported` and no `perRequestMicros` would record nothing either; there are no fixed prices yet, because none could be sourced
 * for Instantly, SpyFu and the like (they are plans, not prices per request): add a row with its source when one is.
 */
export const PRICES: Readonly<Record<string, Price>> = {
  "api.apify.com": {
    source: "Apify API v2: a run's own usage in US dollars, data.usageTotalUsd of the run object",
    url: "https://docs.apify.com/api/v2/actor-run-get",
    reported: (doc) => num(at(doc, "data", "usageTotalUsd")),
    // the answer's author chooses this value: only a string is compared, since String() of an object can throw
    done: (doc) => {
      const s = at(doc, "data", "status");
      return typeof s === "string" && ["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(s);
    },
    finished: /"status"\s*:\s*"(?:SUCCEEDED|FAILED|ABORTED|TIMED-OUT)"/,
    // A start or a synchronous call of an actor or a task. A run's own figure can still grow a little after SUCCEEDED (L-5): the first record of (tool, key) wins, a later figure is dropped.
    spends: (r) =>
      r.method === "POST" &&
      /^\/v2\/(?:acts|actor-tasks)\/[^/]+\/(?:runs|run-sync(?:-get-dataset-items)?)\/?$/.test(
        r.path.split("?")[0] ?? "",
      ),
    poll: (id) => ({ path: `/v2/actor-runs/${id}`, headers: (ph) => ({ authorization: `Bearer ${ph}` }) }),
    idScan: /"data"\s*:\s*\{\s*"id"\s*:\s*"([A-Za-z0-9]+)"/,
    scan: /"usageTotalUsd"\s*:\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/g,
    id: (doc) => (typeof at(doc, "data", "id") === "string" ? (at(doc, "data", "id") as string) : null),
  },
  "api.perplexity.ai": {
    source: "Perplexity API: usage.cost.total_cost of a chat completion answer, in US dollars",
    url: "https://docs.perplexity.ai/api-reference/chat-completions-post",
    reported: (doc) => num(at(doc, "usage", "cost", "total_cost")),
    spends: (r) =>
      r.method === "POST" &&
      /^\/(?:v1\/)?(?:chat\/completions|async\/chat\/completions|sonar)\/?$/.test(r.path.split("?")[0] ?? ""),
    idScan: /"id"\s*:\s*"([A-Za-z0-9-]{1,64})"/,
    scan: /"total_cost"\s*:\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/g,
    id: (doc) => (typeof at(doc, "id") === "string" ? (at(doc, "id") as string) : null),
  },
};

const MAX_METERED = 262_144;
export const METERED_BODY_LIMIT = MAX_METERED;

/** What was found in an answer while it passed: the last figure, the provider's id, whether the run was over, and how many bytes went by. */
export interface Scanned {
  usd: number | null;
  id: string | null;
  finished: boolean;
  bytes: number;
}

/** A scan of an answer as it streams past, whatever its length or shape: it looks at each piece with a short carry from the one before, so a field split between two pieces is still found. */
export function scanner(price: Price): { feed(c: Buffer): void; result(): Scanned } {
  let carry = "";
  let usd: number | null = null;
  let id: string | null = null;
  let finished = false;
  let bytes = 0;
  return {
    feed(c) {
      bytes += c.length;
      const text = carry + c.toString("utf8");
      if (price.scan) {
        const last = [...text.matchAll(new RegExp(price.scan.source, "g"))].at(-1);
        const n = last ? Number(last[1]) : NaN;
        if (Number.isFinite(n) && n >= 0) usd = n;
      }
      if (id === null && price.idScan) id = new RegExp(price.idScan.source).exec(text)?.[1] ?? null;
      if (price.finished && new RegExp(price.finished.source).test(text)) finished = true;
      carry = text.slice(-512);
    },
    result: () => ({ usd, id, finished, bytes }),
  };
}

interface Inspected {
  usd: number | null;
  key: string | null;
  over: boolean;
}

/** Read an answer: the figure in it, the provider's id, and whether the run is over. Parsed when it is one JSON document that fits; otherwise what was found as it passed. */
function inspect(
  price: Price,
  headers: IncomingHttpHeaders,
  kept: { whole: Buffer | null; scanned: Scanned },
): Inspected {
  const doc =
    kept.whole !== null &&
    String(headers["content-type"] ?? "")
      .toLowerCase()
      .includes("json")
      ? parsedOrNull(kept.whole)
      : null;
  if (doc !== null)
    return {
      usd: price.reported?.(doc.value, headers) ?? null,
      key: price.id?.(doc.value) ?? null,
      over: price.done ? price.done(doc.value) : true,
    };
  return { usd: kept.scanned.usd, key: kept.scanned.id, over: price.finished ? kept.scanned.finished : true };
}

/** The document in a body, or null when it is not one JSON document. */
function parsedOrNull(body: Buffer): { value: unknown } | null {
  try {
    return { value: JSON.parse(body.toString("utf8")) as unknown };
  } catch (e) {
    return e instanceof SyntaxError ? null : null;
  }
}

/**
 * What one answered request cost, or null when nothing is to be recorded: not 2xx, a host not in the table, a run still going, or a figure of zero. An answer from a table host whose run is over and whose figure
 * cannot be read is an `unknown` row, so a limit can see that money was spent. `key` is the provider's own id for the run or the answer.
 */
export function costOf(
  host: string,
  req: { method: string; path: string; watched?: boolean },
  status: number,
  headers: IncomingHttpHeaders,
  kept: { whole: Buffer | null; scanned: Scanned },
): { micros: number; estimated: boolean; unknown?: boolean; key?: string; bytes: number } | null {
  const price = PRICES[host];
  if (!price || status < 200 || status > 299) return null;
  const bytes = kept.scanned.bytes;
  const { usd, key, over } = inspect(price, headers, kept);
  if (!over) return null;
  if (usd !== null)
    return usd > 0 ? { micros: Math.round(usd * 1_000_000), estimated: false, ...(key ? { key } : {}), bytes } : null;
  const fixed = price.perRequestMicros?.(req) ?? null;
  if (fixed !== null && fixed > 0)
    return { micros: Math.round(fixed), estimated: true, ...(key ? { key } : {}), bytes };
  // No figure and no fixed price: a row that says money may have been spent, but only for a request that spends, or a run the sweep itself watched to its end.
  if (!req.watched && !(price.spends?.(req) ?? false)) return null;
  return { micros: 0, estimated: true, unknown: true, ...(key ? { key } : {}), bytes };
}

/** The id of a run this answer started and that is not over yet, when the table says how to ask after it (`poll`): the proxy watches it until it ends, whether the process reads it again or not. */
export function pendingRun(
  host: string,
  status: number,
  headers: IncomingHttpHeaders,
  kept: { whole: Buffer | null; scanned: Scanned },
): string | null {
  const price = PRICES[host];
  if (!price?.poll || status < 200 || status > 299) return null;
  const { key, over } = inspect(price, headers, kept);
  return !over && key !== null && /^[A-Za-z0-9]{1,64}$/.test(key) ? key : null;
}
