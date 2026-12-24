// Join logic with no rendering: the stage machine, the validity of each step, username and password rules (spec 3.13).
// The screens only dispatch actions and paint the state, so every rule here is tested without a renderer.

export type Stage = "connect" | "accept" | "steps" | "run" | "done" | "signin" | "expired";
export type AiChoice = "sub" | "key" | "admin" | "none";
export type SignInMode = "pw" | "totp";
export type ConnectIntent = "signin" | "onboarding";

export interface JoinInvite {
  space: string;
  /** the address label shown after the username, e.g. northwind in @dana.northwind */
  host: string;
  by: string;
  role: string;
  email?: string;
  /** server-supplied display marker, shown only as a continuity hint and never used to authenticate a Space */
  fingerprint?: string;
  /** names a person starts with, when the invite carries them */
  names?: { first: string; last: string };
  deviceName?: string;
  /** the agents and projects the person starts in; the section is left out when none are given */
  starting?: { agents: string[]; projects: string[] };
  sso: string[];
  github: boolean;
  /** nobody owns this Space yet: its one-time claim link has not been used (the sign-in page says how to claim it) */
  unclaimed?: boolean;
  /** an admin has provided a shared AI key */
  adminKey: boolean;
}

export interface FlowState {
  stage: Stage;
  step: 0 | 1 | 2 | 3;
  first: string;
  last: string;
  photo: string;
  user: string;
  pw: string;
  pw2: string;
  device: string;
  /** false: none, "new": being made in the sheet, true: made and saved */
  rec: false | "new" | true;
  code: string;
  saved: boolean;
  sheet: boolean;
  ai: AiChoice;
  key: string;
  aiProvider: "openrouter" | "anthropic" | "openai";
  /** "subok": the subscription sign-in finished */
  note: "" | "subok" | "dl";
  si: SignInMode;
  siUser: string;
  siPw: string;
  siCode: string;
  spaceAddress: string;
  spaceIntent: ConnectIntent;
  spaceResolving: boolean;
  spaceError: string;
  run: number;
  dir: 1 | -1;
  error: string;
  /** The username the Space itself refused: the person sees it as taken until they choose another. */
  refused: string;
}

export const RUN_STEPS = (space: string): string[] => [
  "Securing your keys",
  `Joining ${space}`,
  "Syncing your projects",
  "Waking your assistant",
];

export function initialState(invite: JoinInvite, over: Partial<FlowState> = {}): FlowState {
  return {
    stage: "accept",
    step: 0,
    first: invite.names?.first ?? "",
    last: invite.names?.last ?? "",
    photo: "",
    user: "",
    pw: "",
    pw2: "",
    device: invite.deviceName ?? deviceNameOf(),
    rec: false,
    code: "",
    saved: false,
    sheet: false,
    // the AI account is asked once, on the card that opens after joining (prototype scene member-4-ai), so the join itself starts no sign-in
    ai: invite.adminKey ? "admin" : "none",
    key: "",
    aiProvider: "openrouter",
    note: "",
    si: "pw",
    siUser: "",
    siPw: "",
    siCode: "",
    spaceAddress: "",
    spaceIntent: "signin",
    spaceResolving: false,
    spaceError: "",
    run: 0,
    dir: 1,
    error: "",
    refused: "",
    ...over,
  };
}

// ---- rules

/** 0 to 4: length 8 and 12, mixed case or letters with digits, a symbol or 16 characters. */
export function strength(p: string): number {
  if (!p) return 0;
  let s = 0;
  if (p.length >= 8) s++;
  if (p.length >= 12) s++;
  if ((/[A-Z]/.test(p) && /[a-z]/.test(p)) || (/\d/.test(p) && /[a-z]/i.test(p))) s++;
  if (/[^A-Za-z0-9]/.test(p) || p.length >= 16) s++;
  return Math.min(4, s);
}
/** The meter has three segments. */
export const meter = (s: number): 0 | 1 | 2 | 3 => (s >= 3 ? 3 : (s as 0 | 1 | 2));
/** The one password rule of every entry form: the server's own minimum. Strength is advice, never a gate. */
export const PASSWORD_MIN = 8;
export const usernameOk = (u: string): boolean => /^[a-z][a-z0-9._-]{2,23}$/.test(u);
export const cleanUsername = (raw: string): string => raw.toLowerCase().replace(/\s/g, "");

/** The zone every person's Space address lives under unless they bring their own domain. */
const SPACE_ZONE = "vyre.run";
/** The name this device starts with, from what the browser says it is, so nobody has to invent one to go on. */
export function deviceNameOf(ua: string = globalThis.navigator?.userAgent ?? ""): string {
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "";
  const os = /iPhone|iPad/.test(ua)
    ? "iPhone"
    : /Android/.test(ua)
      ? "Android"
      : /Macintosh/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return browser && os ? `${browser} on ${os}` : "This device";
}

