// The live provider: ctx.data over the app's capability client. It never answers from a sample. A name with no mapping is "not available yet": a read resolves null, an action rejects
// with NotAvailableError, a stream says "unavailable"; each is recorded so a GAPS report can be printed. A real Space must never show invented numbers.
import type { Clock } from "../clock.ts";
import type { StreamHandle, StreamHandlers } from "../surface.ts";
import { DataError, NOT_REACHED, NotAvailableError } from "./types.ts";
import type {
  CallEntry,
  DataProvider,
  GapEntry,
  LiveClient,
  LiveMap,
  LiveMaps,
  LiveStreamMap,
  SocketLike,
} from "./types.ts";
import { CALM_READS } from "./calm.ts";
import { createPeek } from "./device.ts";
import { openFramesStream } from "./frames.ts";
import { openTurnsStream } from "./turns.ts";
import type { SoFar } from "./turns.ts";
import { fingerprint } from "./util.ts";

const isSession = (q: string): boolean => q === "session.me" || q === "session.space" || q === "session.principals" || q === "session.spaces";
const sessionKey = (q: string): "me" | "space" | "principals" | "spaces" =>
  q.slice("session.".length) as "me" | "space" | "principals" | "spaces";

const BACKOFF_FIRST = 500;
const BACKOFF_MAX = 8000;

/** The socket address for a path the Space handed out: Space-relative paths go behind its address, and http becomes ws. */
export function socketUrl(base: string | undefined, path: string): string {
  const full = path.startsWith("/") ? `${(base ?? "").replace(/\/+$/, "")}${path}` : path;
  return full.replace(/^http/, "ws");
}

/**
 * The socket address a ticket may be sent to, or null. Only the Space's own host, over wss: (ws: only for this machine, in development). Anything else, an absolute address on
 * another host or a cleartext one, is refused so the ticket never leaves the Space.
 */
export function pinnedSocketUrl(base: string | undefined, path: string): string | null {
  if (!base) return null;
  let own: URL;
  let target: URL;
  try {
    own = new URL(base);
    target = new URL(socketUrl(base, path));
  } catch {
    return null;
  }
  if (target.host !== own.host || target.username || target.password) return null;
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
  if (target.protocol === "wss:" || (target.protocol === "ws:" && local)) return target.href;
  return null;
}

function parseFrame(data: unknown): unknown {
  if (typeof data !== "string") return data;
  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
}

const encodeFrame = (msg: unknown): string | ArrayBuffer => (msg instanceof ArrayBuffer ? msg : JSON.stringify(msg));

/** A watch's answer made from saved answers alone, without asking the Space anything; undefined when any part of it is missing or the map needs a call to make it. */
function recalled(client: LiveClient, m: LiveMap, input: unknown): unknown {
  if (!client.recall) return undefined;
  const noCall = (): never => {
    throw new Error("needs a call");
  };
  const ready = (v: unknown): unknown => {
    if (!(v instanceof Promise)) return v;
    // a map that needs a call rejects: that answer is "not saved", and the Space is asked as before
    void v.catch((e: unknown) => ({ notSaved: e }));
    return undefined;
  };
  const saved = (cap: string, i: unknown): unknown => (i === undefined || (typeof i === "object" && i !== null) ? client.recall?.(cap, i as Record<string, unknown> | undefined) : undefined);
  try {
    const asked = m.input ? ready(m.input(input, noCall)) : input;
    if (m.input && asked === undefined) return undefined;
    const main = saved(m.cap, asked);
    if (main === undefined) return undefined;
    const also = m.also ? saved(m.also.cap, m.also.input ? m.also.input(input) : input) : undefined;
    if (m.also && also === undefined) return undefined;
    return m.out ? ready(m.out(main, input, also, noCall)) : main;
  } catch {
    // a map that cannot be made from what was saved waits for the Space, as before
    return undefined;
  }
}

/**
 * @param client the app's runtime (call, changes, address)
 * @param maps   the surface's live.ts: names mapped to capabilities
 * @param clock  the host's clock: reconnect backoff and keep-alive run on it
 */
