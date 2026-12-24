// What this device keeps between launches so the shell paints at once: the Space's address, the session token and the Space's card (name, kind, kit), so the frame can draw before
// any request returns. The token is the device session of the signed-in person; signing out or a 401 removes it. Web keeps it in localStorage until the secure store lands on native.
import { spaceLabel } from "../spaces/space-label.ts";
import type { SpaceDef } from "../spaces/model.ts";

import { forgetDrafts } from "../../places/chats/conversation/drafts.ts";
import { forgetNotesTab } from "../../places/chats/notes/notes-tab.ts";
import { kept } from "./kept.ts";
import { dropUnsent } from "./unsent-box.ts";
import { clearRecordNames } from "../../places/records/recordpage/name-hint.ts";
const KEY = "vyre.session.v1";

export interface StoredSession {
  baseUrl: string;
  token: string;
  def: SpaceDef;
  personId: string;
  /** Server-supplied continuity marker. It can detect a changed response, but does not authenticate the Space. */
  marker: string;
  /** The username typed at sign-in or claim, kept so Settings can start the handle from it. Optional: other ways in (GitHub, single sign-on, a pair code) do not type one. */
  username?: string;
  /** The person's name as they wrote it, kept so the lock screen can greet them with no Space to ask. */
  displayName?: string;
  /** The sync epoch this device agreed with the server; absent until the first live hello. */
  syncEpoch?: number;
}
export interface KeyValueStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface VerifiedSpace {
  id: string;
  marker: string;
}
/** Optional continuity checks from local state; these are mismatch signals, not trust anchors. */
export interface SpaceContinuityHint {
  id?: string;
  marker?: string;
}
interface OpenedSession {
  def: Pick<SpaceDef, "spaceId">;
  me: { id: string; name?: string };
  close(): void;
}

/** `fingerprint` is the current anonymous display marker returned by the contract, never used to authenticate a Space. */
export interface SignInOptions {
  name: string;
  fingerprint: string;
  password: boolean;
  github: boolean;
  sso: Array<{ key: string; title: string }>;
  secondFactorRequired: boolean;
  /** nobody owns the Space yet: its one-time claim link is still unused */
  unclaimed?: boolean;
}
export interface SignInAnswer {
  status: "ok" | "second_factor_required";
  session?: { token: string };
}

export const browserStore = (): KeyValueStore | undefined => (globalThis as { localStorage?: KeyValueStore }).localStorage;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

const sessions = (store: KeyValueStore | undefined): Record<string, StoredSession> => {
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return {};
    const j: unknown = JSON.parse(raw);
    const list = isObj(j) && isObj(j["sessions"]) ? j["sessions"] : isObj(j) ? { [String(j["baseUrl"] ?? "")]: j } : {};
    const valid: Record<string, StoredSession> = {};
    for (const candidate of Object.values(list)) {
      if (
        !isObj(candidate) ||
        typeof candidate["baseUrl"] !== "string" ||
        typeof candidate["token"] !== "string" ||
        typeof candidate["personId"] !== "string" ||
        typeof candidate["marker"] !== "string" ||
        !isObj(candidate["def"])
      )
        continue;
      const def = candidate["def"];
      if (typeof def["spaceId"] !== "string" || typeof def["name"] !== "string") continue;
      // a session kept before its Space learnt its name holds the id as the name: it is read as the address (spaces/space-label.ts)
      const kept = candidate as unknown as StoredSession;
      valid[candidate["baseUrl"]] = { ...kept, def: { ...kept.def, name: spaceLabel(kept.def.name, kept.baseUrl) } };
    }
    return valid;
  } catch {
    return {};
  }
};

export function readStored(store: KeyValueStore | undefined = browserStore(), baseUrl?: string): StoredSession | null {
  const all = sessions(store);
  return baseUrl ? (all[baseUrl] ?? null) : (Object.values(all)[0] ?? null);
}

