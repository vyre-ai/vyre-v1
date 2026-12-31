// The full-screen terminal's screen (lead ruling, 14 Nov): tmux's own capture with its colours, refreshed by a short poll, and, while a person holds the keyboard, their keys sent raw through tmux send-keys: named keys
// for Enter, Tab, arrows, Ctrl-C and the like, literal text for letters, a paste as one write. So a command-line sign-in (gh auth login, ssh, a pasted code, a hidden prompt) works as it does in any terminal.
// What is typed is sent and forgotten here: nothing keeps it, and a hidden prompt does not print it, so no screen draws it.
import { createElement, useEffect, useRef, useState } from "react";
import { useSurface } from "./use-surface.ts";
import { SOCKET_DEAD_MS, SOCKET_PING_MS, STREAM_FAILS_BEFORE_POLL, socketUrl, surfaceLine } from "./BrowserLive.tsx";
import { snapBottomPad } from "./xterm-frame.ts";
import { GUESS_MS, typingAhead } from "./predict.ts";
import type { TypingAhead } from "./predict.ts";
import { EMPTY_FEED, applyFeed, parseFeed } from "./terminal-feed.ts";
import type { Feed } from "./terminal-feed.ts";
import { isFinal } from "./surface.ts";
import type { ReactElement } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

type Call = (cap: string, input: unknown) => Promise<unknown>;
export type KeyPress = { text: string } | { key: string } | { paste: string };
/** The answer of terminal.stream: where the socket is, and the ticket that is its first message. */
export interface StreamOpen {
  ws: string;
  ticket: string;
  expiresAt?: number;
}
/** Every wait in this view is measured on one clock, which never jumps. */
const nowMs = (): number => performance.now();

const isStreamOpen = (v: unknown): v is StreamOpen =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as StreamOpen).ws === "string" &&
  typeof (v as StreamOpen).ticket === "string";
/** A ticket is good for a minute and opens once (modules/terminal/projections.ts TICKET_MS). */
const STREAM_TICKET_MS = 60_000;

export interface Capture {
  text: string;
  cols: number;
  rows: number;
  cursor: { x: number; y: number } | null;
  history: number;
  hidden: boolean;
}

/** The screen to draw after an answer: the last good one stays when the answer is not a screen (a failed capture, a terminal that ended), and an identical one changes nothing. */
export function nextShot(was: Capture | null, r: unknown): Capture | null {
  const c = r as Partial<Capture> | null | undefined;
  if (c === null || c === undefined || typeof c !== "object" || typeof c.text !== "string") return was;
  const n = c as Capture;
  return was &&
    was.text === n.text &&
    was.hidden === n.hidden &&
    was.cursor?.x === n.cursor?.x &&
    was.cursor?.y === n.cursor?.y
    ? was
    : n;
}

// ---- keys

const NAMED: Readonly<Record<string, string>> = {
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "BSpace",
  Escape: "Escape",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Delete: "DC",
  Insert: "IC",
  " ": "Space",
};
export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}
/** What a key press sends, or null when it is not for the terminal (a browser shortcut with Cmd, a lone modifier, a key tmux has no name for). */
export function keyToPress(e: KeyLike): KeyPress | null {
  if (e.metaKey) return null;
  const k = e.key;
  if (k === "Shift" || k === "Control" || k === "Alt" || k === "Meta" || k === "CapsLock" || k === "Dead") return null;
  if (e.shiftKey && k === "Tab") return { key: "BTab" };
  if (/^F([1-9]|1[0-2])$/.test(k)) return { key: k };
  if (e.ctrlKey && /^[a-zA-Z]$/.test(k)) return { key: `C-${k.toLowerCase()}` };
  if (e.altKey && k.length === 1 && /^[A-Za-z0-9]$/.test(k)) return { key: `M-${k}` };
  const named = NAMED[k];
  if (named !== undefined && !(k === " " && !e.ctrlKey && !e.altKey)) return { key: named };
  if (k === " ") return { text: " " };
  if (k.length === 1 || [...k].length === 1) return { text: k };
  return null;
}

