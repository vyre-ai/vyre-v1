// One live socket for all the tabs of one browser (Meier, 10 Dec 2026, #973). The box keeps one live socket per device and closes the older one when a newer one opens ("replaced by a newer
// connection from this device"); a page redialled at once after such a close, so two tabs of one device took the socket from each other about fifty times a second for as long as both were open.
// Tabs of one browser share one device, so they share one link: the Web Locks API picks the tab that holds the socket (the leader), the other tabs follow it over a BroadcastChannel (a change,
// a turn, a typing frame, the status, a purge) and send what they want on the socket through it. Leadership follows the tab that is looked at: a hidden tab's timers are slowed by the browser
// (to one a minute after a few minutes), so a hidden leader would miss the heartbeat and lose the socket for every tab. A tab that comes to the front takes the lock (`steal`), and the tab that
// held it hands the socket over and follows. Where a browser has no Web Locks or no BroadcastChannel the page opens its own link as before (and a socket that the box closes as "replaced" makes
// that link go quiet until the page is used again: live.ts).
//
// The cursor rule at a hand-over: a batch from the server is a tick, "something changed, re-read what is on screen"; nothing is applied from it, so there is no state to lose or to apply twice.
// The new leader says hello at cursor 0 (the server replays, which only ticks), and when its link is live it ticks once itself, for every tab, to cover what happened while no socket was open.
import { createLiveLink } from "./live.ts";
import type { LiveLink, LiveLinkOptions, LiveStatus } from "./live.ts";

/** The part of navigator.locks used here. */
export interface LockApi {
  request(
    name: string,
    options: { mode: "exclusive"; signal?: AbortSignal; steal?: boolean },
    callback: () => Promise<void>,
  ): Promise<unknown>;
}

