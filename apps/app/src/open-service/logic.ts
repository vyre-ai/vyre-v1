// /open/site/<slug>: a service site's own short address (larkin-docs.vyre.run) sends a visit with no session of its own here, and this page signs the person in to the Space (the normal sign-in, then this
// same page), asks for the one-time code that opens the service for them (sites.artifact_open), and sends them back to the service. Pure parts: reading the address, and the one flow.
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The short name an address names (`/open/site/docs`), or null for any other address. A site's id (sit_...) has an underscore and is not one: those stay the plain open link. */
export function serviceSlugOfPath(pathname: string): string | null {
  const m = /^\/open\/site\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1] as string);
  } catch {
    return null;
  }
  return slug.length >= 2 && slug.length <= 20 && SLUG.test(slug) ? slug : null;
}

/** Where on the service the person was going: a path on that service ("/cases?x=1"), never another address. */
export function nextOf(search: string): string {
  const v = new URLSearchParams(search.startsWith("?") ? search : `?${search}`).get("next") ?? "";
  return v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") && v.length <= 2000 ? v : "";
}

export type OpenResult =
  | { kind: "go"; url: string; name: string }
  | { kind: "missing" }
  | { kind: "refused"; message: string }
  | { kind: "failed"; message: string };

type Call = (cap: string, input: Record<string, unknown>) => Promise<unknown>;
type Row = { siteId: string; name?: string; serviceSlug?: string };

const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");
const messageOf = (e: unknown): string =>
  e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e);

/** Finds the service site by its short name, asks Vyre for the address that opens it for this person, and returns it with the place they were going. */
export async function openService(call: Call, slug: string, next: string, key: string): Promise<OpenResult> {
  let site: Row | undefined;
  try {
    let cursor: string | undefined;
    for (let page = 0; page < 10 && !site; page++) {
      const out = (await call("sites.list", { kind: "site", limit: 200, ...(cursor ? { cursor } : {}) })) as {
        sites?: Row[];
        next?: string;
      };
      site = (out.sites ?? []).find((s) => s.serviceSlug === slug);
      cursor = out.next;
      if (!cursor) break;
    }
  } catch (e) {
    return { kind: "failed", message: messageOf(e) };
  }
  if (!site) return { kind: "missing" };
  try {
    const out = (await call("sites.artifact_open", { artifactId: site.siteId, idempotencyKey: key })) as {
      url?: string;
    };
    if (!out.url) return { kind: "failed", message: "The server gave no address for it." };
    return { kind: "go", url: `${out.url}${next ? `?next=${encodeURIComponent(next)}` : ""}`, name: site.name ?? slug };
  } catch (e) {
    return codeOf(e).startsWith("permission.") || codeOf(e) === "validation.not_found"
      ? { kind: "refused", message: messageOf(e) }
      : { kind: "failed", message: messageOf(e) };
  }
}
