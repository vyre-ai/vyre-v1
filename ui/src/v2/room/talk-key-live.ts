// Is Talk on, and the two calls that give it a key: one for this person, one for the whole company.
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import type { VoiceNeed } from "./queries.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export const voice: LiveMap = {
  cap: "talk.status",
  input: () => ({}),
  out: (raw): VoiceNeed => ({ source: str(obj(raw)["source"]) || "none", spaceOn: obj(raw)["spaceOn"] === true, mayManage: obj(raw)["mayManage"] === true }),
};

const input = (i: unknown) => ({ provider: str(obj(i)["provider"]), fields: [{ key: "api_key", value: str(obj(i)["key"]), secret: true }], idempotencyKey: key() });
const key = (): string => globalThis.crypto.randomUUID();
const ok = (): { ok: boolean } => ({ ok: true });
export const voiceActs: NonNullable<LiveMaps["act"]> = {
  "room.voice.mine": { cap: "talk.connect", input, out: ok },
  "room.voice.space": { cap: "talk.space.connect", input, out: ok },
};
