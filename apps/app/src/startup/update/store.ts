// The app's one view of updates: the desktop shell's commands (src-tauri/src/updater.rs) and what the last check found, shared by the start, the Settings row and the dot on Settings.
// In a browser or on a phone there is no shell: the page itself is the new version as soon as it loads (the service worker fetches navigations from the network first), so only What's new applies.
import type { Progress, Store, UpdateCheck, WhatsNew } from "./model.ts";
import { deviceNow } from "../../shell/device-now.ts";
import { parseWhatsNew } from "./model.ts";
import { askServers, followed, holdFor, markGone } from "./servers.ts";
import type { ServerAt } from "./servers.ts";
import { fetchWhatsNew } from "../../../../../client/src/gateway/whats-new.ts";

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
type Listen = (event: string, handler: (e: { payload: unknown }) => void) => Promise<() => void>;
interface TauriLike {
  core?: { invoke?: Invoke };
  event?: { listen?: Listen };
}

export const PROGRESS_EVENT = "vyre://update-progress";

export interface DesktopUpdates {
  /** The startup check: waits up to `waitMs` for it, then says what is known ("checking" when it has not answered). */
  startup(waitMs: number): Promise<UpdateCheck>;
  /** Check again now. A failure comes back as words. */
  check(): Promise<UpdateCheck>;
  /** Download, verify, stop the background service, install and restart. Resolves only if something failed before the restart; `onProgress` hears each step. */
  install(onProgress?: (p: Progress) => void): Promise<void>;
  /** "Stop and update now": end the replies still running here, cleanly, and go on with the install. Only while the wait is on. */
  stopNow(): Promise<void>;
  /** "Later": leave the wait with nothing stopped and nothing installed; the update is found again at the next start. Only while the wait is on. */
  later(): Promise<void>;
}

const after = (ms: number): Promise<null> =>
  new Promise((done) => {
    setTimeout(() => done(null), ms);
  });

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** The shell's answer, read strictly: anything it cannot read is a failed check. */
export function readCheck(r: unknown): UpdateCheck {
  const o = (r ?? {}) as Record<string, unknown>;
  const current = str(o["current"]),
    channel = str(o["channel"]);
  if (!current || !channel) throw new Error("The update server gave an answer Vyre could not read.");
  const version = str(o["version"]);
  const phase =
    o["phase"] === "checking" || o["phase"] === "failed" || o["phase"] === "none" || o["phase"] === "available"
      ? o["phase"]
      : version
        ? "available"
        : "none";
  return {
    phase,
    current,
    channel,
    version,
    notes: str(o["notes"]),
    checkedAt: typeof o["checkedAt"] === "number" ? o["checkedAt"] : null,
  };
}

export function readProgress(v: unknown): Progress | null {
  const o = (v ?? {}) as Record<string, unknown>;
  const phases = ["download", "verify", "waiting", "stopping", "installing", "restarting"] as const;
  const phase = phases.find((p) => p === o["phase"]);
  if (!phase) return null;
  const n = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : 0);
  const chats = Array.isArray(o["chats"])
    ? o["chats"].filter((c): c is string => typeof c === "string" && c.trim() !== "").slice(0, 6)
    : [];
  return {
    phase,
    downloaded: n(o["downloaded"]),
    total: typeof o["total"] === "number" && o["total"] > 0 ? o["total"] : null,
    ...(typeof o["turns"] === "number" ? { turns: o["turns"] } : {}),
    ...(chats.length > 0 ? { chats } : {}),
    ...(typeof o["left"] === "number" && o["left"] >= 0 ? { left: o["left"] } : {}),
    ...(typeof o["of"] === "number" && o["of"] > 0 ? { of: o["of"] } : {}),
  };
}

/** The update was not started because a Space's server is not on that version yet. Its message is the sentence for the person. */
export class HeldUpdate extends Error {}

