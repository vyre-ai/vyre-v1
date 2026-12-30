// The data a surface sees (ctx.data) and the two ways to supply it: the sample provider (a surface's sample.ts) and the live provider (its live.ts over the app's capability client).
import type { Clock } from "../clock.ts";
import type { SurfaceData } from "../surface.ts";
import type { FramesSource } from "./frames.ts";
import type { TurnsSource } from "./turns.ts";

/** Everything a harness or a test may ask of a provider besides the surface's own calls. */
export interface DataProvider extends SurfaceData {
  /** Queries, actions and streams the product cannot answer yet, one entry per name, with how often they were asked. */
  gaps(): GapEntry[];
  /** Every call that went through, oldest first (a test or the harness reads what a surface did). */
  calls(): CallEntry[];
  /** Reads, actions and stream openings that failed (the surface got a DataError, or a watched read kept its last answer), with the plain sentence. */
  errors(): { name: string; sentence: string }[];
}

export interface GapEntry {
  name: string;
  kind: "get" | "act" | "stream";
  count: number;
}

export interface CallEntry {
  kind: "get" | "act" | "stream" | "send";
  name: string;
  input: unknown;
  /** true when a sample answered it */
  sample: boolean;
}

/** Said when the server was not reached: fetch's own words are the browser's, not ours. */
export const NOT_REACHED = "Couldn’t reach Vyre. Check your connection and try again.";

/** A failure the product reported, as the surface gets it: plain words for the person, the code for support. */
export class DataError extends Error {
  readonly sentence: string;
  readonly code: string | undefined;
  readonly traceId: string | undefined;
  /** the refusal's own short name, when the server gave one, for a screen that does something about it */
  get reason(): string | undefined {
    const r = (this.cause as { details?: { reason?: unknown } } | undefined)?.details?.reason;
    return typeof r === "string" ? r : undefined;
  }
  constructor(sentence: string, code?: string, traceId?: string, cause?: unknown) {
    super(sentence, { cause });
    this.name = "DataError";
    this.sentence = sentence;
    this.code = code;
    this.traceId = traceId;
  }
}

/** The product has no answer for this name yet (it is in the surface's GAPS.md). A live action rejects with it; a live read resolves null. */
export class NotAvailableError extends Error {
  readonly sentence = "This does not work here.";
  readonly what: string;
  constructor(name: string) {
    super(`not available: ${name}`);
    this.name = "NotAvailableError";
    this.what = name;
  }
}

/** What a sample can do besides return a value: tell watchers that something changed. */
export interface SampleHelpers {
  /** Re-run every watched query now (a sample action that changed state calls this; every act also does it afterwards). */
  invalidate(): void;
  /** The harness's clock, for a sample that depends on the time. */
  now(): number;
}

export type SampleFn = (input: unknown, h: SampleHelpers) => unknown | Promise<unknown>;
// written as a union of the data shapes and the function (not `unknown`) so a function written in a SampleSet is typed from the context
export type SampleEntry =
  | SampleFn
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly unknown[]
  | { readonly [k: string]: unknown };

/**
 * A surface's sample.ts exports one of these: every query and action it asks, by name. A stream is `"stream:<name>"`: a list of recorded frames,
 * or a function returning `{ frames, every? }` (every: ms between frames, default 100).
 */
export type SampleSet = Record<string, SampleEntry>;

/** A further call a map may make when one capability does not hold everything a screen shows. */
export type LiveCall = (cap: string, input: unknown) => Promise<unknown>;

/** How one name maps onto a capability of the product. */
export interface LiveMap {
  /** The capability to call, as the app names it (e.g. "chats.list"). */
  cap: string;
  /** Surface input to capability input. Default: the input as is. May be a promise, when something has to happen first (a chosen file is stored). */
  input?: (input: unknown, call?: LiveCall, client?: LiveClient) => unknown;
  /** Capability answer to the shape the surface's Queries declares. Default: the answer as is. It may read more first (the names of a message's files). */
  out?: (answer: unknown, input: unknown, also?: unknown, call?: LiveCall, client?: LiveClient) => unknown;
  /** A second read for the same answer: `out` gets it as its third argument. When it fails the whole read fails, unless it is `refusable` and the server says no (a `permission.` code): then `out` gets undefined. */
  also?: { cap: string; input?: (input: unknown) => unknown; refusable?: boolean };
  /** What a watch hands over when the thing read is no longer there. Without it the last answer stays on screen. */
  gone?: unknown;
  /** The least time between two re-reads of this watch that other people's changes ask for, where the capability's own (`changes.quietMs`) would hold other readers too. */
  quietMs?: number;
}

