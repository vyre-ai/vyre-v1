// Follows one request of a chat until the chat is closed: read once, read again when the Space changes, and an older answer never replaces a newer one.
import type { SurfaceCtx } from "../surface.ts";

export interface Follow {
  /** Starts to follow it; a second time does nothing. */
  start(): void;
  /** Reads it now. `keep`: when it can not be read, what is shown stays. */
  load(keep?: boolean): Promise<void>;
}

/** `show` gets the request, or null when this person may not read it or it cannot be read now. */
export function createFollows(ctx: SurfaceCtx, query: "room.need.key" | "room.need.access" | "room.need.connect" | "room.voice", alive: () => boolean) {
  const following = new Map<string, () => void>();
  const latest = new Map<string, number>();
  const next = (id: string): number => {
    const turn = (latest.get(id) ?? 0) + 1;
    latest.set(id, turn);
    return turn;
  };
  return {
    of<T>(id: string, show: (found: T | null) => void): Follow {
      const load = async (keep = false): Promise<void> => {
        const turn = next(id);
        let found: T | null = null;
        try {
          found = (await ctx.data.get(query, { id })) as T | null;
        } catch {
          if (keep) return; // no answer says nothing about the request; it is read again when the Space changes
        }
        if (alive() && latest.get(id) === turn) show(found);
      };
      return {
        load,
        start() {
          if (following.has(id)) return;
          following.set(id, ctx.data.watch(query, { id }, (found) => {
            if (!alive() || !found) return;
            next(id);
            show(found as T);
          }));
          void load();
        },
      };
    },
    has: (id: string): boolean => following.has(id),
    stop(): void {
      for (const u of following.values()) u();
      following.clear();
    },
  };
}