/**
 * Keys go one request at a time, in order. Everything pressed while a request is in flight waits and goes as one call when it lands (letters join into one text), so a fast typist or a paste of a long line is a few
 * requests, not one per key, and the screen never lags behind the hands.
 */
const LOST_KEYS = "Those keys may not have arrived.";
const KEYBOARD_GONE = "The keyboard is no longer yours.";

/** What the screen needs of the take-over it types under. */
export interface Seat {
  get(): Promise<{ lease: string; seq: number } | null>;
  advance(seq: number): void;
  reset(): void;
}

/**
 * One batch of keys to the server. The batch gets ONE key and ONE number, and a retry sends exactly those, so the server types it once however many times it arrives. A batch the server answered, with a yes or a
 * no, is never sent again. A failure the server recorded (internal.*) may have typed part of it and is not sent again either. A batch whose answer was lost is sent again with the same key until it is answered; the
 * loop stops when the keyboard is no longer ours (handed back, lost, the take refused). After anything but a yes the count is asked again before the next batch (`seat.reset`).
 */
export async function sendKeys(
  d: {
    call: (cap: string, input: unknown) => Promise<unknown>;
    terminalId: string;
    seat: Seat | undefined;
    newKey: (() => string) | undefined;
    holding: () => boolean;
    sleep: (ms: number) => Promise<void>;
  },
  ks: KeyPress[],
): Promise<{ screen?: Capture; sent: boolean; said?: string }> {
  const st = d.seat;
  const mine = st === undefined ? null : await st.get().catch(() => null);
  if (st === undefined || mine === null) return { sent: false, said: LOST_KEYS };
  const batchKey = d.newKey?.() ?? `kb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const r = (await d.call("terminal.keys", {
        terminalId: d.terminalId,
        lease: mine.lease,
        seq: mine.seq,
        idempotencyKey: batchKey,
        keys: ks,
        capture: true,
      })) as { screen?: Capture };
      st.advance(mine.seq);
      return { ...(r.screen ? { screen: r.screen } : {}), sent: true };
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      const reason = (e as { details?: { reason?: unknown } } | null)?.details?.reason;
      if (reason !== "in_flight" && typeof code === "string" && /^(validation|permission|internal)\./.test(code)) {
        st.reset();
        // the server's own plain sentence ("Your take-over of this terminal is over...", "Those keys may not have arrived.")
        const words = (e as { message?: unknown } | null)?.message;
        return { sent: false, said: typeof words === "string" && words !== "" ? words : LOST_KEYS };
      }
      if (!d.holding()) {
        st.reset();
        return { sent: false, said: KEYBOARD_GONE };
      }
      await d.sleep(120 * (attempt + 1));
    }
  }
  st.reset();
  return { sent: false, said: LOST_KEYS };
}

export function keyBatcher(send: (keys: KeyPress[]) => Promise<unknown>): { push(k: KeyPress): void } {
  let pending: KeyPress[] = [];
  let inflight = false;
  const flush = (): void => {
    if (inflight || pending.length === 0) return;
    const batch = pending;
    pending = [];
    inflight = true;
    void send(batch)
      .catch(() => undefined)
      .finally(() => {
        inflight = false;
        flush();
      });
  };
  return {
    push(k) {
      const last = pending[pending.length - 1];
      if (last && "text" in last && "text" in k) pending[pending.length - 1] = { text: last.text + k.text };
      else pending.push(k);
      // the first key of a burst waits one microtask, so keys pressed in the same tick go together
      queueMicrotask(flush);
    },
  };
}

// ---- colours

export interface Span {
  text: string;
  cursor?: boolean;
  color?: string;
  background?: string;
  bold?: boolean;
  dim?: boolean;
  underline?: boolean;
  inverse?: boolean;
}
const BASIC = ["#1f2430", "#e06c75", "#7fbf7a", "#d9b45a", "#6a9fe8", "#c07fe0", "#5fbfc0", "#c9cdd6"];
const BRIGHT = ["#5c6370", "#ff8b94", "#9be39a", "#f2d27a", "#8cb8ff", "#dca0f5", "#82dcdc", "#ffffff"];
function color256(n: number): string {
  if (n < 8) return BASIC[n]!;
  if (n < 16) return BRIGHT[n - 8]!;
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const i = n - 16;
  const c = (x: number): number => (x === 0 ? 0 : 55 + x * 40);
  return `rgb(${c(Math.floor(i / 36))},${c(Math.floor(i / 6) % 6)},${c(i % 6)})`;
}
/** One line of tmux's capture (SGR escape sequences kept) as styled runs; every other escape is dropped. */
export function parseLine(line: string): Span[] {
  const out: Span[] = [];
  let st: Omit<Span, "text"> = {};
  const re = /\x1b\[([0-9;:?<=>! ]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[^[\]]|([^\x1b]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m[3] !== undefined) {
      out.push({ ...st, text: m[3] });
      continue;
    }
    if (m[2] === undefined) continue;
    if (m[2] !== "m") continue;
    const p = (m[1] ?? "").split(/[;:]/).map((x) => (x === "" ? 0 : Number(x)));
    for (let i = 0; i < p.length; i++) {
      const c = p[i]!;
      if (c === 0) st = {};
      else if (c === 1) st = { ...st, bold: true };
      else if (c === 2) st = { ...st, dim: true };
      else if (c === 4) st = { ...st, underline: true };
      else if (c === 7) st = { ...st, inverse: true };
      else if (c === 22) {
        const { bold: _b, dim: _d, ...r } = st;
        st = r;
      } else if (c === 24) {
        const { underline: _u, ...r } = st;
        st = r;
      } else if (c === 27) {
        const { inverse: _i, ...r } = st;
        st = r;
      } else if (c >= 30 && c <= 37) st = { ...st, color: BASIC[c - 30]! };
      else if (c >= 90 && c <= 97) st = { ...st, color: BRIGHT[c - 90]! };
      else if (c >= 40 && c <= 47) st = { ...st, background: BASIC[c - 40]! };
      else if (c >= 100 && c <= 107) st = { ...st, background: BRIGHT[c - 100]! };
      else if (c === 39) {
        const { color: _c, ...r } = st;
        st = r;
      } else if (c === 49) {
        const { background: _g, ...r } = st;
        st = r;
      } else if ((c === 38 || c === 48) && p[i + 1] === 5) {
        const col = color256(p[i + 2] ?? 0);
        st = c === 38 ? { ...st, color: col } : { ...st, background: col };
        i += 2;
      } else if ((c === 38 || c === 48) && p[i + 1] === 2) {
        const col = `rgb(${p[i + 2] ?? 0},${p[i + 3] ?? 0},${p[i + 4] ?? 0})`;
        st = c === 38 ? { ...st, color: col } : { ...st, background: col };
        i += 4;
      }
    }
  }
  return out;
}

/** The runs of a line with the character under the cursor marked; past the end of the line the cursor stands on a space. */
export function withCursor(spans: readonly Span[], x: number): Span[] {
  const out: Span[] = [];
  let at = 0;
  let done = false;
  for (const sp of spans) {
    const len = [...sp.text].length;
    if (!done && x >= at && x < at + len) {
      const cs = [...sp.text];
      const k = x - at;
      if (k > 0) out.push({ ...sp, text: cs.slice(0, k).join("") });
      out.push({ ...sp, text: cs[k]!, cursor: true });
      if (k + 1 < cs.length) out.push({ ...sp, text: cs.slice(k + 1).join("") });
      done = true;
    } else out.push(sp);
    at += len;
  }
  if (!done) {
    if (x > at) out.push({ text: " ".repeat(x - at) });
    out.push({ text: " ", cursor: true });
  }
  return out;
}

// ---- the screen

export const SCREEN_POLL_MS = 250;
/** What xterm draws before the first answer of the first read: an empty screen. */
const NO_SCREEN = { text: "", cols: 80, rows: 24, cursor: null } as const;

/** The xterm.js renderer is its own chunk: asked for only here, when a terminal screen opens, never by the first-paint bundle. A test (or a failed load) leaves the DOM screen as the screen. */
export const xtermLoader: { load: (() => Promise<typeof import("./XTermView.tsx")>) | null } = {
  load: () => import("./XTermView.tsx"),
};

export function TmuxScreen({
  call,
  terminalId,
  keys,
  taking,
  seat,
  newKey,
  onSaid,
  onHidden,
  onUnsupported,
  spaceUrl,
}: {
  call: Call;
  terminalId: string;
  /** a person holds the keyboard: keys and pastes go to the terminal */
  keys: boolean;
  /** Take over was just pressed and the server has not answered: keys pressed now are kept and sent, in order, the moment the keyboard is yours (dropped if the take fails) */
  taking?: { current: boolean } | undefined;
  /** The take-over's lease and the number of the next batch (the sheet keeps them): `get` answers them, asking the server where the count stands when it does not know; `advance` after a batch was answered; `reset` after anything that leaves the count unknown */
  seat?: Seat | undefined;
  /** a key for one batch of keys: the same key goes with every retry of that batch, never with another */
  newKey?: (() => string) | undefined;
  /** one plain line when keys did not arrive (the bar shows it); null when keys arrive again */
  onSaid?(line: string | null): void;
  onHidden?(hidden: boolean): void;
  onUnsupported?(): void;
  /** Where relative stream addresses start (the Space's address), for the live stream of the screen. */
  spaceUrl?: string | undefined;
}): ReactElement | null {
  const [shot, setShot] = useState<Capture | null>(null);
  // the screen comes on a WebSocket of numbered changes (terminal.stream, rc.44) where the browser has one, and by a short poll of terminal.capture where it has not, or where the Space does not know the stream. One
  // reconnecting surface (surface.ts) stands for whichever connection it is: it says Reconnecting and then "Couldn't reach the terminal" with Try again, instead of a screen that silently stopped.
  const [streamOff, setStreamOff] = useState(false);
  const wantStream =
    Platform.OS === "web" && typeof (globalThis as { WebSocket?: unknown }).WebSocket === "function" && !streamOff;
  const streamingRef = useRef(wantStream);
  streamingRef.current = wantStream;
  const surface = useSurface<Capture | StreamOpen>(
    () => {
      if (!streamingRef.current)
        return Promise.resolve(call("terminal.capture", { terminalId, lines: 2000 })) as Promise<Capture>;
      return (
        Promise.resolve(call("terminal.stream", { terminalId })).then((v) => {
          // an answer that is no address and ticket is a Space that does not stream: this screen goes on by polling
          if (!isStreamOpen(v)) {
            setStreamOff(true);
            throw Object.assign(new Error("no stream"), { code: "validation.not_found" });
          }
          return v;
        }) as Promise<StreamOpen>
      ).catch((e: unknown) => {
        // a host that draws a screen but streams none (a terminal of this computer's own tmux), a Space that does not know the stream, or one that refuses it for good: this screen goes on by polling. Whether the terminal
        // has a screen at all is the poll's own answer (terminal.capture's precondition_failed below), never the stream's: a stream refused with precondition_failed does not turn the screen into a line terminal.
        if (
          isFinal(e) ||
          (typeof (e as { code?: unknown } | null)?.code === "string" &&
            String((e as { code: string }).code).endsWith("precondition_failed"))
        )
          setStreamOff(true);
        throw e;
      });
    },
    `${terminalId}:${wantStream ? "stream" : "poll"}`,
    wantStream ? STREAM_TICKET_MS : undefined,
  );
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  const opened = surface.value && isStreamOpen(surface.value) ? surface.value : null;
  useEffect(() => {
    if (surface.value && !isStreamOpen(surface.value)) setShot((was) => nextShot(was, surface.value));
  }, [surface.value]);
  const fails = useRef(0);
  // the xterm.js renderer: asked for once, kept off screen until its first frame is drawn, and never needed (the DOM screen below stays) when it cannot load or start
  const [xt, setXt] = useState<typeof import("./XTermView.tsx") | null>(null);
  const [xReady, setXReady] = useState(false);
  // why the xterm.js screen is not drawing (the chunk did not load): kept on the element for whoever looks, never shown
  const [xWhy, setXWhy] = useState<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== "web" || xtermLoader.load === null) return;
    let live = true;
    xtermLoader
      .load()
      .then((m) => {
        if (live) setXt(m);
      })
      .catch((e: unknown) => {
        const why = String((e as { message?: unknown } | null)?.message ?? e).slice(0, 160);
        // the person keeps the plain screen, but a build that cannot load the terminal screen is an error the shots and the report can see, never a silent fallback
        // only while this screen is still open: a fast open and close with no network is not a build fault
        if (live) {
          console.error(`xterm screen unavailable: the chunk did not load: ${why}`);
          setXWhy(why);
        }
      });
    return () => {
      live = false;
    };
  }, []);
  const el = useRef<HTMLElement | null>(null);
  // The keyboard is a person's: the next key goes to the screen, nothing to click first. Said by the screen itself the moment it is drawn with the keyboard on it, or when the keyboard arrives (never a timer).
  useEffect(() => {
    if (keys) el.current?.focus?.();
  }, [keys]);
  const stuck = useRef(true);
  // one batcher for the life of the screen: a new one per render would send batches side by side and out of order
  const lastKeyAt = useRef(0);
  // every screen read is numbered when it is asked; an answer older than the newest one already drawn is dropped, so a slow poll never puts an old screen over a newer one
  const asked = useRef(0);
  const drawn = useRef(0);
  const apply = (r: Capture): void => {
    if (nextShot(null, r) === null) return;
    setShot((was) => nextShot(was, r));
    onHiddenRef.current?.(r.hidden);
  };
  const ahead = useRef<TypingAhead | null>(null);
  if (ahead.current === null)
    ahead.current = typingAhead(
      (l) =>
        parseLine(l)
          .map((s) => s.text)
          .join(""),
      nowMs,
    );
  // drawn again at every key, and once more when a guess nobody confirmed is due to go
  const [typed, setTyped] = useState(0);
  useEffect(() => {
    if (typed === 0) return undefined;
    const t = setTimeout(() => setTyped(0), GUESS_MS + 100);
    return () => clearTimeout(t);
  }, [typed]);
  const latest = useRef({ call, terminalId, show: apply });
  latest.current = { call, terminalId, show: apply };
  const onHiddenRef = useRef(onHidden);
  onHiddenRef.current = onHidden;
  // when the answer to the keys has no screen, or fails, the screen is read at once instead of at the next tick
  const kick = useRef<() => void>(() => undefined);
  const batcher = useRef<ReturnType<typeof keyBatcher> | null>(null);
  const holding = useRef(keys);
  holding.current = keys || taking?.current === true;
  const onSaidRef = useRef(onSaid);
  onSaidRef.current = onSaid;
  const seatRef = useRef(seat);
  seatRef.current = seat;
  const keyOf = useRef(newKey);
  keyOf.current = newKey;
  if (batcher.current === null)
    batcher.current = keyBatcher(async (ks) => {
      // the keys and the screen they made come back in one answer: a key shows in one round trip, no wait for the next poll
      lastKeyAt.current = nowMs();
      const n = ++asked.current;
      const out = await sendKeys(
        {
          call: (cap, input) => latest.current.call(cap, input),
          terminalId: latest.current.terminalId,
          seat: seatRef.current,
          newKey: keyOf.current,
          holding: () => holding.current,
          sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
        },
        ks,
      );
      onSaidRef.current?.(out.said ?? null);
      if (!out.sent) ahead.current?.reset();
      if (out.screen && n > drawn.current) {
        drawn.current = n;
        latest.current.show(out.screen);
      } else if (!out.screen) kick.current();
    });
  useEffect(() => {
    // the stream carries the screen: nothing is polled
    if (wantStream) {
      kick.current = () => undefined;
      return undefined;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    let again = false;
    let startedAt = 0;
    const pull = async (): Promise<void> => {
      busy = true;
      startedAt = nowMs();
      const n = ++asked.current;
      try {
        const r = (await call("terminal.capture", { terminalId, lines: 2000 })) as Capture;
        if (!live) return;
        if (n > drawn.current) {
          drawn.current = n;
          latest.current.show(r);
        }
        if (fails.current > 0 || surfaceRef.current.state.kind !== "ready") surfaceRef.current.connected();
        fails.current = 0;
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code;
        if (live && typeof code === "string" && code.endsWith("precondition_failed")) {
          onUnsupported?.();
          return;
        }
        // the terminal ended: the last screen stays as it was and is not read again
        if (live && code === "validation.not_found") return;
        // a read that fails again and again is a lost connection, said out loud
        if (live && ++fails.current >= 2 && surfaceRef.current.state.kind === "ready")
          surfaceRef.current.lost("the screen could not be read");
      }
      busy = false;
      if (live && again) {
        again = false;
        void pull();
        return;
      }
      // while keys are being pressed the screen is read often (a program that answers a moment later shows at once); at rest, four times a second
      if (live) timer = setTimeout(() => void pull(), nowMs() - lastKeyAt.current < 2000 ? 70 : SCREEN_POLL_MS);
    };
    kick.current = () => {
      if (!live) return;
      // a read still out after 2 seconds does not hold the next one back
      if (busy && nowMs() - startedAt < 2000) {
        again = true;
        return;
      }
      if (timer) clearTimeout(timer);
      void pull();
    };
    void pull();
    return () => {
      live = false;
      kick.current = () => undefined;
      if (timer) clearTimeout(timer);
    };
    // the callbacks are read when called
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call, terminalId, wantStream]);
  // the stream: the ticket is the first message (never in the address); the screen is built from the numbered changes; a socket that closes, errors or goes quiet is a lost connection and the surface opens it again
  // with a new ticket and the number the screen has, so what was missed comes with it; two refusals in a row and this screen goes on by polling
  const feed = useRef<Feed>(EMPTY_FEED);
  const refusals = useRef(0);
  // sockets lost before they ever gave a screen, one after another: a path the socket cannot take (behind a relay that does not carry it) is not a blip, and the screen goes on by polling instead of saying
  // Reconnecting for ever
  const unconfirmed = useRef(0);
  useEffect(() => {
    if (!wantStream || opened === null) return undefined;
    const WS = (globalThis as { WebSocket?: new (u: string) => WebSocket }).WebSocket;
    if (!WS) return undefined;
    const ws = new WS(socketUrl(spaceUrl, opened.ws));
    let over = false;
    let confirmed = false;
    let heard = nowMs();
    const lostIt = (why: string): void => {
      if (over) return;
      over = true;
      if (!confirmed && ++unconfirmed.current >= STREAM_FAILS_BEFORE_POLL) {
        setStreamOff(true);
        return;
      }
      surfaceRef.current.lost(why);
    };
    ws.onopen = () => {
      heard = nowMs();
      ws.send(
        JSON.stringify({
          t: "hello",
          ticket: opened.ticket,
          ...(feed.current.rev === undefined ? {} : { rev: feed.current.rev }),
        }),
      );
    };
    ws.onmessage = (e) => {
      heard = nowMs();
      if (typeof e.data !== "string") return;
      const m = parseFeed(e.data);
      if (m === null) return;
      const r = applyFeed(feed.current, m);
      feed.current = r.feed;
      if (m.t === "screen" || m.t === "ok" || m.t === "diff") {
        refusals.current = 0;
        unconfirmed.current = 0;
        if (!confirmed) {
          confirmed = true;
          surfaceRef.current.connected();
        }
      }
      if (r.capture) latest.current.show(r.capture);
      if (r.resync) ws.send(JSON.stringify({ t: "resync" }));
      if (r.refused !== undefined) {
        if (++refusals.current >= 2) setStreamOff(true);
        else lostIt(r.refused);
      }
    };
    ws.onclose = () => lostIt("the socket closed");
    ws.onerror = () => lostIt("the socket failed");
    const beat = setInterval(() => {
      if (over) return;
      if (nowMs() - heard >= SOCKET_DEAD_MS) {
        lostIt("nothing heard");
        try {
          ws.close();
        } catch {
          /* gone */
        }
        return;
      }
      try {
        ws.send(JSON.stringify({ t: "ping", seq: 0 }));
      } catch {
        lostIt("the socket could not send");
      }
    }, SOCKET_PING_MS);
    (beat as unknown as { unref?: () => void }).unref?.();
    return () => {
      over = true;
      clearInterval(beat);
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {
        /* gone */
      }
    };
    // the callbacks are read when called
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantStream, opened, spaceUrl]);
  // a new terminal or a screen that went back to polling starts with no numbers
  useEffect(() => {
    feed.current = EMPTY_FEED;
    refusals.current = 0;
  }, [terminalId, wantStream]);
  // The box scrolls to its last line when the screen is taller than it is. The spare part of a row goes under the last line (snapBottomPad), so the first visible line is a whole one and the prompt is
  // too, instead of the top row being cut through (owner, 1 Dec 2026). Measured from the screen's own row height and the box's height, again whenever either changes.
  const [bottomPad, setBottomPad] = useState(SCREEN_PAD);
  useEffect(() => {
    const e = el.current;
    // a test renderer's element is not a DOM node: nothing to measure there
    if (!e || typeof e.querySelector !== "function" || typeof getComputedStyle !== "function") return undefined;
    const measure = (): void => {
      const row =
        (e.querySelector(".xterm-rows > div") as HTMLElement | null)?.getBoundingClientRect().height ||
        parseFloat(getComputedStyle(e).lineHeight) ||
        0;
      setBottomPad((was) => {
        const next = snapBottomPad(e.clientHeight, SCREEN_PAD, row);
        return Math.abs(next - was) < 0.01 ? was : next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(e);
    return () => ro.disconnect();
  }, [shot, xReady]);
  // stay on the last line unless the person scrolled up to read
  useEffect(() => {
    const e = el.current;
    if (e && stuck.current) e.scrollTop = e.scrollHeight;
  }, [shot, bottomPad]);
  // kept keys older than 5 seconds belong to a take that failed: they are dropped, never sent later
  const early = useRef<Array<{ k: KeyPress; at: number }>>([]);
  /** Keys kept while the take was in flight go first, in the order they were pressed, before anything pressed since; older than 5 seconds they belong to a take that failed and are dropped. */
  const drainEarly = (): void => {
    const now = nowMs();
    const kept = early.current;
    early.current = [];
    for (const e of kept) if (now - e.at < 5000) batcher.current?.push(e.k);
  };
  useEffect(() => {
    if (keys) drainEarly();
    else early.current = [];
    // drainEarly reads only refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  if (!keys) ahead.current?.reset();
  // what is drawn: the server's screen with the letters still on their way (predict.ts)
  const view = shot === null || ahead.current === null ? shot : ahead.current.show(shot);
  if (Platform.OS !== "web") return null;
  const line = surfaceLine(surface.state);
  const lines = (view?.text ?? "").split("\n");
  const cur = view?.cursor ?? null;
  const top = Math.max(0, lines.length - (view?.rows ?? lines.length));
  const rows = lines.map((l, i) => {
    const here = cur !== null && i === top + cur.y;
    const spans = here ? withCursor(parseLine(l), cur.x) : parseLine(l);
    return createElement(
      "div",
      { key: i, style: { whiteSpace: "pre", minHeight: "1.35em" } },
      spans.length === 0 ? "\u00a0" : null,
      ...spans.map((sp, j) =>
        createElement(
          "span",
          {
            key: j,
            ...(sp.cursor ? { "data-testid": "terminal-cursor" } : {}),
            style: {
              color: sp.cursor ? "var(--accent-ink, #fff)" : sp.inverse ? (sp.background ?? "var(--sunk)") : sp.color,
              backgroundColor: sp.cursor ? "var(--accent)" : sp.inverse ? (sp.color ?? "var(--ink)") : sp.background,
              fontWeight: sp.bold ? 600 : undefined,
              opacity: sp.dim ? 0.65 : undefined,
              textDecoration: sp.underline ? "underline" : undefined,
            },
          },
          sp.text,
        ),
      ),
    );
  });
  const press = (k: KeyPress): void => {
    if (keys) {
      drainEarly();
      ahead.current?.type(k);
      batcher.current?.push(k);
      setTyped((n) => n + 1);
    } else if (taking?.current === true) early.current.push({ k, at: nowMs() });
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!keys && taking?.current !== true) return;
    const k = keyToPress(e);
    if (k === null) return;
    e.preventDefault();
    e.stopPropagation();
    press(k);
  };
  /** A paste (from the plain screen, or from xterm's own box): one write to the terminal, only for whoever holds the keyboard. */
  const pasteText = (text: string): void => {
    if (!keys && taking?.current !== true) return;
    if (text === "") return;
    press({ paste: text });
  };
  const onPaste = (e: ClipboardEvent): void => {
    if (!keys && taking?.current !== true) return;
    const text = e.clipboardData?.getData("text") ?? "";
    if (text === "") return;
    e.preventDefault();
    pasteText(text);
  };
  return (
    <View testID="terminal-popup-screen-inner" style={st.fill}>
      {createElement(
        "div",
        {
          ref: el,
          tabIndex: 0,
          "data-testid": "terminal-screen",
          "data-renderer": xt !== null && xReady ? "xterm" : "dom",
          ...(xWhy !== null ? { "data-renderer-why": xWhy } : {}),
          "data-hidden": shot?.hidden === true ? "1" : "0",
          onKeyDown,
          onPaste,
          onScroll: (e: { currentTarget: HTMLElement }) => {
            const d = e.currentTarget;
            stuck.current = d.scrollHeight - d.scrollTop - d.clientHeight < 40;
          },
          style: {
            position: "absolute",
            inset: 0,
            overflow: "auto",
            padding: `${SCREEN_PAD}px 16px ${bottomPad}px`,
            outline: "none",
            fontFamily: "var(--mono, ui-monospace, Menlo, monospace)",
            fontSize: 13,
            lineHeight: 1.35,
            color: "var(--ink)",
            background: "var(--sunk)",
            border: keys ? "2px solid var(--accent)" : "2px solid transparent",
            boxSizing: "border-box",
          },
        },
        ...(xt !== null
          ? [
              createElement(
                "div",
                {
                  key: "x",
                  style: xReady ? undefined : { position: "absolute", visibility: "hidden", pointerEvents: "none" },
                },
                createElement(xt.XTermView, {
                  shot: view ?? NO_SCREEN,
                  onReady: () => setXReady(true),
                  onFail: () => {
                    console.error("xterm screen unavailable: the terminal could not start or draw");
                    setXt(null);
                  },
                  onPaste: pasteText,
                }),
              ),
            ]
          : []),
        ...(xt !== null && xReady ? [] : rows),
      )}
      {line ? (
        <View testID="terminal-screen-state" accessibilityLiveRegion="polite" style={st.state}>
          <Text style={st.stateText}>
            {line.text === "Couldn't reach the browser" ? "Couldn't reach the terminal" : line.text}
          </Text>
          {line.retry ? (
            <Pressable
              testID="terminal-screen-retry"
              accessibilityRole="button"
              accessibilityLabel="Try again"
              onPress={() => {
                fails.current = 0;
                surface.retry();
              }}
              style={st.stateBtn}
            >
              <Text style={st.stateBtnText}>Try again</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** The screen's top and base bottom padding, in pixels. */
const SCREEN_PAD = 12;

const st = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  state: {
    position: "absolute",
    left: 12,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "rgba(20,22,26,0.82)" as string,
  },
  stateText: { fontSize: 13, color: "#fff" as string },
  stateBtn: {
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.18)" as string,
  },
  stateBtnText: { fontSize: 13, fontWeight: "600", color: "#fff" as string },
});
