// A fixed-window limit per key, in memory. Activation is the one public door of the service, so it is limited twice:
// by the caller's address and by the license code asked about. The table is bounded. When it is full, expired windows go first and
// then the oldest key, so a flood of new keys can neither grow memory nor shut a real caller out: a real caller meets a fresh window at worst.
import { isIPv6 } from "node:net";

export interface Limiter {
  /** True when this key may go ahead now; counts the try either way. */
  allow(key: string): boolean;
}

/** The key an address is limited under: an IPv4 address as it is, an IPv6 address by its /64, which is what one customer holds. */
export function addressKey(address: string): string {
  if (!isIPv6(address)) return address;
  const [head = "", tail = ""] = address.split("::");
  const front = head === "" ? [] : head.split(":");
  const back = tail === "" ? [] : tail.split(":");
  const groups = address.includes("::") ? [...front, ...Array<string>(8 - front.length - back.length).fill("0"), ...back] : front;
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export function createLimiter(o: { now(): number; max: number; windowMs: number; maxKeys?: number }): Limiter {
  const cap = o.maxKeys ?? 10_000;
  const seen = new Map<string, { from: number; n: number }>();
  return {
    allow(key) {
      const t = o.now();
      const row = seen.get(key);
      if (row === undefined || t - row.from >= o.windowMs) {
        seen.delete(key);
        if (seen.size >= cap) {
          for (const [k, v] of seen) if (t - v.from >= o.windowMs) seen.delete(k);
          // Still full of live windows: drop the oldest. A Map keeps insertion order, so the first key is the oldest.
          while (seen.size >= cap) seen.delete(seen.keys().next().value as string);
        }
        seen.set(key, { from: t, n: 1 });
        return true;
      }
      row.n += 1;
      return row.n <= o.max;
    },
  };
}