/**
 * The device every sign-in, join, owner claim, reset and recovery registers, one answer for all of them: the desktop app is "Vyre desktop" (a computer that runs terminals and chats), a browser is
 * named from what it says it is ("Chrome on Mac"), or "Web browser" when it says nothing useful.
 */
export function deviceFor(
  deviceClass: "desktop" | "web",
  ua?: string,
): { deviceName: string; deviceClass: "desktop" | "web" } {
  if (deviceClass === "desktop") return { deviceName: "Vyre desktop", deviceClass };
  const named = deviceNameOf(ua);
  return { deviceName: named === "This device" ? "Web browser" : named, deviceClass };
}

/** A bare name (northwind) is that name under vyre.run: the host it means, or null when what was typed is not a bare name. The one rule every address box shares. */
export function bareSpaceName(raw: string): string | null {
  const typed = raw.trim();
  return /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/i.test(typed) && typed.toLowerCase() !== "localhost"
    ? `${typed.toLowerCase()}.${SPACE_ZONE}`
    : null;
}

/** A Space is always reached through an explicit HTTP(S) address, never through the Tauri device daemon. A bare name is that name under vyre.run. */
export function normalizeSpaceAddress(raw: string): string | null {
  const typed = raw.trim();
  if (!typed) return null;
  const value = bareSpaceName(typed) ?? typed;
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^https?:\/\//i.test(value)) return null;
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    if ((url.protocol !== "https:" && (url.protocol !== "http:" || !local)) || !url.hostname) return null;
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.origin}${path}`;
  } catch {
    return null;
  }
}

/** Resolving is the boundary between a typed address and a verified Space identity. */
export async function resolveSpaceInvite(
  address: string,
  resolve: (normalizedAddress: string) => Promise<JoinInvite>,
): Promise<JoinInvite> {
  const normalized = normalizeSpaceAddress(address);
  if (!normalized) throw new Error("Enter a valid HTTPS Space address, or a local development address.");
  return resolve(normalized);
}

/** Keeps late network responses from replacing a newer Space or touching an unmounted flow. */
export interface SpaceResolutionGate {
  begin(): number;
  invalidate(): void;
  isCurrent(request: number): boolean;
  dispose(): void;
}
export function createSpaceResolutionGate(): SpaceResolutionGate {
  let latest = 0;
  let mounted = true;
  return {
    begin: () => ++latest,
    invalidate: () => {
      latest++;
    },
    isCurrent: (request) => mounted && request === latest,
    dispose: () => {
      mounted = false;
    },
  };
}

export function suggestions(first: string, last: string, current: string, ok: (u: string) => boolean): string[] {
  const f = first
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  const l = last
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  const all = [f && l ? `${f}.${l}` : "", f && l ? `${f}${l[0]}` : "", f ? `${f}-ops` : ""];
  return all.filter((x) => x && x !== current && usernameOk(x) && ok(x)).slice(0, 3);
}

export const fullName = (s: Pick<FlowState, "first" | "last">): string => `${s.first.trim()} ${s.last.trim()}`.trim();
export const initials = (s: Pick<FlowState, "first" | "last">): string =>
  ((s.first.trim()[0] ?? "") + (s.last.trim()[0] ?? "") || "?").toUpperCase();

export interface Rules {
  isTaken: (username: string) => boolean;
}

/** Whether Continue is enabled on the current step. */
export function valid(s: FlowState, r: Rules): boolean {
  if (s.stage !== "steps") return false;
  if (s.step === 0) return !!s.first.trim() && !!s.last.trim();
  if (s.step === 1)
    return (
      usernameOk(s.user) && !r.isTaken(s.user) && s.user !== s.refused && s.pw.length >= PASSWORD_MIN && s.pw2 === s.pw
    );
  // prototype scene member-1-join: the device name is never asked (it defaults to this computer's or browser's name, Settings changes it) and the AI account is asked once, after joining
  return !s.rec || s.saved;
}

export function signInValid(s: FlowState): boolean {
  return s.si === "totp" ? /^\d{6}$/.test(s.siCode) : !!s.siUser.trim() && !!s.siPw;
}

// ---- actions

export type Action =
  | { t: "set"; patch: Partial<FlowState> }
  | { t: "web" }
  | { t: "signin" }
  | { t: "back" }
  | { t: "next" }
  | { t: "recovery_open"; code: string }
  | { t: "recovery_close" }
  | { t: "recovery_done" }
  | { t: "pick_ai"; ai: AiChoice }
  | { t: "space_resolving"; intent: ConnectIntent }
  | { t: "space_resolved" }
  | { t: "space_failed"; message: string }
  | { t: "run_tick"; total: number }
  | { t: "run_done" }
  | { t: "failed"; message: string; step?: FlowState["step"] };

/** The one transition function. `next` on the last step starts the run; on sign-in it moves to the second factor or finishes. */
export function reduce(s: FlowState, a: Action, r: Rules): FlowState {
  switch (a.t) {
    case "set":
      return { ...s, ...a.patch };
    case "web":
      return { ...s, stage: "steps", step: 0, dir: 1 };
    case "signin":
      return { ...s, stage: "signin", si: "pw", dir: 1 };
    case "back": {
      if (s.stage === "signin")
        return s.si === "totp" ? { ...s, si: "pw", dir: -1 } : { ...s, stage: "accept", dir: -1 };
      if (s.stage !== "steps") return s;
      if (s.step === 0) return { ...s, stage: "accept", dir: -1 };
      return { ...s, step: (s.step - 1) as FlowState["step"], dir: -1, error: "" };
    }
    case "next": {
      if (s.stage === "signin") {
        if (!signInValid(s)) return s;
        return s.si === "pw" ? { ...s, si: "totp", dir: 1 } : { ...s, stage: "done", dir: 1 };
      }
      if (s.stage !== "steps" || s.sheet || !valid(s, r)) return s;
      if (s.step === 2) return { ...s, stage: "run", run: 0, dir: 1, error: "" };
      return { ...s, step: (s.step + 1) as FlowState["step"], dir: 1, error: "" };
    }
    case "recovery_open":
      return { ...s, sheet: true, rec: s.rec || "new", code: s.code || a.code };
    case "recovery_close":
      return s.rec === "new" ? { ...s, sheet: false, rec: false, saved: false, code: "" } : { ...s, sheet: false };
    case "recovery_done":
      return s.saved ? { ...s, sheet: false, rec: true } : s;
    case "pick_ai":
      return { ...s, ai: a.ai };
    case "space_resolving":
      return s.stage === "connect" ? { ...s, spaceIntent: a.intent, spaceResolving: true, spaceError: "" } : s;
    case "space_resolved":
      return s.stage === "connect"
        ? {
            ...s,
            stage: s.spaceIntent === "signin" ? "signin" : "accept",
            si: "pw",
            siUser: "",
            siPw: "",
            siCode: "",
            spaceResolving: false,
            spaceError: "",
            error: "",
          }
        : s;
    case "space_failed":
      return s.stage === "connect" ? { ...s, spaceResolving: false, spaceError: a.message } : s;
    case "run_tick":
      return s.stage === "run" ? { ...s, run: Math.min(a.total, s.run + 1) } : s;
    case "run_done":
      return s.stage === "run" ? { ...s, stage: "done", dir: 1 } : s;
    case "failed":
      return {
        ...s,
        stage: "steps",
        step: a.step ?? 2,
        error: a.message,
        refused: a.step === 1 ? s.user : s.refused,
        run: 0,
        dir: -1,
      };
  }
}

/** Refresh display metadata only for the destination the current flow already names. */
export function refreshJoinInvite(current: JoinInvite, incoming: JoinInvite): JoinInvite {
  return current.host.trim().toLowerCase() === incoming.host.trim().toLowerCase() ? incoming : current;
}

/** A Space's key code as people compare it: lower case, in groups of four (the Console shows the same code and the claim card the same words). */
export const groupFingerprint = (raw: string): string =>
  (
    raw
      .replace(/\s+/g, "")
      .toLowerCase()
      .match(/.{1,4}/g) ?? []
  ).join(" ");

/** The line under a first sign-in or join: the code is how a person knows it is the right server, so it is shown wherever the Space has one, an invite link's included (the walker, 15 Nov, saw no code on the join screens). */
export const ADMIN_CODE_LINE = "Check this code matches the one your admin sees:";
export const adminCode = (invite: { fingerprint?: string }, _state?: { spaceAddress: string }): string | null =>
  invite.fingerprint ? groupFingerprint(invite.fingerprint) : null;

/** What the sign-in page says for a Space nobody has claimed: where the one-time link is and what to do with it. */
export const UNCLAIMED_LINE =
  "The person who set this server up claims it with a one-time link. The server wrote it to logs/claim-link.txt in its data folder and printed it when it started. The link lasts 24 hours; restarting the server writes a new one. Open it, choose a username and password, then come back here.";
