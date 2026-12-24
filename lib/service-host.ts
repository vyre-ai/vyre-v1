// The address of a service site (a Site that points at a service on this server, opened by Vyre's own sign-in). A service is a whole app with its own cookies and root-absolute paths, so it cannot live
// under a path of another origin: it gets a host of its own, one label, so the wildcard certificate and DNS that serve `<name>.vyre.run` serve it too. The label is the Space's name and a short name the
// admin picks for the site, the slug:
//   a Space reached through the relay   <name>-<slug>.<zone>       (larkin-docs.vyre.run; its artifact host is <name>-a.<zone>)
//   a Space on this computer            <slug>.s.localhost:<port>  (its artifact host is a.localhost:<port>)
//   a Space served directly             <slug>.s.<address>         (its artifact host is a.<address>; the name needs a wildcard record)
// The relay resolves a label to an exact claimed name first, and otherwise to the Space that registered `<name>-<slug>` (host.service); no other Space can claim that label.

/** A slug: lowercase letters and digits with single hyphens between, 2 to 20 characters. */
export const isServiceSlug = (s: string): boolean =>
  s.length >= 2 && s.length <= 20 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);

/** A slug from a site's name: what is left of it as letters, digits and hyphens, at most 20 characters, or "" when nothing usable is left. */
export function slugOfName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20)
    .replace(/-+$/g, "");
  return isServiceSlug(s) ? s : "";
}

/** The service host of a site with this slug on a Space whose artifact host is `artifactHost`, or null when the Space has none. */
export function serviceHostFor(artifactHost: string | null | undefined, slug: string): string | null {
  if (!artifactHost || !isServiceSlug(slug)) return null;
  const ah = artifactHost.toLowerCase();
  const relay = /^([a-z0-9][a-z0-9-]{0,61})-a(\.[a-z0-9.-]+)$/.exec(ah);
  if (relay) return `${relay[1]}-${slug}${relay[2]}`;
  const direct = /^a\.(.+)$/.exec(ah);
  if (direct) return `${slug}.s.${direct[1]}`;
  return null;
}

/** The slug a request's host carries when it is a service host of this Space, else null. `host` has no port for a relay name; with the port for localhost, as the artifact host. */
export function serviceSlugOfHost(artifactHost: string | null | undefined, host: string): string | null {
  if (!artifactHost) return null;
  const ah = artifactHost.toLowerCase();
  const h = host.toLowerCase().replace(/\.$/, "");
  const escape = (x: string): string => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const relay = /^([a-z0-9][a-z0-9-]{0,61})-a(\.[a-z0-9.-]+)$/.exec(ah);
  const m = relay
    ? new RegExp(`^${escape(relay[1] as string)}-([a-z0-9-]{2,20})${escape(relay[2] as string)}$`).exec(h)
    : /^a\.(.+)$/.test(ah)
      ? new RegExp(`^([a-z0-9-]{2,20})\\.s\\.${escape((/^a\.(.+)$/.exec(ah) as RegExpExecArray)[1] as string)}$`).exec(
          h,
        )
      : null;
  return m && isServiceSlug(m[1] as string) ? (m[1] as string) : null;
}

/** `host:port` of a service as typed, or null when it is not one: a name or address and a port, no scheme, no path, no credentials. The host is lower-cased. */
export function parseService(raw: string): { host: string; port: number } | null {
  const m = /^([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?|\[[0-9a-f:]+\]):(\d{1,5})$/i.exec(raw.trim());
  if (!m) return null;
  const port = Number(m[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: (m[1] as string).toLowerCase(), port };
}
