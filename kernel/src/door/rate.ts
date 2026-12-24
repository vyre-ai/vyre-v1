// The door's rate limit (K9, rate): a token bucket per key. `n` tokens refill over `perSeconds`, on the time the caller hands in, so the door's clock decides.

export interface RateLimiter {
  take(key: string, spec: { n: number; perSeconds: number }, now: number): boolean;
}

export function createRateLimiter(): RateLimiter {
  const b = new Map<string, { tokens: number; at: number }>();
  return {
    take(key, spec, now) {
      const cap = spec.n,
        perMs = spec.perSeconds * 1000;
      const cur = b.get(key) ?? { tokens: cap, at: now };
      cur.tokens = Math.min(cap, cur.tokens + ((now - cur.at) / perMs) * cap);
      cur.at = now;
      if (cur.tokens < 1) {
        b.set(key, cur);
        return false;
      }
      cur.tokens -= 1;
      b.set(key, cur);
      return true;
    },
  };
}