/** The shell's update commands; undefined in a browser. Every way to an update goes through here, so this is where one that would run ahead of a server is held. */
export function desktopUpdates(
  tauri: TauriLike | undefined = (globalThis as { __TAURI__?: TauriLike }).__TAURI__,
  servers: () => Promise<ServerAt[]> = async () => markGone(await askServers(), localStore(), deviceNow()),
): DesktopUpdates | undefined {
  const invoke = tauri?.core?.invoke;
  if (!invoke) return undefined;
  const listen = tauri?.event?.listen;
  /** The shell looked in the app's own channel. When the Spaces run a beta (or the app does), what counts is the version they run: look for that one. Then: may it go on now? */
  const withServers = async (own: UpdateCheck, all: readonly ServerAt[]): Promise<UpdateCheck> => {
    const follow = followed(own.current, all);
    let c = own;
    if (follow !== null) {
      try {
        c = readCheck(await invoke("check_desktop_update", { follow }));
        // that beta is not for this app (a release app takes nothing the beta key signed): its own release still counts, and the shell looks again so that is the one it would install
        if (c.phase === "none" && own.phase === "available") c = readCheck(await invoke("check_desktop_update"));
      } catch {
        // that version could not be looked up: what the first look found still stands, and is held like any other
        c = own;
      }
    }
    if (c.phase !== "available" || !c.version) return c;
    const hold = holdFor(c.version, c.current, all);
    return hold ? { ...c, hold } : c;
  };
  /** Asked once more right before the install: the check may be hours old, and a server can have gone back since. */
  const mayInstall = async (): Promise<void> => {
    const all = await servers();
    if (all.length === 0) return;
    const c = readCheck(await invoke("startup_update", { waitMs: 0 }));
    if (!c.version) throw new HeldUpdate("Vyre could not see which version is new. Check again, then update.");
    const hold = holdFor(c.version, c.current, all);
    if (!hold) return;
    setUpdateState({ check: { ...c, hold } });
    throw new HeldUpdate(hold);
  };
  return {
    async startup(waitMs) {
      const wait = Math.max(0, Math.min(10_000, Math.round(waitMs)));
      const all = servers();
      // a Space that is slow to answer never holds the start: then the app opens, and the late answer lights Settings
      const late = after(wait);
      const own = readCheck(await invoke("startup_update", { waitMs: wait }));
      const answer = all.then((s) => withServers(own, s));
      if (own.phase === "available") return answer;
      return (await Promise.race([answer, late])) ?? { ...own, phase: "checking" };
    },
    async check() {
      const [own, all] = await Promise.all([invoke("check_desktop_update").then(readCheck), servers()]);
      return withServers(own, all);
    },
    async stopNow() {
      await invoke("update_stop_now");
    },
    async later() {
      await invoke("update_later");
    },
    async install(onProgress) {
      await mayInstall();
      let off: (() => void) | undefined;
      if (onProgress && listen) {
        try {
          off = await listen(PROGRESS_EVENT, (e) => {
            const p = readProgress(e.payload);
            if (p) onProgress(p);
          });
        } catch {
          off = undefined;
        }
      }
      try {
        await invoke("install_desktop_update");
      } finally {
        off?.();
      }
    },
  };
}

// ---- what the last check found, for Settings and the rail dot

export interface UpdateState {
  check: UpdateCheck | null;
  installing: boolean;
}
let state: UpdateState = { check: null, installing: false };
const listeners = new Set<() => void>();

export const updateState = (): UpdateState => state;
export function subscribeUpdates(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function setUpdateState(next: Partial<UpdateState>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}
/** Tests. */
export function resetUpdateState(): void {
  state = { check: null, installing: false };
}

/** A newer version is there and not being installed: the Settings row and the dot. */
export const updateWaiting = (s: UpdateState): boolean =>
  !s.installing && !s.check?.hold && s.check?.phase === "available" && s.check.version !== null;

// ---- the release's own What's new, from the build

export function localStore(): Store | null {
  try {
    return (globalThis as { localStorage?: Store }).localStorage ?? null;
  } catch {
    return null;
  }
}

let notes: Promise<WhatsNew | null> | null = null;
/** whats-new.json beside the page, read once per open. Offline or missing is nothing. */
export function loadWhatsNew(read: () => Promise<unknown> = () => fetchWhatsNew()): Promise<WhatsNew | null> {
  notes ??= read().then(parseWhatsNew, () => null);
  return notes;
}
/** Tests. */
export function resetWhatsNew(): void {
  notes = null;
}