/**
 * A live stream: a capability hands out a one-time address (the ticket opens once), the provider opens a socket on it, and opens a new ticket at every reconnect.
 */
export interface LiveStreamMap {
  cap: string;
  input?: (input: unknown) => unknown;
  /** The Space-relative or absolute path of the socket, from the capability's answer. */
  path: (answer: unknown) => string;
  /** One message from the socket to the frame a surface gets. Default: JSON parse of text, binary as is. */
  parse?: (data: unknown) => unknown;
  /** One message from the surface to the wire. Default: JSON text. */
  encode?: (msg: unknown) => string | ArrayBuffer;
  /** The first message up, from the capability's answer: a ticket that may not stand in the address. A stream answered with `{ t: "refused" }` waits longer before each new try. */
  hello?: (answer: unknown) => unknown;
  /** Keep-alive: send `message` every `everyMs`; no frame for twice that long means the link is dead and it reconnects. */
  ping?: { everyMs: number; message: unknown };
}

/** A surface's live.ts exports this: gets, actions and streams, by the same names its queries.ts declares. */
export interface LiveMaps {
  get?: Record<string, LiveMap>;
  act?: Record<string, LiveMap>;
  stream?: Record<string, LiveStreamMap>;
}

/** The part of a browser WebSocket the live provider uses (a test gives it a fake). */
export interface SocketLike {
  send(data: string | ArrayBuffer): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

/** The part of the app's runtime the live provider needs (ShellRuntime has all of it). */
export interface LiveClient {
  /** One capability call as the signed-in person; rejects with the capability's error. */
  call(cap: string, input: unknown): Promise<unknown>;
  /** Sends a large file's bytes to the one-time address the server handed out. Absent: only small files can be sent. */
  putBlob?(url: string, bytes: Uint8Array): Promise<void>;
  /** The Space changed (any capability's data): what a watched query follows. `work`: only work moved (calm.ts). Absent: a watch answers once. */
  changes?: {
    /** `typed`: only keys went to a terminal, so a read with a quiet time is left alone. */
    subscribe(listener: (work?: boolean, now?: boolean, typed?: boolean) => void): () => void;
    /** True when every change in the Space comes through here. The Chrome panel hears only of its held cards, so it does not say so. */
    every?: boolean;
    /** By capability: the least time between two re-reads that other people's changes ask for. The person's own action (`now`) never waits. */
    quietMs?: Readonly<Record<string, number>>;
    /** How long this read is still held back from a tick that is not the person's own `now`. */
    held?: (cap: string) => number;
  };
  /** The last answer to a read that the app holds or this device saved: drawn at once, then read again. */
  recall?(cap: string, input?: Record<string, unknown>): unknown;
  /** Did the Space answer and refuse (not: could not be reached)? A saved answer it refuses is taken off the screen. */
  refused?(error: unknown): boolean;
  /** The Space's address, put in front of a stream's path and turned into ws:. */
  baseUrl?: string;
  /** Opens a socket on an address. The app supplies it (apps/app/src/v2/socket.ts); without it every stream says unavailable. */
  socket?(url: string): SocketLike;
  /** Who and where: answers the built-in names session.me, session.space, session.principals and session.spaces (a surface never maps these). Absent: they are not available. */
  session?: {
    read(key: "me" | "space" | "principals" | "spaces"): unknown;
    subscribe(listener: () => void): () => void;
  };
  /** The turns being written now, from the open sync socket: answers the built-in stream session.turns. Absent: that stream is unavailable. */
  turns?: TurnsSource;
  /** The huddle frames on the open sync socket: answers the built-in stream session.frames. Absent: that stream is unavailable. */
  frames?: FramesSource;
  /** A failure as one plain sentence (the app's errorSentence). */
  sentence?(e: unknown): string;
}

export type { Clock };
