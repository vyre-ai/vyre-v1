// Which screens an address opens. Vyre 2.0 is the front: the plain address, and every 1.0 address whose thing has a place in 2.0, is rewritten to /v2 before the app draws.
// An old address 2.0 has no screen for opens 2.0 at that place; only the Console keeps its old page. `?old` on any address keeps this tab on the old screens until "Back to Vyre 2.0" (the lines in Settings and the walks that test old pages use it).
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
};

/** The 2.0 place of one thing, by its kind. Null when 2.0 cannot open that kind yet. */
function placeOfThing(kind: string, id: string): string | null {
  const at = encodeURIComponent(id);
  switch (kind) {
    case "thread":
    case "chat":
    case "message":
      return `c/${at}`;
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
    // only the Space knows where these are: found.ts asks it once the person is signed in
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

/** Old pages that 2.0 has no place for. Opening one keeps the tab on the old screens while it moves about and reloads there. */
const OLD_ONLY: ReadonlySet<string> = new Set(["console"]);

/** 1.0 addresses with no page behind them (the old screens showed Chats): where the thing really is on the old screens. */
const OLD_PAGE_OF: Readonly<Record<string, { path: string; hash: string }>> = {
  calendar: { path: "/mail", hash: "" },
  tasks: { path: "/chat", hash: "#screen=tasks.my-work" },
};

/** In the tab: "1" is asked for with ?old and holds until Back to Vyre 2.0; "page" holds only until the plain address, a link or 2.0 is opened. */
const KEPT = "vyre.old";
interface Tab {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
const tab = (): Tab | undefined => {
  try {
    return (globalThis as { sessionStorage?: Tab }).sessionStorage;
  } catch {
    // a browser that refuses storage keeps the old screens only while the address says so
    return undefined;
  }
};

/** This address, or this tab, asked for the old screens. */
export function keepsOld(search: string): boolean {
  if (!new URLSearchParams(search).has("old")) return tab()?.getItem(KEPT) === "1";
  tab()?.setItem(KEPT, "1");
  return true;
}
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
  const search = new URLSearchParams(at.search);
  search.delete("old");
  const q = search.toString();
  const to = frontAddress({ ...at, search: q ? `?${q}` : "" });
  leaveOld();
  return to?.startsWith("/v2") ? to : "/v2";
}
export function toPhoneForSure(): () => void {
  const here = (globalThis as { location?: Address & { replace(u: string): void } }).location;
  if (!here) return () => {};
  const to = phoneAddress({ pathname: here.pathname, search: here.search, hash: here.hash });
  return moveForSure(() => here.replace(to));
}

/** The Console is being shown on its old page: 2.0 has none yet. */
function stayOld(): null {
  tab()?.setItem(KEPT, "page");
  return null;
}

/** The address to show instead, or null to leave this one as it is. */
export function frontAddress({ pathname, search, hash }: Address): string | null {
  const whole = pathname.replace(/^\/|\/+$/g, "");
  const moved = OLD_PAGE_OF[whole];
  if (moved) {
    const asked = keepsOld(search);
    if (asked || !Object.hasOwn(PLACES, whole)) {
      if (!asked) stayOld();
      return `${moved.path}${search}${moved.hash}`;
    }
    leaveOld();
  }
  if (keepsOld(search)) return null;
  const first = pathname.replace(/^\/|\/+$/g, "").split("/")[0]!;
  if (tab()?.getItem(KEPT) === "page") {
    if (first !== "" && first !== "open" && first !== "claim" && first !== "v2") return null;
    leaveOld();
  }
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
  if (OLD_ONLY.has(whole)) return stayOld();
  if (!Object.hasOwn(PLACES, whole)) return null;
  const target = parseHash(hash);
  if (target.screen === "tasks.my-work") return `${placePath(PLACES["tasks"]!)}${search}`;
  const thing = subjectOf(target);
  const place = thing ? placeOfThing(thing.type, thing.id) : null;
  if (place !== null) return `${placePath(place)}${search}`;
  // an old screen or argument 2.0 has no screen for opens its place, never the old page.
  // box is a Space's own key, carried by the link a relay Space is first opened with: it names no page, and stays on the address
  return `${placePath(PLACES[whole]!)}${search}${"box" in target.args ? hash : ""}`;
}