/** Saved sessions are hints only: every activation still verifies the authenticated Space. */
export function readStoredSessions(store: KeyValueStore | undefined = browserStore()): StoredSession[] {
  return Object.values(sessions(store)).filter((candidate) => {
    try {
      const url = new URL(candidate.baseUrl),
        def = candidate.def;
      return (
        !url.username &&
        !url.password &&
        spaceEndpoint(candidate.baseUrl) === candidate.baseUrl &&
        !!candidate.token &&
        !!candidate.personId &&
        (def.kind === "personal" || def.kind === "team") &&
        typeof def.kit === "string" &&
        typeof def.skinDefault === "string" &&
        Array.isArray(def.tint) &&
        def.tint.length === 2 &&
        def.tint.every((value) => typeof value === "string") &&
        !!def.counts &&
        !!def.dots
      );
    } catch {
      return false;
    }
  });
}

/** Who the lock screen greets: the first name of the display name. The username is only a stand-in for a session saved before the display name was kept. */
export const lockName = (s: Pick<StoredSession, "displayName" | "username">): string =>
  (s.displayName?.trim().split(/\s+/)[0] || s.username) ?? "";

/** A managed Personal profile keeps its Space identity when its loopback port changes. */
export function readStoredSpace(
  spaceId: string,
  store: KeyValueStore | undefined = browserStore(),
): StoredSession | null {
  return Object.values(sessions(store)).find((s) => s.def.spaceId === spaceId) ?? null;
}

/** This computer's own Personal Space, saved at whatever loopback port it last ran on. Its daemon takes a new port on every start (an update, a restart), so its session is found by kind, not address,
 * and the gate then verifies it at the new address (SessionGate resumePersonal) before using it. */
export function readStoredPersonal(store: KeyValueStore | undefined = browserStore()): StoredSession | null {
  return Object.values(sessions(store)).find((s) => s.def.kind === "personal" && isLoopbackAddress(s.baseUrl)) ?? null;
}
const isLoopbackAddress = (value: string): boolean => {
  try {
    const h = new URL(value).hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
  } catch {
    return false;
  }
};

/** The gate never carries a prior Space across an address change. */
export function phaseForStoredAddress<T>(stored: T | null): { kind: "signin" } | { kind: "shell"; stored: T } {
  return stored ? { kind: "shell", stored } : { kind: "signin" };
}

export function writeStored(s: StoredSession, store: KeyValueStore | undefined = browserStore()): void {
  try {
    store?.setItem(KEY, JSON.stringify({ sessions: { ...sessions(store), [s.baseUrl]: s } }));
  } catch {
    /* blocked storage: the session lasts until the page closes */
  }
}

/**
 * Saves what an open page learned about its own session (the Space's card, a name) without bringing back a session that was removed meanwhile: signed out in another tab, or cleared from the
 * browser while this page's request was still on its way. `heldAtStart` is whether this device held that session when the page began; a session the page is saving for the first time
 * (it was never held) is written as before.
 */
export function rewriteStored(
  next: StoredSession,
  heldAtStart: boolean,
  store: KeyValueStore | undefined = browserStore(),
): void {
  if (heldAtStart) {
    const now = readStored(store, next.baseUrl);
    if (!now || now.token !== next.token) return;
  }
  writeStored(next, store);
}

export function clearStored(store: KeyValueStore | undefined = browserStore(), baseUrl?: string): void {
  forgetNotesTab(); // the next person to sign in starts on Notes, not on this person's tab
  clearRecordNames(); // and sees none of the record names this person had open
  // a sign-out forgets what the person had half written on this browser (drafts are kept per person): the people of the sessions that end, or everyone when every session ends
  try {
    const held = sessions(store);
    // words still on their way are one person's: they go with the sign-out
    for (const s of baseUrl ? [held[baseUrl]] : Object.values(held)) if (s) dropUnsent(store, s.def.spaceId);
    forgetDrafts(store as never, baseUrl ? (held[baseUrl] ? [held[baseUrl]!.personId] : []) : undefined);
  } catch {
    /* blocked storage */
  }
  // and what this device kept of the Space's answers for that person (session/kept.ts): a sign-out, a session the server ended, a purge and a Space that changed all come through here
  try {
    const held = sessions(store);
    const gone = baseUrl ? held[baseUrl] : undefined;
    if (!baseUrl) kept().forget();
    else if (gone) kept().forget({ baseUrl, personId: gone.personId, spaceId: gone.def.spaceId });
  } catch {
    /* nothing was kept */
  }
  try {
    if (!baseUrl) {
      store?.removeItem(KEY);
      return;
    }
    const all = sessions(store);
    delete all[baseUrl];
    if (Object.keys(all).length === 0) store?.removeItem(KEY);
    else store?.setItem(KEY, JSON.stringify({ sessions: all }));
  } catch {
    /* blocked storage */
  }
}

