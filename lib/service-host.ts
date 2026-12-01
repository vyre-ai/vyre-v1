// The address of a service site (a Site that points at a service on this server, opened by Vyre's own sign-in). A service is a whole app with its own cookies and root-absolute paths, so it cannot live
// under a path of another origin: it gets a host of its own, one label next to the artifact host, so the wildcard certificate and DNS that serve `<name>-a.vyre.run` serve it too.
//   artifact host   <name>-a.<zone>      service host   <tok>-<name>-s.<zone>     (a Space reached through the relay)
//   artifact host   a.localhost:<port>   service host   <tok>.s.localhost:<port>   (a Space on this computer)
//   artifact host   a.<address>          service host   <tok>.s.<address>          (a Space served directly: the name needs a wildcard record)
// `tok` is the first 12 hex characters of the site's id: no hyphen, so the name after it is never confused with it.

/** The 12-character label of a site: `sit_<hex>` gives the first 12 hex characters. */
export const serviceTokOf = (siteId: string): string =>
  siteId
    .replace(/^[a-z]+_/, "")
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12);
const TOK = /^[a-z0-9]{12}$/;

/** The service host of a site on a Space whose artifact host is `artifactHost`, or null when the Space has none. */
export function serviceHostFor(artifactHost: string | null | undefined, siteId: string): string | null {
  if (!artifactHost) return null;
  const tok = serviceTokOf(siteId);
  if (!TOK.test(tok)) return null;
  const ah = artifactHost.toLowerCase();
  const relay = /^([a-z0-9][a-z0-9-]{0,61})-a(\.[a-z0-9.-]+)$/.exec(ah);
  if (relay) return `${tok}-${relay[1]}-s${relay[2]}`;
  const direct = /^a\.(.+)$/.exec(ah);
  if (direct) return `${tok}.s.${direct[1]}`;
  return null;
}

/** The site label a request's host carries when it is this Space's service host, else null. `host` has no port for a relay name; with the port for localhost, as the artifact host. */
export function serviceTokOfHost(artifactHost: string | null | undefined, host: string): string | null {
  if (!artifactHost) return null;
  const ah = artifactHost.toLowerCase();
  const h = host.toLowerCase().replace(/\.$/, "");
  const relay = /^([a-z0-9][a-z0-9-]{0,61})-a(\.[a-z0-9.-]+)$/.exec(ah);
  if (relay) {
    const m = new RegExp(
      `^([a-z0-9]{12})-${relay[1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-s${relay[2]!.replace(/\./g, "\\.")}$`,
    ).exec(h);
    return m ? (m[1] as string) : null;
  }
  const direct = /^a\.(.+)$/.exec(ah);
  if (direct) {
    const m = new RegExp(`^([a-z0-9]{12})\\.s\\.${direct[1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`).exec(h);
    return m ? (m[1] as string) : null;
  }
  return null;
}

/** `host:port` of a service as typed, or null when it is not one: a name or address and a port, no scheme, no path, no credentials. The host is lower-cased. */
export function parseService(raw: string): { host: string; port: number } | null {
  const m = /^([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?|\[[0-9a-f:]+\]):(\d{1,5})$/i.exec(raw.trim());
  if (!m) return null;
  const port = Number(m[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: (m[1] as string).toLowerCase(), port };
}
