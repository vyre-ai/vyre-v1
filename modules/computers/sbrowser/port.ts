import { bindBrowserDoor } from "../../../lib/browser-door-port.ts";
// The Space browser as a port (owner decision 6 Nov, DESIGN-agent-workspaces.md): one browser service per Space host, a persistent Chrome profile per agent and per person's Assistant. The module asks this
// port; the server binds the Docker adapter (docker.ts). No process starts and no socket opens here. A profile is named by the agent's id: its cookies, logins and tabs are its own.
export type BrowserAnswer = Record<string, unknown>;

export interface ProfileRow {
  profileId: string;
  /** The Space whose agent this profile is, as its calls said: one Space browser container can serve two Spaces on one computer (two daemons on one Docker engine share `vyre-sbrowser`). */
  spaceId?: string;
  /** When a person last had it in front of them (a view opened or closed, a takeover began or ended, their input): kept longer than an agent's last step (PERSON_GRACE_MS). */
  personSeenAt?: number;
  running: boolean;
  tabs: number;
  busy: boolean;
  /** A person has the controls. */
  takeover: boolean;
  /** Which person. */
  takeoverBy?: string;
  /** People watching its live view. */
  viewers: number;
  lastActiveAt: number;
  held: number;
  paused: boolean;
  /** How many views the person at the controls has open now, and when they last sent input through one: what keeps a takeover in use. */
  holderViews?: number;
  personActiveAt?: number;
  /** Vyre for Chrome in the profile, paired with the Space as the agent: the extensions connected, whether it said hello, and whether the Space opened the browser to the agent's Space. */
  bridge?: { connected: number; hello: boolean; optin: boolean };
}

/** A finished download in a profile's folder inside the browser service, not yet in the agent's Files. */
export interface DownloadRow {
  name: string;
  size: number;
  at: number;
}

/** Where the agent last acted on its page, in the page's own pixels (agentd/chrome.ts Pointer); `seq` counts its actions. */
export interface BrowserPointer {
  seq: number;
  tool: string;
  x: number;
  y: number;
  box?: { x: number; y: number; w: number; h: number };
  label?: string;
  at: number;
}

export interface BrowserToolCall {
  profileId: string;
  /** The capability's mcpName: chrome_open, chrome_click ... */
  tool: string;
  args: Record<string, unknown>;
  timeoutMs: number;
  /** `person` is the person at the controls acting through the live view: browserd lets it through a takeover that holds the agent's tools. */
  by?: "person";
  /** Who the browser belongs to, for its start page: the agent's name and its face (an SVG drawn once, sent when it changes). */
  agent?: { name: string; faceSvg?: string };
  /** The Space this agent works in: Vyre for Chrome in the profile is paired with it, as the agent, so Vault logins fill. */
  space?: string;
  /** The Vault channel of this profile's agent for #Handle.field in the call: held by browserd in memory, for this profile only. */
  fill?: { url: string; token: string };
  /** The start of the browser the refs this act uses were taken under (the `browserStart` of the last snapshot's answer): browserd refuses the act with reason browser_reopened when the browser has
   * started again since, so a stale ref never clicks something else. */
  refsFrom?: string;
  /** On every act: the start of the browser the agent's last answer came from ("" when this daemon has seen none). browserd refuses the act (browser_reopened) when the browser has started since, or
   * would start for it, before any Vault value is asked for. */
  seenFrom?: string;
  /** Who holds the controls as the module's table says (null: nobody). browserd takes on a person it did not know (it restarted); "nobody" never releases a takeover on this path. */
  hold?: string | null;
  /** The chat the call is made in, kept with a tab it opens or works in (agent_tabs). */
  thread?: string;
}

/** One tab the agent opened in its profile (browserd tidy.ts says which, and why it stays). */
export interface BrowserTab {
  id: string;
  url: string;
  title: string;
  used: number;
  thread?: string;
  stays?: "watched" | "typed" | "in_front" | "busy" | "held";
  closesAt?: number;
}