export function createLiveProvider(client: LiveClient, maps: LiveMaps, clock: Clock): DataProvider {
  const log: CallEntry[] = [];
  const gap = new Map<string, GapEntry>();
  const failures: { name: string; sentence: string }[] = [];
  const noteGap = (kind: GapEntry["kind"], name: string): void => {
    const k = `${kind}:${name}`;
    const g = gap.get(k) ?? { name, kind, count: 0 };
    g.count++;
    gap.set(k, g);
  };

  const failure = (e: unknown): DataError => {
    if (e instanceof DataError) return e;
    // fetch rejects with a TypeError when the server was not reached; its words are the browser's, not ours
    if (e instanceof TypeError) return new DataError(NOT_REACHED, "network", undefined, e);
    const x = (e ?? {}) as { code?: string; traceId?: string; message?: string };
    const sentence = client.sentence ? client.sentence(e) : (x.message ?? "Couldn’t complete this action.");
    return new DataError(sentence, x.code, x.traceId, e);
  };

  // one for all answers: a map may keep what it read with it (the agents' names in goal/live.ts)
  const call = (cap: string, i: unknown): Promise<unknown> => client.call(cap, i);
  const run = async (m: LiveMap, input: unknown): Promise<unknown> => {
    let raw: unknown;
    let also: unknown;
    try {
      const asked = m.input ? m.input(input, call, client) : input;
      // waits only when a map has something to do first, so every other call still leaves at once
      const main = asked instanceof Promise ? asked.then((i) => client.call(m.cap, i)) : client.call(m.cap, asked);
      [raw, also] = await Promise.all([main, m.also ? client.call(m.also.cap, m.also.input ? m.also.input(input) : input) : undefined]);
    } catch (e) {
      throw failure(e);
    }
    return m.out ? m.out(raw, input, also, call, client) : raw;
  };

  return {
    answers: (name) => !!(maps.get?.[name] || maps.act?.[name]),
    peek: createPeek(client, maps),
    saved(q, input) {
      if (isSession(q) && client.session) return client.session.read(sessionKey(q));
      const m = maps.get?.[q];
      return m ? recalled(client, m, input) : null;
    },
    async get(q, input) {
      if (isSession(q) && client.session) {
        log.push({ kind: "get", name: q, input, sample: false });
        return client.session.read(sessionKey(q));
      }
      const m = maps.get?.[q];
      if (!m) {
        noteGap("get", q);
        log.push({ kind: "get", name: q, input, sample: false });
        return null;
      }
      log.push({ kind: "get", name: q, input, sample: false });
      return run(m, input);
    },
    watch(q, input, on) {
      const m = maps.get?.[q];
      log.push({ kind: "get", name: q, input, sample: false });
      let live = true;
      if (isSession(q) && client.session) {
        const session = client.session;
        let seen: string | null = null;
        const push = (): void => {
          const v = session.read(sessionKey(q));
          const s = fingerprint(v);
          if (live && s !== seen) {
            seen = s;
            on(v);
          }
        };
        void Promise.resolve().then(push);
        const off = session.subscribe(push);
        return () => {
          live = false;
          off();
        };
      }
      if (!m) {
        noteGap("get", q);
        void Promise.resolve().then(() => live && on(null));
        return () => {
          live = false;
        };
      }
      let last: string | null = null;
      let running = false;
      let again = false;
      let lastAt = clock.now();
      let held: (() => void) | null = null;
      // what is on screen came from what was saved and the Space has not confirmed it yet
      let fromSaved = false;
      const read = async (): Promise<void> => {
        // one read at a time; a change that arrives during a read asks for one more after it
        if (running) {
          again = true;
          return;
        }
        running = true;
        try {
          do {
            again = false;
            lastAt = clock.now();
            try {
              const v = await run(m, input);
              if (!live) return;
              fromSaved = false;
              const s = fingerprint(v);
              if (s !== last) {
                last = s;
                on(v);
              }
            } catch (e) {
              const failed = failure(e);
              if (live && m.gone !== undefined && failed.code?.endsWith("not_found")) {
                last = fingerprint(m.gone);
                on(m.gone);
                continue;
              }
              // a failed read keeps the last answer on screen and is kept for errors(); the next change reads again
              failures.push({ name: q, sentence: failed.sentence });
              if (live && fromSaved && client.refused?.(failed.cause)) {
                fromSaved = false;
                last = fingerprint(m.gone ?? null);
                on(m.gone ?? null);
              }
            }
          } while (again && live);
        } finally {
          running = false;
        }
      };
      const saved = recalled(client, m, input);
      if (saved !== undefined)
        void Promise.resolve().then(() => {
          if (!live || last !== null) return;
          fromSaved = true;
          last = fingerprint(saved);
          on(saved);
        });
      void read();
      const off = client.changes?.subscribe((work, now) => {
        if (work && last !== null && CALM_READS.has(m.cap)) return;
        const wait = Math.max((client.changes?.quietMs?.[m.cap] ?? 0) - (clock.now() - lastAt), client.changes?.held?.(m.cap) ?? 0);
        if (!now && wait > 0) {
          // inside the quiet time: one read when it is up, however many changes came meanwhile
          held ??= clock.later(wait, () => {
            held = null;
            void read();
          });
          return;
        }
        held?.();
        held = null;
        void read();
      });
      return () => {
        live = false;
        held?.();
        off?.();
      };
    },
    async act(a, input) {
      const m = maps.act?.[a];
      // an action's input (a pasted key, a message) is never kept once the call returns: the log holds the name only
      log.push({ kind: "act", name: a, input: undefined, sample: false });
      if (!m) {
        noteGap("act", a);
        throw new NotAvailableError(a);
      }
      return run(m, input);
    },
    stream(name, input, on: StreamHandlers): StreamHandle {
      log.push({ kind: "stream", name, input, sample: false });
      if (name === "session.turns") {
        const thread = String((input as { thread?: unknown } | null | undefined)?.thread ?? "");
        if (!client.turns) noteGap("stream", name);
        return openTurnsStream(client.turns, thread, on, async (threadId) => ((await client.call("engine.live_turns", { threadId })) as { turns?: SoFar[] } | null)?.turns ?? []);
      }
      if (name === "session.frames") {
        if (!client.frames) noteGap("stream", name);
        return openFramesStream(client.frames, input, on);
      }
      const m: LiveStreamMap | undefined = maps.stream?.[name];
      if (!m) {
        noteGap("stream", name);
        on.state("unavailable");
        return { send() {}, close() {} };
      }
      let closed = false;
      let sock: SocketLike | null = null;
      let attempt = 0;
      let lastFrame = clock.now();
      let cancelRetry: (() => void) | null = null;
      let cancelPing: (() => void) | null = null;

      const stopPing = (): void => {
        cancelPing?.();
        cancelPing = null;
      };
      const drop = (): void => {
        const s = sock;
        sock = null;
        stopPing();
        if (s) {
          s.onclose = null;
          s.close();
        }
        if (!closed) retry();
      };
      const startPing = (): void => {
        const p = m.ping;
        if (!p) return;
        const tick = (): void => {
          cancelPing = clock.later(p.everyMs, () => {
            if (closed || !sock) return;
            // nothing heard for twice the interval: the link is dead even though nobody told us
            if (clock.now() - lastFrame > 2 * p.everyMs) return drop();
            sock.send((m.encode ?? encodeFrame)(p.message));
            tick();
          });
        };
        tick();
      };
      const retry = (): void => {
        attempt++;
        on.state("reconnecting");
        const ms = Math.min(BACKOFF_MAX, BACKOFF_FIRST * 2 ** (attempt - 1));
        cancelRetry = clock.later(ms, () => void connect());
      };
      const connect = async (): Promise<void> => {
        if (closed) return;
        on.state(attempt === 0 ? "connecting" : "reconnecting");
        let answer: unknown;
        try {
          answer = await client.call(m.cap, m.input ? m.input(input) : input);
        } catch (e) {
          failures.push({ name, sentence: failure(e).sentence });
          if (!closed) retry();
          return;
        }
        if (closed) return;
        let s: SocketLike;
        const openSocket = client.socket;
        if (!openSocket) {
          on.state("unavailable");
          return;
        }
        try {
          const url = pinnedSocketUrl(client.baseUrl, m.path(answer));
          if (url === null) {
            failures.push({ name, sentence: "This connection was refused." });
            on.state("unavailable");
            return;
          }
          s = openSocket(url);
        } catch (e) {
          failures.push({ name, sentence: failure(e).sentence });
          on.state("unavailable");
          return;
        }
        sock = s;
        s.onopen = () => {
          if (m.hello) s.send((m.encode ?? encodeFrame)(m.hello(answer)));
          else attempt = 0;
          lastFrame = clock.now();
          on.state("open");
          startPing();
        };
        s.onmessage = (e) => {
          lastFrame = clock.now();
          const f = m.parse ? m.parse(e.data) : parseFrame(e.data);
          if ((f as { t?: unknown } | null)?.t !== "refused") attempt = 0;
          on.frame(f);
        };
        s.onclose = () => {
          if (sock === s) drop();
        };
        s.onerror = () => {
          // the close that follows an error is what reconnects
          lastFrame = clock.now();
        };
      };
      void connect();
      return {
        send(msg) {
          if (!sock || closed) return;
          log.push({ kind: "send", name, input: undefined, sample: false });
          sock.send((m.encode ?? encodeFrame)(msg));
        },
        close() {
          if (closed) return;
          closed = true;
          cancelRetry?.();
          stopPing();
          const s = sock;
          sock = null;
          if (s) {
            s.onclose = null;
            s.close();
          }
          on.state("closed");
        },
      };
    },
    gaps: () => [...gap.values()],
    calls: () => [...log],
    errors: () => [...failures],
  };
}

/** The text a lane pastes into its GAPS.md: one line per name the product could not answer. */
export function gapsReport(provider: Pick<DataProvider, "gaps">): string {
  const g = provider.gaps();
  if (!g.length) return "No gaps: every name was answered live.\n";
  return g.map((e) => `- ${e.kind} ${e.name} (asked ${e.count}x, no answer)`).join("\n") + "\n";
}
