// onAction({ type: "open-space", id, address }) from the shell's account menu: go to that Space's address in this same window (the web app navigates; the desktop app's window loads it).
// A row saved on this device carries `here` and no address: it goes to the app's switch.
// Only an https address, or this machine's own Space address (http on 127.0.0.1, localhost or [::1]), is followed. Anything else is refused and nothing happens.
import type { SurfaceAction } from "../../../../ui/src/v2/surface.ts";

const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The address to go to, or null when it is not one a Space may have. Credentials in the address, a missing host and any odd character are refused. */
export function spaceTarget(address: unknown): string | null {
  if (
    typeof address !== "string" ||
    address === "" ||
    address.length > 2048 ||
    /[\u0000- \u007f-\u009f\\]/.test(address)
  )
    return null;
  // no host ("https:///x"), or anything before the host that ends in @ ("https://@x", "https://a:b@x")
  if (/^https?:\/\/(?:[/?#]|[^/?#]*@)/i.test(address)) return null;
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return null;
  }
  if (!u.hostname || u.username || u.password) return null;
  const local = LOCAL.has(u.hostname);
  if (u.protocol === "https:" || (u.protocol === "http:" && local)) return u.href;
  return null;
}

/** Handles the action; true when it was an open-space action (followed or refused). */
export function openSpace(a: SurfaceAction, go: (url: string) => void, pick?: (spaceId: string) => void): boolean {
  if (a.type !== "open-space") return false;
  // saved on this device: the app's own switch opens it, with the sign-in it kept
  if (a.here === true) {
    if (typeof a.id === "string" && a.id !== "") pick?.(a.id);
    return true;
  }
  const url = spaceTarget(a.address);
  if (url !== null) go(url);
  return true;
}

/** Navigates the page to an address (the app's own window). */
export const goHere = (url: string): void => {
  (globalThis as { location?: { assign(u: string): void } }).location?.assign(url);
};
