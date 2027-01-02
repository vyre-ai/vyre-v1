// Which screens an address opens. Vyre 2.0 is the front: the plain address, and every 1.0 address whose thing has a place in 2.0, is rewritten to /v2 before the app draws.
// No address, link or button opens the old screens: an old address opens the same thing or place in 2.0, and one 2.0 has no place for opens Home. Only a walk of an old screen sets the mark below, from inside its own browser.
import { parseHash, subjectOf } from "../shell/hash/hash.ts";
import { parseOpenPath } from "../shell/reach/open-link.ts";
import { FIND, placePath } from "./path.ts";

export interface Address {
  pathname: string;
  search: string;
  hash: string;
}

/** Old places and the 2.0 place each one is now. A place not named here has none yet. */
export const PLACES: Readonly<Record<string, string>> = {
  "": "",
  home: "",
  inbox: "",
  chat: "",
  files: "w/files",
  records: "w/data",
  mail: "w/mail",
  automations: "w/autos",
  agents: "w/team",
  vault: "w/vault",
  settings: "w/settings",
  tasks: "w/tasks",
  calendar: "w/calendar",
  sites: "w/apps",
  forms: "w/apps",
  apps: "w/apps",
  console: "w/settings",
};

/** Addresses that are a way in, not a screen: their own pages draw them. */
const DOORS: ReadonlySet<string> = new Set(["claim", "join", "oauth", "open", "chrome", "v2"]);

/** The 2.0 place of one thing, by its kind. Null when 2.0 cannot open that kind yet. */
function placeOfThing(kind: string, id: string): string | null {
  const at = encodeURIComponent(id);
  // for an address under FIND only the Space knows the place: found.ts asks it once the person is signed in
  switch (kind) {
    case "thread":
    case "chat":
    case "message":
      return `${FIND}/thread/${at}`;
    case "project":
      return `p/${at}`;
    case "conversation":
      return `w/mail/${at}`;
    // a page an agent made: the file window shows it by its id
    case "artifact":
    case "file":
      return `w/file/${at}`;
    case "folder":
      return `w/files/${at}`;
    // a short name is a service site's own address, opened by the page at that address; only an id names a page here
    case "site":
      return id.startsWith("sit_") ? `w/file/${at}` : null;
    case "automation":
      return `w/loop/${at}`;
    case "agent":
      return `w/team/${at}`;
    case "post":
      return `w/forum/at/${at}`;
    case "record":
    case "task":
    case "channel":
      return `${FIND}/${kind}/${at}`;
    // a page of the app, as a mail of Vyre names it. The Console it names is where a Space is deleted, which starts in Settings
    case "place":
      return id === "console" ? "w/sys/general" : Object.hasOwn(PLACES, id) ? PLACES[id]! : "";
    default:
      return null;
  }
}

/** The mark a walk of an old screen sets in its own browser (test/getting-in-kit.test.ts). The app never writes it. */
const KEPT = "vyre.walk.old";
interface Tab {
  getItem(key: string): string | null;
  removeItem(key: string): void;
}
const tab = (): Tab | undefined => {
  try {
    return (globalThis as { sessionStorage?: Tab }).sessionStorage;
  } catch {
    // a browser that refuses storage shows 2.0
    return undefined;
  }
};

/** Is this a walk of an old screen? */
export const keepsOld = (): boolean => tab()?.getItem(KEPT) === "1";
export const leaveOld = (): void => tab()?.removeItem(KEPT);

/** To the front, in place of this address: Back never lands here again. */
export function toFront(): void {
  leaveOld();
  (globalThis as { location?: { replace(u: string): void } }).location?.replace("/v2");
}

/** After these waits the move is asked for again. Each is longer than the one before, so a slow line is not started over without end. */
const AGAIN_MS = [1_000, 4_000, 15_000];

/** A move to another address from a page that is still starting. Something else there may write the address at the same moment, and the browser then drops the move without a word:
 * a guest was left on an empty page, and Back to Vyre 2.0 pressed early stayed on the old screens. So it is asked for again while this page is still here. Returns what stops it. */
export function moveForSure(move: () => void): () => void {
  move();
  const waits = AGAIN_MS.map((ms) => setTimeout(move, ms)); // standard-ok: the browser drops a move without any event, so only a wait can tell that this page is still here
  return () => waits.forEach((w) => clearTimeout(w));
}
export const toFrontForSure = (): (() => void) => moveForSure(toFront);

/** A phone has no old screens: this address in the new ones, so a link still opens what it names. */
export function phoneAddress(at: Address): string {
  leaveOld();
  const to = frontAddress(at);
  return to?.startsWith("/v2") ? to : "/v2";
}
export function toPhoneForSure(): () => void {
  const here = (globalThis as { location?: Address & { replace(u: string): void } }).location;
  if (!here) return () => {};
  const to = phoneAddress({ pathname: here.pathname, search: here.search, hash: here.hash });
  return moveForSure(() => here.replace(to));
}

/** The address to show instead, or null to leave this one as it is. */
export function frontAddress({ pathname, search: asked, hash }: Address): string | null {
  if (keepsOld()) return null;
  // ?old is what the old screens were asked for with: it is dropped, wherever it is
  const kept = new URLSearchParams(asked);
  kept.delete("old");
  const search = kept.toString() ? `?${kept.toString()}` : "";
  const whole = pathname.replace(/^\/|\/+$/g, "");
  const first = whole.split("/")[0]!;
  // GitHub sends an admin here after "Create one for us": Settings takes the code from the fragment, so it leaves the address the server logs
  if (whole === "integrations/github/manifest") {
    const q = new URLSearchParams(search);
    const code = q.get("code"), state = q.get("state");
    if (code && state) return `${placePath(PLACES["settings"]!)}#${new URLSearchParams({ github_app_code: code, github_app_state: state })}`;
  }
  if (pathname.startsWith("/claim/")) return `/v2${pathname}${search}${hash}`;
  const link = parseOpenPath(pathname);
  if (link) {
    const place = placeOfThing(link.kind, link.id);
    if (place === null && link.kind === "site") return null;
    return `${placePath(place ?? "")}${search}`;
  }
  if (DOORS.has(first)) return null;
  // an address nothing knows opens Home, never an old screen
  if (!Object.hasOwn(PLACES, first)) return `/v2${search}`;
  const target = parseHash(hash);
  if (target.screen === "tasks.my-work") return `${placePath(PLACES["tasks"]!)}${search}`;
  const thing = subjectOf(target);
  const place = thing ? placeOfThing(thing.type, thing.id) : null;
  if (place !== null) return `${placePath(place)}${search}`;
  // an old screen or argument 2.0 has no screen for opens its place, never the old page.
  // box is a Space's own key, carried by the link a relay Space is first opened with: it names no page, and stays on the address
  return `${placePath(PLACES[first]!)}${search}${"box" in target.args ? hash : ""}`;
}
