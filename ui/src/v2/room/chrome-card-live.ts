// The two presses on a card held in the person own Chrome (chrome-card.ts): send it, or drop it. One key per held item, so a second press is the same press.
import type { LiveMaps } from "../provider/types.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const of = (i: unknown) => ({ agentId: str(obj(i)["agentId"]), heldId: str(obj(i)["heldId"]), threadId: str(obj(i)["thread"]) });

export const chromeActs: NonNullable<LiveMaps["act"]> = {
  "room.chrome.send": { cap: "browser.chrome.act", input: (i) => ({ action: "send", ...of(i), idempotencyKey: `chrsend:${of(i).heldId}` }), out: (raw) => raw },
  "room.chrome.drop": { cap: "browser.chrome.act", input: (i) => ({ action: "drop", ...of(i), summary: str(obj(i)["summary"]), idempotencyKey: `chrdrop:${of(i).heldId}` }), out: (raw) => raw },
};
