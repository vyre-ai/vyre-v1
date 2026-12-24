// What one turn cost, from what was recorded with it (chat.reply_details). The rule is accuracy: a figure is either the provider's own, or our list price times the provider's own counts.
// Nothing is estimated and nothing unknown becomes 0.
//   subscription  a sign-in (Claude, ChatGPT, Grok): the turn is in the person's plan and has no per-token price, whatever figure the engine printed
//   reported      the provider priced the call itself (Claude Code's total_cost_usd on an API key, OpenRouter's usage.cost)
//   catalog       prices.json times the counts: input, output and cache reads; a count with no listed price is named in `missing`, so the total says it is partial
//   unknown       none of the above: the Details say the provider did not report it
import { readFileSync } from "node:fs";
import { resolvePick, shippedModels } from "./live-models.ts";
import { privateAddress } from "../../lib/local-services.ts";

export interface Price {
  in: number;
  out: number;
  cacheRead?: number;
  cacheWrite?: number;
  longPrompt?: { over: number; in: number; out: number; cacheRead?: number };
  /** Dated rows: the provider announced a later price, which applies by itself from that day (UTC). The latest row not after the time of the call wins. */
  then?: Array<{ from: string; in: number; out: number; cacheRead?: number; cacheWrite?: number; longPrompt?: Price["longPrompt"] }>;
}
export interface CostLine {
  kind: "input" | "output" | "cache_read" | "cache_write";
  tokens: number;
  perMillion: number;
  micros: number;
}
export interface TurnCost {
  source: "subscription" | "reported" | "catalog" | "estimate" | "unknown" | "flat";
  micros?: number;
  lines?: CostLine[];
  priceAsOf?: string;
  missing?: string[];
}
export interface CostIn {
  model: string;
  driver?: string;
  provider?: string;
  accountKind?: string;
  tokensIn: number;
  tokensOut: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd?: number;
  /** When the call was made (ms): a dated price row is read as of it. Absent: now. */
  at?: number;
}

interface PriceFile {
  asOf: string;
  /** Where each provider's rows were read, and the day. */
  sources?: Record<string, { page: string; asOf: string }>;
  providers: Record<string, Record<string, Price>>;
}
let book: PriceFile | null = null;
function prices(): PriceFile {
  book ??= JSON.parse(readFileSync(new URL("./prices.json", import.meta.url), "utf8")) as PriceFile;
  return book;
}

/** Engines and drivers that bill at a provider's list prices: Claude Code on an API key is Anthropic's. */
const PRICED_AS: Record<string, string> = { anthropic: "anthropic", claude_code: "anthropic", codex: "openai", grok: "xai" };
/** The vendor prefix of a gateway model (OpenRouter's vendor/model) and the table that vendor's models are priced in. */
const VENDOR_TABLE: Record<string, string> = { anthropic: "anthropic", openai: "openai", google: "google", "x-ai": "xai", xai: "xai" };
/** The provider whose price table a turn is read from. */
export const priceKey = (driver?: string, provider?: string): string => PRICED_AS[driver ?? ""] ?? PRICED_AS[provider ?? ""] ?? provider ?? "";

/** The row of a price in force at a time the caller gives (its own clock, or the time of the turn): the base row, or the latest dated row whose day has come. A call with no time is read at the base row. */
function priceAt(p: Price, at: number | undefined): Price {
  if (!p.then?.length || at === undefined) return p;
  const row = p.then.filter((r) => Date.parse(`${r.from}T00:00:00Z`) <= at).sort((a, b) => a.from.localeCompare(b.from)).at(-1);
  if (!row) return p;
  const cacheRead = row.cacheRead ?? p.cacheRead;
  const cacheWrite = row.cacheWrite ?? p.cacheWrite;
  const longPrompt = row.longPrompt ?? p.longPrompt;
  return { in: row.in, out: row.out, ...(cacheRead !== undefined ? { cacheRead } : {}), ...(cacheWrite !== undefined ? { cacheWrite } : {}), ...(longPrompt ? { longPrompt } : {}) };
}

/** The list price of a model on the provider the turn ran through, its alias (opus) read as the model it means today. */
export function priceFor(model: string, driver?: string, provider?: string, at?: number): { price: Price; asOf: string } | null {
  const key = priceKey(driver, provider);
  const table = prices().providers[key];
  if (!table || model === "") return null;
  const id = table[model] ? model : driver ? resolvePick(shippedModels(driver), model) : model;
  const price = table[id];
  return price ? { price: priceAt(price, at), asOf: prices().sources?.[key]?.asOf ?? prices().asOf } : null;
}

const micros = (tokens: number, perMillion: number): number => Math.round(tokens * perMillion);

/** Drivers whose accounts are a flat plan: the provider reports no per-token cost. */
export const FLAT_PLANS: ReadonlySet<string> = new Set(["opencode_go"]);

