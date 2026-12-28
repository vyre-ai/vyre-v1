// The host names a Vault key may be bound to: one reading for the network edge, the Vault and the logins of a letter.
import { getDomain, parse } from "tldts";

const LABEL = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
const EXACT = new RegExp(`^(${LABEL}\\.)+[a-z]{2,63}$`);

/**
 * An exact host name (and, if the entry has one, its port) the edge may fill a key toward: lower case, ASCII (an international name is written in its punycode form), at least two labels, no trailing dot, no address, no wildcard, and not a bare
 * public suffix (github.io, co.uk, vercel.app) where anyone can register a name under it.
 */
export function exactHost(entry: string): boolean {
  const m = /^([^:]*)(?::(\d{1,5}))?$/.exec(entry);
  if (!m) return false;
  const h = m[1] as string;
  const port = m[2];
  if (port !== undefined && (String(Number(port)) !== port || Number(port) < 1 || Number(port) > 65535)) return false;
  // port 80 is plain http, where a key is never filled: an entry for it would do nothing, so it is refused rather than accepted
  if (port === "80") return false;
  if (h !== h.toLowerCase() || !EXACT.test(h)) return false;
  // a name under a public or a registered private suffix, not an invented one (db.corp, x.internal, foo.localhost)
  const p = parse(h, { allowPrivateDomains: true });
  return (p.isIcann === true || p.isPrivate === true) && getDomain(h, { allowPrivateDomains: true }) !== null;
}
