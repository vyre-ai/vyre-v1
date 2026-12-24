// The rules for a turn that is going nowhere, shared by the sweep over Run nodes (modules/runs/node.ts detectStuck, which uses sameStepRepeats) and by the engine's loop, which applies the
// whole watch to a plain chat turn (agent/src/engine/loop.ts). A turn has no step cap that ends it (DESIGN-engine-2 part 12 item 8). What bounds one instead, always:
//   the stuck watch below (a loop that repeats, that cycles, or that learns nothing new)
//   the checkpoint (TURN_CEILINGS): a ceiling every turn has, even when nobody set a spend cap; the turn is parked, not ended, and a person says whether to go on
//   a spend limit a person set (the turn engine), and a person's Stop

/** The same step this many times in a row is stuck (the sweep over runs). */
export const SAME_STEP_TIMES = 4;

/** True when the newest SAME_STEP_TIMES entries are all the same non-empty step. `recent` is oldest first. */
export function sameStepRepeats(recent: readonly string[], times: number = SAME_STEP_TIMES): boolean {
  if (recent.length < times) return false;
  const last = recent.slice(-times);
  const first = last[0];
  return first !== undefined && first !== "" && last.every((s) => s === first);
}

/** JSON with object keys in order, so the same arguments written in another key order are the same step. */
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(",")}}`;
}

/** What one model step asked for, as one string: each call's tool and arguments, in the order the model named them. Empty when it asked for nothing. */
export function stepSignature(calls: ReadonlyArray<{ name: string; input: unknown }>): string {
  return calls.map((c) => `${c.name}\u0000${stableJson(c.input)}`).join("\u0001");
}

// ---- the watch ----

/** Argument names that differ on every call without meaning anything: a clock reading, a page cursor, a request id. Dropped before two calls are compared. */
export const VOLATILE_DEFAULT: ReadonlySet<string> = new Set([
  "timestamp",
  "ts",
  "time",
  "now",
  "at",
  "cursor",
  "pagetoken",
  "page_token",
  "nextpagetoken",
  "requestid",
  "request_id",
  "nonce",
  "traceid",
  "trace_id",
  "idempotencykey",
  "idempotency_key",
]);
/** Per tool, names to drop in addition to the default. Empty until a tool is found to need one. */
export const VOLATILE_BY_TOOL: Readonly<Record<string, readonly string[]>> = {};

const cleanText = (s: string): string => s.trim().replace(/\s+/g, " ");

/** The arguments as a comparison sees them: keys in order, text trimmed with its whitespace made one space, volatile names removed at every depth. */
export function normalise(v: unknown, drop: ReadonlySet<string>): unknown {
  if (typeof v === "string") return cleanText(v);
  if (Array.isArray(v)) return v.map((x) => normalise(x, drop));
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) if (!drop.has(k.toLowerCase())) out[k] = normalise(o[k], drop);
    return out;
  }
  return v ?? null;
}

/** One batch of calls (what one model step asked for) as one string, with the volatile arguments left out. */
export function fingerprint(calls: ReadonlyArray<{ name: string; input: unknown }>): string {
  return calls
    .map((c) => {
      const drop = new Set([...VOLATILE_DEFAULT, ...(VOLATILE_BY_TOOL[c.name] ?? []).map((n) => n.toLowerCase())]);
      return `${c.name}\u0000${stableJson(normalise(c.input, drop))}`;
    })
    .join("\u0001");
}

export const REPEAT_IN_WINDOW = 4;
export const REPEAT_WINDOW = 12;
export const CYCLE_TIMES = 3;
export const NOTHING_NEW_BATCHES = 25;

export type StuckRule = "repeat" | "cycle" | "nothing_new";
export interface StuckVerdict {
  rule: StuckRule;
  /** The tools involved, for the line the person reads. */
  tools: string[];
}

/** A short hash of a result's text: two results are the same when their hashes are (a collision only means one more batch is read as nothing new, never a wrong answer). */
function hashOf(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return `${s.length}:${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

/**
 * Watches the batches of one turn, oldest first. `add` takes a batch (its calls and the text of each result) and says whether the turn is stuck:
 *   repeat       the same batch (arguments normalised) 4 times within the last 12
 *   cycle        a pattern of 2 or 3 different batches that has come round 3 times in a row
 *   nothing_new  25 batches in a row whose results were all seen before in this turn, byte for byte
 */
export function createStuckWatch(): { add(batch: { calls: ReadonlyArray<{ name: string; input: unknown }>; results: readonly string[] }): StuckVerdict | null } {
  const prints: string[] = [];
  const names: string[][] = [];
  const seen = new Set<string>();
  let stale = 0;
  return {
    add(batch) {
      const fp = fingerprint(batch.calls);
      const tools = [...new Set(batch.calls.map((c) => c.name))];
      prints.push(fp);
      names.push(tools);
      if (prints.length > 3 * 3 + REPEAT_WINDOW) {
        prints.shift();
        names.shift();
      }
      // no new information: every result of this batch was read before in this turn
      const hs = batch.results.map(hashOf);
      if (hs.length > 0 && hs.every((h) => seen.has(h))) stale += 1;
      else stale = 0;
      for (const h of hs) seen.add(h);
      if (fp !== "" && prints.slice(-REPEAT_WINDOW).filter((p) => p === fp).length >= REPEAT_IN_WINDOW) return { rule: "repeat", tools };
      for (const p of [2, 3]) {
        const need = CYCLE_TIMES * p;
        if (prints.length < need) continue;
        const tail = prints.slice(-need);
        const unit = tail.slice(0, p);
        if (new Set(unit).size < 2 || unit.includes("")) continue;
        if (tail.every((x, i) => x === unit[i % p])) return { rule: "cycle", tools: [...new Set(names.slice(-need).flat())] };
      }
      if (stale >= NOTHING_NEW_BATCHES) return { rule: "nothing_new", tools };
      return null;
    },
  };
}

// ---- the checkpoint ----

export interface Ceiling {
  /** Model calls in one turn. */
  steps: number;
  /** Tokens read and written by those calls, added up. */
  tokens: number;
}
/**
 * The ceiling every turn has: the first row whose pattern matches the model name. Measured on nothing yet; the yardstick lane tunes these. At the ceiling the turn is parked for a person to say
 * "continue" (which gives it the same again), never ended and never failed.
 */
export const TURN_CEILINGS: ReadonlyArray<readonly [RegExp, Ceiling]> = [[/./, { steps: 200, tokens: 2_000_000 }]];

export function turnCeiling(model: string): Ceiling {
  return TURN_CEILINGS.find(([re]) => re.test(model))?.[1] ?? { steps: 200, tokens: 2_000_000 };
}