/**
 * An account that costs no money: a subscription, a flat plan (OpenCode Go), or a keyless server on this computer or its private network (a name like "local" counts for nothing: a keyed or remote account is metered). Anything else, and any account whose kind or driver is missing or not known, counts as a key: a
 * missing field is never read as a plan.
 */
export const isPlan = (
  a: { kind?: string | undefined; driver?: string | undefined; provider?: string | undefined; keyless?: boolean | undefined; base?: string | undefined } | undefined,
): boolean => a !== undefined && (a.kind === "subscription" || FLAT_PLANS.has(a.driver ?? "") || (a.keyless === true && isLocalBase(a.base)));

const hostOf = (base: string | undefined): string | null => {
  if (!base) return null;
  try {
    return new URL(base).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
};

/** The addresses a host name answers with: the host's lookup (EngineSessionHost.resolveHost), given by the opener that asks. Without one a name cannot be resolved, so it is a key. */
export type HostResolver = (host: string) => Promise<string[]>;
/** Names found to be local, and until when (by the caller's clock): a name is looked up once and the answer is kept ten minutes. */
const localNames = new Map<string, number>();
const LOCAL_NAME_MS = 10 * 60_000;
/** Names that could not be resolved or answered with a public address, and until when: asked again only after this, so a step does not wait on a lookup that failed a moment ago. */
const keyNames = new Map<string, number>();
const KEY_NAME_MS = 30_000;
/** Tests: forget the names that were found. */
export function forgetLocalNames(): void {
  localNames.clear();
  keyNames.clear();
}

/**
 * Does an endpoint's address stay on this computer or its private network (localhost, 127/8, 10/8, 172.16/12, 192.168/16, ::1, fc00::/7)? A public address is not: it is a remote service and is metered.
 * A host name is local only once `resolveLocalBase` has found that it answers with private addresses alone. Given the caller's time, an answer that has run out no longer counts; without one it counts until
 * `resolveLocalBase` drops it (which it does before it looks again).
 */
export function isLocalBase(base: string | undefined, now?: number): boolean {
  const host = hostOf(base);
  if (host === null) return false;
  if (host === "localhost" || privateAddress(host)) return true;
  const until = localNames.get(host);
  return until !== undefined && (now === undefined || until > now);
}

/**
 * Look a keyless account's host name up once (when it is first used) and keep the answer: a name such as ollama.lan or host.docker.internal that answers with loopback or private addresses only is a local
 * server and free. A name that answers with any public address, or cannot be resolved, stays a key and is metered; an address is decided without a lookup.
 */
export async function resolveLocalBase(base: string | undefined, o: { now?: number | undefined; resolve?: HostResolver | undefined } = {}): Promise<boolean> {
  const now = o.now;
  const host = hostOf(base);
  if (host === null) return false;
  // an address (dotted numbers or an IPv6 form) is decided without a lookup
  if (host === "localhost" || privateAddress(host) || /^[\d.]+$/.test(host) || host.includes(":")) return isLocalBase(base);
  // a name is free only with a clock: the answer must be kept (for the guarded fetch to know the server is held to private addresses) and must lapse, so with no clock a named host is a key
  if (now === undefined || now <= 0) return false;
  const until = localNames.get(host);
  if (until !== undefined && until > now) return true;
  localNames.delete(host);
  const noUntil = keyNames.get(host);
  if (noUntil !== undefined && noUntil > now) return false;
  if (!o.resolve) return false; // no lookup from the host: a name is a key
  let local = false;
  try {
    const found = await o.resolve(host);
    local = found.length > 0 && found.every((a) => privateAddress(a));
  } catch {
    local = false; // a name that cannot be resolved is a key
  }
  if (local) localNames.set(host, now + LOCAL_NAME_MS);
  else keyNames.set(host, now + KEY_NAME_MS); // and is not asked again for thirty seconds
  return local;
}

/** What a step may write when nobody said: the largest output any listed model allows, so a missing or bad limit never reserves less than the step could cost. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 64_000;
/** The shortest prompt any listed model prices as long (Claude Haiku 5.5): above it an unlisted model is settled at long rates. */
const LONG_PROMPT_FROM = 100_000;

/**
 * The dearest listed price, in and out (long-prompt rates included unless `long` is false): what a model with no listed price is reserved at and settled at (on the usage the provider reports), so an unknown model is never a bypass and never free.
 * Within the provider's own table when it has one (an unknown OpenAI model is priced against OpenAI's models, not Anthropic's), else across every table.
 */
export function dearestPrice(provider?: string, long = true): { in: number; out: number } {
  const own = provider ? prices().providers[provider] : undefined;
  const tables = own ? [own] : Object.values(prices().providers);
  let top = { in: 0, out: 0 };
  for (const table of tables)
    for (const p of Object.values(table)) {
      const row = long && p.longPrompt ? p.longPrompt : p;
      top = { in: Math.max(top.in, p.in, row.in), out: Math.max(top.out, p.out, row.out) };
    }
  return top;
}

/** What a step of an unlisted model cost: the usage the provider reported at the dearest price of its provider. Never 0 when anything was used. */
export function unlistedMicros(provider: string | undefined, tokensIn: number, tokensOut: number): number {
  // a long prompt is priced at the long rates, a short one at the standard ones: never less than the model could have charged
  const d = dearestPrice(provider, tokensIn > LONG_PROMPT_FROM);
  return micros(Math.max(0, tokensIn), d.in) + micros(Math.max(0, tokensOut), d.out);
}

/**
 * The most one model step can cost, for a door that reserves before the step runs and a loop that settles with the real cost after it (K9): the most the step may write, `maxTokens`, at the
 * output price, plus the prompt (`promptTokens`, 0 when not known yet) at the input price. 0 only on a plan. A model with no listed price is reserved at the dearest price in the table, and a
 * missing or bad `maxTokens` at DEFAULT_MAX_OUTPUT_TOKENS: never 0, so an unlisted model is not a way past a budget.
 */
export function costCeilingMicros(
  model: string,
  maxTokens: number,
  account: { kind?: string; driver?: string; provider?: string; keyless?: boolean; base?: string },
  promptTokens = 0,
  at?: number,
): number {
  if (isPlan(account)) return 0;
  const out = Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : DEFAULT_MAX_OUTPUT_TOKENS;
  const prompt = Number.isFinite(promptTokens) && promptTokens > 0 ? promptTokens : 0;
  const found = priceFor(model, account.driver, account.provider, at);
  const p = found?.price ?? dearestPrice(priceKey(account.driver, account.provider) || undefined);
  const long = found?.price.longPrompt && prompt > found.price.longPrompt.over ? found.price.longPrompt : undefined;
  return micros(out, long?.out ?? p.out) + micros(prompt, long?.in ?? p.in);
}

export function costOf(c: CostIn): TurnCost {
  if (c.accountKind === "subscription") return { source: "subscription" };
  // a flat-plan account (OpenCode Go) reports a cost of 0: that is a plan, not a free answer, so it is never shown as $0.00
  if (c.costUsd === 0 && FLAT_PLANS.has(c.driver ?? "")) return { source: "flat" };
  if (c.costUsd !== undefined) return { source: "reported", micros: Math.round(c.costUsd * 1e6) };
  let found = priceFor(c.model, c.driver, c.provider, c.at);
  let source: "catalog" | "estimate" = "catalog";
  if (!found && c.accountKind === "api_key") {
    // the provider gave no figure and has no list price here (OpenCode Go, a gateway): the model's list price at the vendor that makes it stands in, and the turn says it is an estimate
    // a gateway names the vendor in the model (vendor/model): the model is looked up in that vendor's table and nowhere else, so a name that happens to match another vendor's model is never priced as it
    const [vendor, ...rest] = c.model.split("/");
    const table = rest.length > 0 ? prices().providers[VENDOR_TABLE[vendor ?? ""] ?? ""] : undefined;
    const own = table?.[rest.join("/")];
    if (own) {
      found = { price: priceAt(own, c.at), asOf: prices().asOf };
      source = "estimate";
    }
  }
  if (!found) return { source: "unknown" };
  const p = found.price;
  // the input count holds the cache reads and writes too: what is left is the input billed at the full rate
  const cached = (c.cacheReadTokens ?? 0) + (c.cacheWriteTokens ?? 0);
  const plain = Math.max(0, c.tokensIn - cached);
  const long = p.longPrompt && c.tokensIn > p.longPrompt.over ? p.longPrompt : null;
  const lines: CostLine[] = [];
  const missing: string[] = [];
  const add = (kind: CostLine["kind"], tokens: number, rate: number | undefined): void => {
    if (tokens <= 0) return;
    if (rate === undefined) {
      missing.push(kind);
      return;
    }
    lines.push({ kind, tokens, perMillion: rate, micros: micros(tokens, rate) });
  };
  add("input", plain, long ? long.in : p.in);
  add("output", c.tokensOut, long ? long.out : p.out);
  if (c.cacheReadTokens !== undefined) add("cache_read", c.cacheReadTokens, long?.cacheRead ?? p.cacheRead);
  if (c.cacheWriteTokens !== undefined) add("cache_write", c.cacheWriteTokens, p.cacheWrite);
  return {
    source,
    micros: lines.reduce((a, l) => a + l.micros, 0),
    lines,
    priceAsOf: found.asOf,
    ...(missing.length > 0 ? { missing } : {}),
  };
}