/** Opens a signed-in session first, then persists only after authenticated Space ID continuity checks. */
export async function openVerifiedSession<T extends OpenedSession>({
  baseUrl,
  token,
  continuity,
  open,
  getSpace,
  persist = writeStored,
  username,
}: {
  baseUrl: string;
  token: string;
  username?: string;
  continuity?: SpaceContinuityHint;
  open: () => Promise<T>;
  getSpace: () => Promise<VerifiedSpace>;
  persist?: (stored: StoredSession) => void;
}): Promise<StoredSession> {
  const real = await open();
  try {
    const actual = await getSpace();
    if (
      real.def.spaceId !== actual.id ||
      (continuity?.id !== undefined && actual.id !== continuity.id) ||
      (continuity?.marker !== undefined && actual.marker !== continuity.marker)
    )
      throw new Error("This Space no longer matches the session for this address. Check the address and try again.");
    const stored: StoredSession = {
      baseUrl,
      token,
      def: real.def as SpaceDef,
      personId: real.me.id,
      marker: actual.marker,
      ...(username ? { username } : {}),
      ...(real.me.name ? { displayName: real.me.name } : {}),
    };
    persist(stored);
    return stored;
  } finally {
    real.close();
  }
}

/** A first sign-in displays anonymous options, then records only the authenticated Space response for later continuity checks. */
export async function signInAndVerify<T extends OpenedSession>({
  baseUrl,
  continuity,
  discover,
  signIn,
  open,
  getSpace,
  persist,
  afterVerified,
  username,
}: {
  baseUrl: string;
  username?: string;
  continuity?: SpaceContinuityHint;
  discover: () => Promise<SignInOptions>;
  signIn: () => Promise<SignInAnswer>;
  open: () => Promise<T>;
  getSpace: () => Promise<VerifiedSpace>;
  persist?: (stored: StoredSession) => void;
  afterVerified?: (stored: StoredSession) => Promise<void> | void;
}): Promise<
  | { status: "second_factor_required"; options: SignInOptions }
  | { status: "ok"; options: SignInOptions; stored: StoredSession }
> {
  const options = await discover();
  const answer = await signIn();
  if (answer.status === "second_factor_required") return { status: answer.status, options };
  const token = answer.session?.token;
  if (!token) throw new Error("The Space did not return a session. Try again.");
  const stored = await openVerifiedSession({
    baseUrl,
    token,
    ...(username ? { username } : {}),
    ...(continuity ? { continuity } : {}),
    open,
    getSpace,
    ...(persist ? { persist } : {}),
  });
  await afterVerified?.(stored);
  return { status: "ok", options, stored };
}

/** A remembered Space stays open only when its authenticated ID and continuity marker still match this address. */
export async function verifyStoredSession<T extends OpenedSession>({
  stored,
  open,
  getSpace,
}: {
  stored: StoredSession;
  open: () => Promise<T>;
  getSpace: (session: T) => Promise<VerifiedSpace>;
}): Promise<T> {
  const real = await open();
  try {
    const actual = await getSpace(real);
    if (
      real.me.id !== stored.personId ||
      real.def.spaceId !== actual.id ||
      actual.id !== stored.def.spaceId ||
      actual.marker !== stored.marker
    )
      throw new Error("This Space no longer matches the session for this address. Check the address and try again.");
    return real;
  } catch (error) {
    real.close();
    throw error;
  }
}

/** HTTPS is required away from this device; local daemon and development endpoints may use loopback HTTP. */
export function spaceEndpoint(value: string): string | null {
  try {
    const parsed = new URL(value);
    const loopback =
      parsed.hostname.toLowerCase() === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname === "::1";
    return parsed.host && (parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback))
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}

/** The Space's HTTP(S) address for this page: `?space=` when given, else the served origin. Packaged `tauri://` is never a Space. */
export function spaceAddress(
  loc: { origin: string; search: string } | undefined = (
    globalThis as { location?: { origin: string; search: string } }
  ).location,
): string | null {
  if (!loc) return null;
  const q = new URLSearchParams(loc.search).get("space");
  return q === null ? spaceEndpoint(loc.origin) : spaceEndpoint(q);
}
