// Pages ask for the same thing several times while they open (a file page asked for its file twice, a project page for its project twice and its chat three times), one round trip each.
// Here the same read is one request: shared while it is on its way and for a moment after. Any change (a write, a tick from the Space) drops everything, so nothing older than a change is handed out.
import { deviceNow } from "../device-now.ts";
import { stableJson } from "./stable-json.ts";

/** Longer than the gaps between a page's own repeats, shorter than the fastest poll in the app (1.5 s). */
const HOLD_MS = 800;

type Opts = { idempotencyKey?: string; signal?: AbortSignal };

export function createSharedReads(o: {
  read(cap: string, input?: unknown, opts?: Opts): Promise<unknown>;
  /** Only a capability known to change nothing is shared. */
  isRead(cap: string): boolean;
  now?: () => number;
}): {
  read(cap: string, input?: unknown, opts?: Opts): Promise<unknown>;
  seed(items: readonly { cap: string; input?: Record<string, unknown>; data: unknown }[]): void;
  drop(): void;
} {
  const now = o.now ?? deviceNow;
  const held = new Map<string, { answer: Promise<unknown>; until: number }>();
  return {
    read(cap, input, opts) {
      if (opts?.signal || !o.isRead(cap)) return o.read(cap, input, opts);
      const key = cap + stableJson(input ?? {});
      const had = held.get(key);
      if (had && now() < had.until) return had.answer;
      for (const [k, e] of held) if (now() >= e.until) held.delete(k);
      const entry = { answer: o.read(cap, input, opts), until: Infinity };
      held.set(key, entry);
      entry.answer.then(
        () => (entry.until = now() + HOLD_MS),
        () => {
          if (held.get(key) === entry) held.delete(key);
        },
      );
      return entry.answer;
    },
    seed(items) {
      for (const item of items) {
        if (!o.isRead(item.cap)) continue;
        held.set(item.cap + stableJson(item.input ?? {}), {
          answer: Promise.resolve(item.data),
          until: now() + HOLD_MS,
        });
      }
    },
    drop: () => held.clear(),
  };
}