export interface SpaceBrowser {
  /** The tabs the agent opened in its profile. Never starts the service or a browser. */
  tabs?(profileId: string): Promise<BrowserTab[]>;
  /**
   * Start the profile's browser now, with no page asked of it, so the first call of the agent's turn finds it up (lead, 19 Nov: warm before asked). Best effort for the caller to throw away: it can fail
   * (no room in the service, the service not up) and nothing depends on it. A service without it is simply not warmed.
   */
  warm?(a: { profileId: string; space?: string; agentName?: string }): Promise<void>;
  /** Where the agent last acted on its page, for the desk's cursor. A look: it starts nothing and is not use. `asleep` when the browser is not running. */
  pointer?(profileId: string): Promise<{ pointer: BrowserPointer | null } | { asleep: true }>;
  /** Can this host run it at all (the container runtime answers)? When not, an agent keeps browsing where it did before (its own computer, or the person's Chrome). Cheap: the router asks at most every 15 seconds. */
  available(): Promise<boolean>;
  /** 731: a browser made under the other internet setting goes now, not at its next use. Throws when it would not. */
  fitDoor?(): Promise<void>;
  /** One browser tool for one profile. Starts the service and the profile's browser when they are not running. Throws an error with a `code` (timeout, paused, not_found, bad_input, held, unavailable). */
  tool(a: BrowserToolCall): Promise<BrowserAnswer>;
  /** An agent's look at a page it wrote, in a throwaway browser with no profile and no network (browserd preview.ts). `files` (path to base64) with `entry` opens it; without, the call acts on the page
   * already shown. `key` names the one job it is for. */
  pageTool?(a: { key: string; tool: string; args: Record<string, unknown>; files?: Record<string, string>; entry?: string; timeoutMs: number }): Promise<BrowserAnswer>;
  pageEnd?(key: string): Promise<void>;
  /** Finished downloads waiting in the profile's folder (needs no running browser). */
  downloads(profileId: string): Promise<DownloadRow[]>;
  downloadRead(profileId: string, name: string): Promise<Uint8Array>;
  /** The file is in Files: it leaves the browser service. */
  downloadAck(profileId: string, name: string): Promise<void>;
  /** The file is too large to move into Files: the service keeps it out of the list (reported once, never tried again). */
  downloadKeep?(profileId: string, name: string): Promise<void>;
  /** `space`: the Space whose agent it is, kept with the profile (a container two Spaces share). */
  /** `reopened`: the browser was reopened since a person last saw it, so its page was reloaded (the pane says so). */
  takeover(a: { profileId: string; personId: string; space?: string }): Promise<{ reopened?: boolean } | void>;
  /** `before` (ms since the epoch, the host's clock): release only a takeover that began before then, so a release decided on an older reading never undoes a newer takeover. */
  giveBack(profileId: string, o?: { before?: number }): Promise<void>;
  screenshot(profileId: string): Promise<{ bytes: Uint8Array; width: number; height: number }>;
  /**
   * The Computer tab's picture: a look at a browser that is running. It never starts a browser and does not count as use, so a tab left open does not keep the browser awake (its idle clock keeps running); a
   * browser that is not running answers asleep. A service without it is asked with screenshot after a check that the browser runs.
   */
  preview?(profileId: string): Promise<{ bytes: Uint8Array; width: number; height: number } | { asleep: true }>;
  /** Where the live view of a profile is served from, for a ticket the viewer presents. `ws` is browserd's own WebSocket address on the machine that runs it, for the host's relay, never for a viewer. */
  stream(a: {
    profileId: string;
    personId?: string;
  }): Promise<{ transport: "mjpeg"; url: string; ws?: string; width?: number; height?: number }>;
  /**
   * A one-use DevTools ticket for this profile's own browser, bound to the workspace gateway address (`ws://<gateway ip>:<port>`) the agent's shell reaches. Returns browserd's address and port for the
   * gateway listener to forward raw TCP to. Never for a person's own Chrome.
   */
  cdpTicket?(a: { profileId: string; wsBase: string }): Promise<{ ticket: string; address: string; port: number }>;
  /** Replace the profile's Chrome data with a tar whose root entry is the folder `chrome` (the old computer's Chrome user-data). The profile's browser is stopped first. */
  importChrome(profileId: string, tar: Uint8Array): Promise<{ bytes: number }>;
  /** The sites the profile holds cookies for (starts its browser when it is asleep). */
  sessions(profileId: string): Promise<Array<{ site: string; since: number; lastSeen: number }>>;
  /** Clear one site's cookies and storage in the profile. */
  signOut(profileId: string, site: string): Promise<boolean>;
  /** The browser of the profile stops; the folder stays. */
  stop(profileId: string): Promise<void>;
  /**
   * Has this profile ever held Chrome data or sign-ins (its browser ran in it, or it lists sites it was signed in to)? Starts neither a browser nor the container; false for a profile that does not exist.
   * Throws (unavailable) only when it cannot tell (the service's volume is there but there is no container to read it through). Lane f-desktop's move asks this before it puts an old desktop's Chrome in.
   */
  profileUsed(profileId: string): Promise<boolean>;
  /** The agent is gone: the browser stops and the folder is deleted. */
  forget(profileId: string): Promise<void>;
  profiles(): Promise<{ profiles: ProfileRow[]; maxRunning: number }>;
  /** Close the least recently used quiet browser of another Space that has been quiet for `quietMs` (this Space has nothing of its own to close and the service is full). The id, or null. */
  closeOther?(space: string, quietMs: number): Promise<string | null>;
  /** Write this Space into its own profiles' folders that name none yet (so a purge of another install never takes them, and one of this install finds them). How many were marked; -1: the service is not up. */
  /** Tell a running service its daemon is still here (never starts it); asked every half minute, acted on at most every few minutes. */
  keepAlive?(): Promise<void>;
  markSpace?(space: string, profileIds: readonly string[]): Promise<number>;
  health(): Promise<{ ok: boolean; detail?: string }>;
  /** The subnets of the service's own network: a request from one reaches only the Vault channel of the daemon (computerSubnets). */
  subnets?(): string[];
}

let bound: SpaceBrowser | null = null;
const AGENT_PROFILE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/;
/** The host binds the Space browser here; unbound, the chrome_* tools keep using the agent's own computer (or the person's Chrome). */
export function bindSpaceBrowser(b: SpaceBrowser | null): void {
  bound = b;
  const cdp = b?.cdpTicket;
  bindBrowserDoor(
    b && cdp
      ? async (a) => (AGENT_PROFILE_ID.test(a.agentId) ? cdp.call(b, { profileId: a.agentId, wsBase: a.wsBase }) : null)
      : null,
  );
}
export const spaceBrowser = (): SpaceBrowser | null => bound;
