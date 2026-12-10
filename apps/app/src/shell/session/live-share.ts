// One live socket for all the tabs of one browser (Meier, 10 Dec 2026). The box keeps one live socket per device and closes the older one when a newer one opens ("replaced by a newer connection
// from this device"); a page redials at once after such a close, so two tabs of one device took the socket from each other about fifty times a second for as long as both were open. Tabs of one
// browser share one device, so they share one link: the Web Locks API picks the tab that holds the socket (the leader), the other tabs follow it over a BroadcastChannel (a change, a turn, a
// typing frame, the status, a purge), and when the leader's tab closes the browser hands the lock to the next tab, which dials. Where a browser has no Web Locks or no BroadcastChannel the page
// opens its own link as before.
import { createLiveLink } from "./live.ts";
import type { LiveLink, LiveLinkOptions, LiveStatus } from "./live.ts";

/** The part of navigator.locks used here. */
export interface LockApi {
  request(
    name: string,
    options: { mode: "exclusive"; signal?: AbortSignal },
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
  const g = globalThis as { navigator?: { locks?: LockApi }; BroadcastChannel?: new (n: string) => TabChannel };
  return {
    locks: g.navigator?.locks ?? null,
    channel: g.BroadcastChannel ? (n) => new g.BroadcastChannel!(n) : null,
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
  let abort: AbortController | null = null;
  let running = false;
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
    leader = make({
      ...o,
      onChange: (seq) => {
        o.onChange(seq);
        tell({ k: "change", seq });
      },
      onStatus: (s) => {
        set(s);
        tell({ k: "status", s });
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
    leader.start();
    tell({ k: "status", s: leader.status() });
  };
  const onMessage = (m: Msg): void => {
    if (leader) {
      // the leader answers a tab that just opened and carries what a follower typed
      if (m.k === "hi") tell({ k: "status", s: leader.status() });
      else if (m.k === "send") leader.send(m.f);
      return;
    }
    if (m.k === "status") set(m.s);
    else if (m.k === "change") o.onChange(m.seq);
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
      abort = new AbortController();
      void locks
        .request(name, { mode: "exclusive", signal: abort.signal }, () => {
          if (!running) return Promise.resolve();
          lead();
          return new Promise<void>((resolve) => {
            release = resolve;
          });
        })
        .catch(() => {
          /* the request was cancelled by stop() */
        });
    },
    stop() {
      running = false;
      abort?.abort();
      abort = null;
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
