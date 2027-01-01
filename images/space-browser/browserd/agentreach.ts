// What an agent's DevTools line may see and enter: web pages, their frames and their workers. Never an add-on (Vyre for Chrome among them) or a part of the browser itself, as a
// target of its own or as the add-on's script inside a web page (guard, 1 Jan: from inside the add-on it read signed-in pages and could reach the host behind the browser). Pure.

type Obj = Record<string, unknown>;

const TYPES = new Set(["page", "iframe", "worker", "shared_worker", "service_worker"]);
const SCHEMES = new Set(["http", "https", "about", "data"]);

/** "" is a page that has not loaded anything yet. A blob address belongs to whoever is named inside it. */
export function webUrl(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const url = raw.trim().replace(/^blob:/i, "");
  if (url === "") return true;
  if (url === "null" || url.startsWith("null/")) return true;
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
  return m !== null && SCHEMES.has(m[1]!.toLowerCase());
}

export function webTarget(info: unknown): boolean {
  if (typeof info !== "object" || info === null) return false;
  const t = info as Obj;
  return typeof t["type"] === "string" && TYPES.has(t["type"]) && webUrl(t["url"]);
}

/** A script context that is not the page's or a DevTools client's own: an add-on's or the browser's. */
export function foreignContext(context: unknown): boolean {
  const origin = typeof context === "object" && context !== null ? (context as Obj)["origin"] : undefined;
  return typeof origin === "string" && /^(blob:)?(chrome|devtools)[a-z-]*:/i.test(origin);
}
