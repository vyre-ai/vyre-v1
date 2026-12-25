// Whether the Space's month has room for more of the paid voice. Asked before a voice is made, by a huddle and by Read aloud: the voice costs real money.
import { priceMicros } from "./tool-prices.ts";

export type VoiceRoom = "room" | "over_budget" | "unreadable";

/** A budget that cannot be read is not a budget that has room. */
export async function spaceVoiceRoom(call: (cap: string, input: unknown) => Promise<unknown>, atMs: number, chars: number, warn: (why: string) => void): Promise<VoiceRoom> {
  try {
    const limit = (await call("engine.spend.limit", { scope: "space", atMs })) as { micros: number | null } | null;
    if (limit?.micros == null) return "room";
    const used = (await call("engine.spend.used", { scope: "space", atMs })) as { micros: number } | null;
    return (used?.micros ?? 0) + priceMicros("elevenlabs_tts", chars) > limit.micros ? "over_budget" : "room";
  } catch (e) {
    warn(e instanceof Error ? e.message : "failed");
    return "unreadable";
  }
}
