// How full a chat is, and compacting it, on the product.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveMap } from "../provider/types.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export const full: LiveMap = {
  cap: "engine.usage.get",
  input: (i) => ({ threadId: str(obj(i)["thread"]), agentId: str(obj(i)["agent"]) }),
  out: (raw) => {
    const c = (raw as CapMap["engine.usage.get"]["out"]).context;
    return c && c.window > 0 ? { pct: Math.min(100, Math.round((c.used / c.window) * 100)) } : null;
  },
};

export const compact: LiveMap = {
  cap: "engine.compact",
  input: (i) => ({ threadId: str(obj(i)["thread"]), ...(str(obj(i)["agent"]) ? { agentId: str(obj(i)["agent"]) } : {}), ...(str(obj(i)["keep"]) ? { keep: str(obj(i)["keep"]) } : {}), idempotencyKey: globalThis.crypto.randomUUID() }),
  out: () => ({ ok: true }),
};
