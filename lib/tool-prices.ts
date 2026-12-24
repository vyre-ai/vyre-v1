// What a paid tool costs, for L59 (count every real dollar): a connector records its own charge with engine.spend.record_tool after the provider has taken the work. The figure is the provider's own
// when its answer carries one (Twilio's `price` on a message), and otherwise comes from this table, which names where each price was read. A figure from the table is an estimate and is marked so until it
// is billed. A price of nothing (a free tier, an unknown tool) records nothing: there is no row to show, and zero is never shown.
// Change a price here when the provider changes it. All five were read from the providers' pages on 17 Dec 2026.
export interface ToolPrice {
  /** What one unit is. */
  unit: "email" | "segment" | "minute" | "character";
  /** Micros of a dollar for one unit (1,000,000 micros is one dollar). */
  micros: number;
  /** Where the price was read. */
  source: string;
}

export const TOOL_PRICES: Readonly<Record<string, ToolPrice>> = {
  resend: { unit: "email", micros: 900, source: "https://resend.com/pricing: $0.90 per 1,000 emails over the plan (overage rate; emails the plan includes are already paid by the subscription)" },
  twilio_sms: { unit: "segment", micros: 8_300, source: "https://www.twilio.com/en-us/sms/pricing/us: $0.0083 per outbound segment, US base, carrier fees extra" },
  twilio_voice: { unit: "minute", micros: 14_000, source: "https://www.twilio.com/en-us/voice/pricing/us: $0.0140 per outbound minute, US and Canada, partial minutes rounded up" },
  deepgram_talk: { unit: "minute", micros: 4_833, source: "https://deepgram.com/pricing: Nova-3 streaming, pay as you go, $0.29 per hour, read 17 Dec 2026" },
  elevenlabs_tts: { unit: "character", micros: 40, source: "https://elevenlabs.io/pricing/api: Flash / Turbo text to speech, $0.04 per 1K characters, read 17 Dec 2026" },
  elevenlabs_talk: { unit: "minute", micros: 3_667, source: "https://elevenlabs.io/pricing/api: realtime speech to text, $0.22 per hour, read 17 Dec 2026" },
};

/** What `units` of this tool cost by the table, in micros; 0 for a tool the table does not know or a count of nothing. */
export function priceMicros(key: string, units: number): number {
  const p = TOOL_PRICES[key];
  if (!p || !Number.isFinite(units) || units <= 0) return 0;
  return Math.round(p.micros * units);
}

/** A provider's own price field ("-0.00830" with unit "USD", as Twilio writes a charge) in micros of a dollar; undefined when it has none yet or is not in dollars. */
export function providerMicros(price: unknown, unit?: unknown): number | undefined {
  if (price === null || price === undefined || price === "") return undefined;
  if (typeof unit === "string" && unit.toUpperCase() !== "USD") return undefined;
  const n = typeof price === "number" ? price : Number(price);
  return Number.isFinite(n) ? Math.round(Math.abs(n) * 1_000_000) : undefined;
}

type Call = (cap: string, input: unknown) => Promise<unknown>;
interface WarnLog {
  warn(msg: string, attrs?: Record<string, unknown>): void;
}

/**
 * Record what a paid tool cost, in the chat it was spent in when the call came from one. `key` is the provider's own id for the work (a Twilio SID, a Resend email id): the same key records once. A failure
 * never fails the send, and it is logged with the tool and the amount (never a body), so a cost that was not recorded is not invisible. A charge of nothing is not recorded. `estimated` is true when
 * the figure came from the table and not from the provider.
 */
export async function chargeTool(
  ctx: { call: Call; thread?: string | undefined; person?: string | undefined; log?: WarnLog | undefined },
  tool: string,
  costMicros: number,
  estimated: boolean,
  key?: string,
): Promise<boolean> {
  if (!Number.isInteger(costMicros) || costMicros <= 0) return false;
  try {
    await ctx.call("engine.spend.record_tool", {
      tool,
      costMicros,
      estimated,
      ...(key ? { key } : {}),
      ...(ctx.thread ? { threadId: ctx.thread } : {}),
      ...(ctx.person ? { personId: ctx.person } : {}),
    });
    return true;
  } catch (e) {
    ctx.log?.warn("a tool cost was not recorded", { tool, costMicros, error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
}
