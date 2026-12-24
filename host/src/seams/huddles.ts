// The host half of Huddles (modules/huddles): the live socket, and the open streams of guests, as far as a room needs them. A huddle sends ephemeral frames (an agent's voice, a cut, a peer's offer or answer, the roster)
// to the people in it: they ride the socket every device already holds open, are never stored and never replayed, and reach a person only if one of their devices is connected right now. A guest has no account and
// no socket of the Space: their page holds one event stream (host/src/routes/huddle-guest.ts), and frames for `guest:` keys go there.
import type { SeamCtx } from "./ports.ts";
import type { IceServers, TurnRelay } from "./turn.ts";

export interface HuddlesLivePort {
  publishTo?(space: string, persons: readonly string[], frame: Record<string, unknown>): number;
}
/** The streams guests hold open, by the guest's key in the room. One stream a guest: a new one replaces the old. */
export interface GuestStreams {
  attach(key: string, send: (frame: Record<string, unknown>) => void, close: () => void): () => void;
  send(key: string, frame: Record<string, unknown>): number;
  /** Close this guest's stream now. */
  drop(key: string): boolean;
  size(): number;
}
export function createGuestStreams(): GuestStreams {
  const open = new Map<string, { send: (f: Record<string, unknown>) => void; close: () => void }>();
  return {
    attach(key, send, close) {
      open.get(key)?.close();
      const mine = { send, close };
      open.set(key, mine);
      return () => {
        if (open.get(key) === mine) open.delete(key);
      };
    },
    send(key, frame) {
      const s = open.get(key);
      if (!s) return 0;
      try {
        s.send(frame);
        return 1;
      } catch {
        open.delete(key);
        return 0;
      }
    },
    drop(key) {
      const s = open.get(key);
      if (!s) return false;
      open.delete(key);
      s.close();
      return true;
    },
    size: () => open.size,
  };
}

/** Structural: the module's own HuddlesHost accepts this (host never imports a module). */
export interface HuddlesHostSeam {
  publish(ctx: Pick<SeamCtx, "trace" | "space">, to: readonly string[], frame: Record<string, unknown>): number;
  publicBase(): Promise<string | null>;
  mayOpen(person: string, threadId: string): Promise<boolean>;
  /** Every agent of the Space, whoever is asking. */
  agents(): Promise<Array<{ id: string; name: string; voice?: string }>>;
  /** A line in a chat in this person's name. */
  postAs(personId: string, threadId: string, body: string, idempotencyKey: string): Promise<void>;
  /** End a guest's open stream: their link was replaced, ran out, or the huddle is over. */
  dropGuest(ctx: Pick<SeamCtx, "trace" | "space">, key: string): void;
  /** The Space's own relay credentials for one person in one huddle, or null when the relay cannot run here (no address a member could reach it at). */
  ice(ctx: Pick<SeamCtx, "trace" | "space">, o: { huddleId: string; who: string }): Promise<IceServers | null>;
}
export function createHuddlesHost(d: {
  live: () => HuddlesLivePort | null;
  guests?: GuestStreams;
  /** The address people reach this Space at, for a guest's link; null when there is none a guest could use. */
  publicBase?: () => Promise<string | null> | string | null;
  turn?: TurnRelay;
  mayOpen: HuddlesHostSeam["mayOpen"];
  agents: HuddlesHostSeam["agents"];
  postAs: HuddlesHostSeam["postAs"];
}): HuddlesHostSeam {
  return {
    mayOpen: d.mayOpen,
    agents: d.agents,
    postAs: d.postAs,
    publish(ctx, to, frame) {
      const persons = to.filter((x) => !x.startsWith("guest:"));
      let n = persons.length > 0 ? (d.live()?.publishTo?.(ctx.space, persons, frame) ?? 0) : 0;
      for (const g of to) if (g.startsWith("guest:")) n += d.guests?.send(g, frame) ?? 0;
      return n;
    },
    async publicBase() {
      return (await d.publicBase?.()) ?? null;
    },
    dropGuest(_ctx, key) {
      d.guests?.drop(key);
    },
    async ice(_ctx, o) {
      return (await d.turn?.credentials(o)) ?? null;
    },
  };
}