/** The part of BroadcastChannel used here. */
export interface TabChannel {
  postMessage(m: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  close(): void;
}

export interface ShareDeps {
  locks?: LockApi | null;
  channel?: ((name: string) => TabChannel) | null;
  /** Makes the leader's own link; injectable for tests. */
  make?: (o: LiveLinkOptions) => LiveLink;
  /** Whether this tab is shown now, and a call for when it comes to the front (it returns what undoes it). */
  shown?: () => boolean;
  onShown?: (cb: () => void) => () => void;
}

type Msg =
  | { k: "hi" }
  | { k: "status"; s: LiveStatus }
  | { k: "change"; seq: number }
  | { k: "turn"; f: unknown }
  | { k: "typing"; f: unknown }
  | { k: "purge"; epoch: number }
  | { k: "send"; f: unknown };

function browserDeps(): ShareDeps {
  const g = globalThis as {
    navigator?: { locks?: LockApi };
    BroadcastChannel?: new (n: string) => TabChannel;
    document?: { visibilityState?: string; addEventListener?: Function; removeEventListener?: Function };
  };
  return {
    locks: g.navigator?.locks ?? null,
    channel: g.BroadcastChannel ? (n) => new g.BroadcastChannel!(n) : null,
    shown: () => g.document?.visibilityState !== "hidden",
    onShown: (cb) => {
      const f = (): void => {
        if (g.document?.visibilityState === "visible") cb();
      };
      g.document?.addEventListener?.("visibilitychange", f);
      return () => g.document?.removeEventListener?.("visibilitychange", f);
    },
  };
}

export function createSharedLiveLink(o: LiveLinkOptions, deps: ShareDeps = browserDeps()): LiveLink {
  const make = deps.make ?? createLiveLink;
  if (!deps.locks || !deps.channel || o.dial) return make(o);
  const locks = deps.locks;
  const name = `vyre-live:${o.baseUrl}:${o.deviceId}`;
  let ch: TabChannel | null = null;
  let status: LiveStatus = "offline";
  let leader: LiveLink | null = null;
  let release: (() => void) | null = null;
  let queued: AbortController | null = null;
  let holding: object | null = null;
  let running = false;
  let unshown: (() => void) | null = null;
  let handedOver = false;
  let heardLeader = false; // a leader's status reached this tab: another tab held the socket before this one
  const set = (s: LiveStatus): void => {
    if (s === status) return;
    status = s;
    o.onStatus?.(s);
  };
  const tell = (m: Msg): void => {
    try {
      ch?.postMessage(m);
    } catch {
      /* a closed channel */
    }
  };
  const lead = (): void => {
    const made: LiveLink = make({
      ...o,
      onChange: (seq) => {
        o.onChange(seq);
        tell({ k: "change", seq });
      },
      onStatus: (s) => {
        if (leader !== made) return;
        set(s);
        tell({ k: "status", s });
        if (s === "live" && handedOver) {
          // the first live link after a hand-over: a tick for every tab, in case something happened while no socket was open
          handedOver = false;
          o.onChange(0);
          tell({ k: "change", seq: 0 });
        }
      },
      onTurn: (f) => {
        o.onTurn?.(f);
        tell({ k: "turn", f });
      },
      onTyping: (f) => {
        o.onTyping?.(f);
        tell({ k: "typing", f });
      },
      onPurge: (epoch) => {
        o.onPurge?.(epoch);
        tell({ k: "purge", epoch });
      },
    });
    leader = made;
    made.start();
    tell({ k: "status", s: made.status() });
  };
  /** Wait for the lock, as a follower (`steal`: take it now, from the tab that holds it). */
  const enqueue = (steal: boolean): void => {
    if (!running) return;
    queued?.abort();
    queued = null;
    const options: { mode: "exclusive"; signal?: AbortSignal; steal?: boolean } = { mode: "exclusive" };
    if (steal) options.steal = true;
    else {
      queued = new AbortController();
      options.signal = queued.signal;
    }
    const token = {};
    void locks
      .request(name, options, () => {
        if (!running) return Promise.resolve();
        queued = null;
        holding = token;
        handedOver = heardLeader;
        lead();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      })
      .catch(() => {
        // another tab stole the lock from this one (it came to the front): the socket is its now. This tab follows and waits its turn again
        // only a request that held the lock is "stolen": a request this tab cancelled itself (it asked again, at the front) rejects too, and says nothing about the socket
        if (!running || holding !== token) return;
        holding = null;
        if (leader) {
          leader.stop();
          leader = null;
          release = null;
          set("connecting");
          heardLeader = true;
          tell({ k: "hi" });
          enqueue(false);
        }
      });
  };
  const onMessage = (m: Msg): void => {
    if (leader) {
      // the leader answers a tab that just opened and carries what a follower typed
      if (m.k === "hi") tell({ k: "status", s: leader.status() });
      else if (m.k === "send") leader.send(m.f);
      return;
    }
    if (m.k === "status") {
      heardLeader = true;
      set(m.s);
    } else if (m.k === "change") o.onChange(m.seq);
    else if (m.k === "turn") o.onTurn?.(m.f);
    else if (m.k === "typing") o.onTyping?.(m.f);
    else if (m.k === "purge") o.onPurge?.(m.epoch);
  };
  return {
    start() {
      if (running) return;
      running = true;
      set("connecting");
      ch = deps.channel!(name);
      ch.onmessage = (e) => onMessage(e.data as Msg);
      tell({ k: "hi" });
      // the tab that is looked at holds the socket: one that starts in the background waits its turn, one that starts in front, or comes to the front later, takes the lock
      enqueue(deps.shown?.() === true);
      unshown =
        deps.onShown?.(() => {
          if (running && !leader) enqueue(true);
        }) ?? null;
    },
    stop() {
      running = false;
      unshown?.();
      unshown = null;
      queued?.abort();
      queued = null;
      leader?.stop();
      leader = null;
      release?.();
      release = null;
      if (ch) {
        ch.onmessage = null;
        ch.close();
        ch = null;
      }
      set("offline");
    },
    send(f) {
      if (leader) return leader.send(f);
      if (status !== "live") return false;
      tell({ k: "send", f });
      return true;
    },
    status: () => status,
  };
}
