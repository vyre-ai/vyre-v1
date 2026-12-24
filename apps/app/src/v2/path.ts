// The /v2 address: /v2, /v2/<name>, or a place in the shell (/v2/p/<project>/t/<thread>, /v2/c/<id>, /v2/w/<kind>/<id>), with ?view= &id= &theme=light|dark &start=a,b &data=sample.
export interface V2Address {
  name: string | null;
  /** The shell's place ("" is Home) when the path is one: its segments stay URL-encoded, as the shell gave them. Null for a surface name. */
  place: string | null;
  view: string | null;
  id: string | null;
  theme: "light" | "dark" | null;
  start: string[] | null;
  sample: boolean;
}

/** True for /v2 and anything under it (not /v2x). */
export function isV2Path(pathname: string): boolean {
  return pathname === "/v2" || pathname.startsWith("/v2/");
}

/** The first segments that mean a place in the shell, not a surface name. */
const PLACE_ROOTS = new Set(["p", "c", "w"]);

/** The first segment of a link whose place only the Space knows: /v2/open/<kind>/<id> (found.ts). */
export const FIND = "open";

/** The address of a shell place: Home is /v2. */
export const placePath = (place: string): string => (place ? `/v2/${place}` : "/v2");

/** One part of an address in plain letters. One that is broken (cut off in a mail, typed wrong) stays as it is, and names nothing. */
export function plainPart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    // not an encoded name: the address simply opens nothing
    return part;
  }
}

export function parseV2Path(pathname: string, search = ""): V2Address {
  const q = new URLSearchParams(search);
  const whole = pathname.replace(/^\/v2\/?/, "").replace(/\/+$/, "");
  const rest = whole.split("/")[0] ?? "";
  const isPlace = PLACE_ROOTS.has(rest);
  const theme = q.get("theme");
  const start = q.get("start");
  const named = rest && !isPlace ? plainPart(rest) : null;
  return {
    // the first automations board is no longer shown: its address opens the Automations screen. The same surface still draws one automation's own page (?id=).
    name: named === "run" && !q.get("id") ? "autos" : named,
    place: isPlace ? whole : null,
    view: q.get("view"),
    id: q.get("id"),
    theme: theme === "dark" || theme === "light" ? theme : null,
    start: start ? start.split(",").filter(Boolean) : null,
    sample: q.get("data") === "sample",
  };
}

/** The address bar's path (the app keeps its address with window.history, so this is read where it is needed). */
export const currentPathname = (): string =>
  (globalThis as { location?: { pathname?: string } }).location?.pathname ?? "/";

// A tab that came in on a /v2 invite link: the gate reads the invite at its 1.0 address (/join/<code>), so the address is rewritten, and this remembers the person came in by /v2 so the join page is the 2.0 one and the
// shell they land in is /v2.
let cameByV2 = false;
export const markV2Entry = (): void => {
  cameByV2 = true;
};
/** True on a /v2 address, or in a tab that came in by a /v2 link. */
export const onV2Entry = (): boolean => cameByV2 || isV2Path(currentPathname());
